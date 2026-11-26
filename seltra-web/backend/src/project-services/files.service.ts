// File uploads for generated apps. Bytes live in Cloudflare R2 (never in Postgres); metadata + ownership in the
// project database under RLS. Uploads stream through the backend so type/size are validated server-side (magic bytes),
// no R2 CORS configuration is needed, and the browser never holds a storage credential.
import { Injectable, Logger } from '@nestjs/common'
import { createHash, randomUUID } from 'node:crypto'
import { Actor } from './data.service'
import { ProjectDataDb, PROJECT_SCHEMA } from './project-data.db'
import { ProjectRecord, ProvisioningService } from './provisioning.service'
import { R2Store } from './r2-store'
import { ServiceError } from './service-error'

const t = (name: string) => `"${PROJECT_SCHEMA}"."${name}"`
const MAX_BYTES = (Number(process.env.APP_UPLOAD_MAX_MB) || 10) * 1024 * 1024
const MAX_FILES = Number(process.env.PROJECT_MAX_FILES) || 500
const MAX_TOTAL_BYTES = (Number(process.env.PROJECT_MAX_FILE_MB) || 200) * 1024 * 1024
const DOWNLOAD_URL_SECONDS = 300
const CATEGORY_RE = /^[a-z][a-z0-9_]{0,39}$/

export interface FileView { id: string; category: string; name: string; contentType: string; size: number; createdAt: string; public: boolean }
type Row = { id: string; owner_id: string | null; category: string; name: string; content_type: string; size: bigint; storage_key: string; created_at: Date }

/** Declared MIME types and the signature each must start with. Anything else is refused. */
const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/gif': (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'text/plain': (b) => !b.subarray(0, 4096).includes(0),
  'text/csv': (b) => !b.subarray(0, 4096).includes(0),
}
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv' }

/** Categories whose name starts with `public_` may be read by anyone with the (short-lived) signed URL. */
export const isPublicCategory = (category: string) => category.startsWith('public_')

export function safeFileName(name: unknown, contentType: string): string {
  const base = typeof name === 'string' ? name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').replace(/^\.+/, '').slice(0, 80) : ''
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'file'
  return `${stem}.${EXT[contentType] ?? 'bin'}` // extension always derived from the verified type, never trusted from the client
}

@Injectable()
export class FilesService {
  private readonly logger = new Logger('AppFiles')
  private store?: R2Store | { missing: string[] }

  constructor(private readonly db: ProjectDataDb, provisioning: ProvisioningService) {
    provisioning.onPurge = (appId) => this.purgeProject(appId)
  }

  private r2(): R2Store {
    this.store ??= R2Store.fromEnv(process.env)
    if (!(this.store instanceof R2Store)) throw new ServiceError(503, 'STORAGE_NOT_CONFIGURED', 'File storage is not configured.')
    return this.store
  }

  get configured() { return (this.store ??= R2Store.fromEnv(process.env)) instanceof R2Store }

  declaredCategories(project: ProjectRecord): string[] { return project.capabilities.storage.categories ?? [] }

  async upload(project: ProjectRecord, actor: Actor, input: { category: unknown; name: unknown; contentType: unknown; bytes: Buffer }): Promise<FileView> {
    if (!project.capabilities.storage.fileStorageRequired) throw new ServiceError(403, 'STORAGE_NOT_ENABLED', 'File storage is not enabled for this project.')
    if (actor.kind === 'anonymous') throw new ServiceError(401, 'UNAUTHENTICATED', 'Sign in to upload files.')
    const category = typeof input.category === 'string' ? input.category : ''
    if (!CATEGORY_RE.test(category) || !this.declaredCategories(project).includes(category)) throw new ServiceError(400, 'UNKNOWN_CATEGORY', 'Upload category is not declared for this project.')
    const bytes = input.bytes
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new ServiceError(400, 'EMPTY_FILE', 'The file is empty.')
    if (bytes.length > MAX_BYTES) throw new ServiceError(413, 'FILE_TOO_LARGE', `Files can be at most ${Math.round(MAX_BYTES / 1024 / 1024)}MB.`)
    const declared = typeof input.contentType === 'string' ? input.contentType.split(';')[0].trim().toLowerCase() : ''
    const check = SIGNATURES[declared]
    if (!check) throw new ServiceError(415, 'UNSUPPORTED_TYPE', 'This file type is not allowed. Allowed: PNG, JPEG, GIF, WebP, PDF, TXT, CSV.')
    if (!check(bytes)) throw new ServiceError(415, 'CONTENT_MISMATCH', 'The file contents do not match its declared type.')

    const appId = project.appId
    const ownerId = actor.kind === 'user' ? actor.userId : null
    const id = randomUUID()
    const name = safeFileName(input.name, declared)
    const key = `app-files/${appId}/${category}/${id}-${name}`
    // Quota first (cheap), then R2, then the metadata row; remove the object if the row cannot be written.
    await this.db.withApp(appId, async (tx) => {
      const [u] = await tx.$queryRawUnsafe<Array<{ n: bigint; b: bigint | null }>>(`SELECT count(*)::bigint AS n, COALESCE(sum(size),0)::bigint AS b FROM ${t('files')} WHERE app_id = $1`, appId)
      if (Number(u.n) >= MAX_FILES || Number(u.b ?? 0) + bytes.length > MAX_TOTAL_BYTES) throw new ServiceError(429, 'QUOTA_EXCEEDED', 'This project reached its file storage limit.')
    }, this.ctx(actor))
    await this.r2().put(key, bytes, declared).catch((error: unknown) => {
      this.logger.error(JSON.stringify({ event: 'app_file_put_failed', appId, code: (error as { code?: string })?.code ?? 'unknown' }))
      throw new ServiceError(502, 'STORAGE_UNAVAILABLE', 'File storage is temporarily unavailable. Try again.')
    })
    try {
      const rows = await this.db.withApp(appId, async (tx) => {
        const r = await tx.$queryRawUnsafe<Row[]>(
          `INSERT INTO ${t('files')} (app_id, id, owner_id, category, name, content_type, size, storage_key, sha256) VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9) RETURNING *`,
          appId, id, ownerId, category, name, declared, bytes.length, key, createHash('sha256').update(bytes).digest('hex'))
        await tx.$executeRawUnsafe(`INSERT INTO ${t('usage_daily')} (app_id, day, uploads) VALUES ($1, current_date, 1) ON CONFLICT (app_id, day) DO UPDATE SET uploads = ${t('usage_daily')}.uploads + 1`, appId)
        return r
      }, this.ctx(actor))
      return view(rows[0])
    } catch (error) {
      await this.r2().delete(key).catch(() => undefined)
      throw error
    }
  }

  async list(project: ProjectRecord, actor: Actor, opts: { category?: string; limit?: number } = {}) {
    const rule = this.readRule(actor)
    const params: unknown[] = [project.appId]
    let where = 'app_id = $1'
    if (opts.category) { if (!CATEGORY_RE.test(opts.category)) throw new ServiceError(400, 'UNKNOWN_CATEGORY', 'Invalid category.'); params.push(opts.category); where += ` AND category = $${params.length}` }
    if (rule.ownerScoped) { params.push((actor as { userId: string }).userId); where += ` AND owner_id = $${params.length}::uuid` }
    params.push(Math.min(100, Math.max(1, Math.trunc(opts.limit ?? 50))))
    const rows = await this.db.withApp(project.appId, (tx) => tx.$queryRawUnsafe<Row[]>(`SELECT * FROM ${t('files')} WHERE ${where} ORDER BY created_at DESC LIMIT $${params.length}`, ...params), this.ctx(actor))
    return { data: rows.map(view) }
  }

  /** Short-lived signed GET URL. Private categories: owner (or admin/merchant) only. Public categories: anyone. */
  async url(project: ProjectRecord, actor: Actor, id: string): Promise<{ url: string; expiresInSeconds: number; file: FileView }> {
    const row = await this.find(project, actor, id)
    if (!isPublicCategory(row.category)) {
      const rule = this.readRule(actor)
      if (rule.ownerScoped && row.owner_id !== (actor as { userId: string }).userId) throw new ServiceError(404, 'FILE_NOT_FOUND', 'File not found.')
    }
    return { url: this.r2().presign('GET', row.storage_key, DOWNLOAD_URL_SECONDS), expiresInSeconds: DOWNLOAD_URL_SECONDS, file: view(row) }
  }

  async remove(project: ProjectRecord, actor: Actor, id: string): Promise<{ deleted: true }> {
    if (actor.kind === 'anonymous') throw new ServiceError(401, 'UNAUTHENTICATED', 'Sign in to continue.')
    const row = await this.find(project, actor, id)
    const rule = this.readRule(actor)
    if (rule.ownerScoped && row.owner_id !== (actor as { userId: string }).userId) throw new ServiceError(404, 'FILE_NOT_FOUND', 'File not found.')
    await this.db.withApp(project.appId, (tx) => tx.$executeRawUnsafe(`DELETE FROM ${t('files')} WHERE app_id = $1 AND id = $2::uuid`, project.appId, id), this.ctx(actor))
    await this.r2().delete(row.storage_key).catch((error: unknown) => this.logger.warn(JSON.stringify({ event: 'app_file_delete_failed', appId: project.appId, code: (error as { code?: string })?.code })))
    return { deleted: true }
  }

  /** Used when a project is purged: delete every object under the project's prefix. */
  async purgeProject(appId: string): Promise<number> {
    if (!this.configured) return 0
    const keys = await this.db.withApp(appId, (tx) => tx.$queryRawUnsafe<Array<{ storage_key: string }>>(`SELECT storage_key FROM ${t('files')} WHERE app_id = $1`, appId))
    for (const { storage_key } of keys) await this.r2().delete(storage_key).catch(() => undefined)
    return keys.length
  }

  private readRule(actor: Actor): { ownerScoped: boolean } {
    if (actor.kind === 'merchant') return { ownerScoped: false }
    if (actor.kind === 'user') return { ownerScoped: actor.role !== 'admin' }
    return { ownerScoped: true }
  }

  private async find(project: ProjectRecord, actor: Actor, id: string): Promise<Row> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ServiceError(404, 'FILE_NOT_FOUND', 'File not found.')
    const rows = await this.db.withApp(project.appId, (tx) => tx.$queryRawUnsafe<Row[]>(`SELECT * FROM ${t('files')} WHERE app_id = $1 AND id = $2::uuid`, project.appId, id), this.ctx(actor))
    if (!rows[0]) throw new ServiceError(404, 'FILE_NOT_FOUND', 'File not found.')
    return rows[0]
  }

  private ctx(actor: Actor) { return actor.kind === 'user' ? { userId: actor.userId, role: actor.role } : {} }
}

const view = (r: Row): FileView => ({ id: r.id, category: r.category, name: r.name, contentType: r.content_type, size: Number(r.size), createdAt: r.created_at.toISOString(), public: isPublicCategory(r.category) })
