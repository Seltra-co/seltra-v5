import { Injectable } from '@nestjs/common'
import type { CollectionAccess } from './capabilities'
import { ProjectDataDb, PROJECT_SCHEMA, Tx } from './project-data.db'
import { DEFAULT_LIMITS, ProjectRecord } from './provisioning.service'
import { ServiceError } from './service-error'

const t = (name: string) => `"${PROJECT_SCHEMA}"."${name}"`
const NAME_RE = /^[a-z][a-z0-9_]{0,39}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_DEPTH = 5
const MAX_KEY_LENGTH = 60
/** Where values for fields the collection did not declare are kept (see validateData). */
export const UNDECLARED_BUCKET = '_undeclared'
const UNDECLARED_KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,59}$/
const UNDECLARED_MAX_KEYS = 20
const UNDECLARED_MAX_LENGTH = 2_000

/** Who is making the call. Derived server-side from the app key + verified session; never from request bodies. */
export type Actor =
  | { kind: 'anonymous' }
  | { kind: 'user'; userId: string; role: string }
  /** Seltra merchant, already authorised against the exact tenant/project by the dashboard API. */
  | { kind: 'merchant' }

export interface RecordView { id: string; collection: string; data: Record<string, unknown>; ownerId: string | null; version: number; createdAt: string; updatedAt: string }
type Row = { id: string; collection: string; data: Record<string, unknown>; owner_id: string | null; version: number; created_at: Date; updated_at: Date }
const view = (r: Row): RecordView => ({ id: r.id, collection: r.collection, data: r.data, ownerId: r.owner_id, version: r.version, createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString() })

type Operation = 'create' | 'read' | 'update' | 'delete'

/** The single place that decides what an actor may do with a collection. Fail closed. */
export function isAllowed(access: CollectionAccess, op: Operation, actor: Actor): { allowed: boolean; ownerScoped: boolean } {
  if (actor.kind === 'merchant') return { allowed: true, ownerScoped: false }
  const admin = actor.kind === 'user' && actor.role === 'admin'
  switch (access) {
    case 'public_create': return { allowed: op === 'create', ownerScoped: false }
    case 'public_read': return { allowed: op === 'read', ownerScoped: false }
    case 'owner':
      if (actor.kind !== 'user') return { allowed: false, ownerScoped: true }
      return { allowed: true, ownerScoped: !admin }
    case 'admin': return { allowed: admin, ownerScoped: false }
    default: return { allowed: false, ownerScoped: true }
  }
}

export function validateData(input: unknown, fields?: Record<string, string>): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ServiceError(400, 'INVALID_DATA', 'Record data must be a JSON object.')
  const walk = (value: unknown, depth: number) => {
    if (depth > MAX_DEPTH) throw new ServiceError(400, 'INVALID_DATA', 'Record data is nested too deeply.')
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype' || key.length > MAX_KEY_LENGTH) throw new ServiceError(400, 'INVALID_DATA', 'Record data contains an invalid key.')
        walk(child, depth + 1)
      }
    }
  }
  walk(input, 0)
  const data = input as Record<string, unknown>
  if (Buffer.byteLength(JSON.stringify(data)) > 60_000) throw new ServiceError(413, 'RECORD_TOO_LARGE', 'Record data exceeds 60KB.')
  if (fields && Object.keys(fields).length) {
    const out: Record<string, unknown> = {}
    const undeclared: Record<string, string | number | boolean | null> = {}
    for (const [key, raw] of Object.entries(data)) {
      const type = fields[key]
      if (!type) {
        // A form field the manifest forgot to declare must not cost the merchant a booking or an order. A short
        // plain value is kept in a reserved bucket (never a new column, never a schema change), so the data is
        // not lost and the merchant can see it. Anything bigger, nested or oddly named is still refused.
        const plain = raw === null || ['string', 'number', 'boolean'].includes(typeof raw)
        if (!plain || !UNDECLARED_KEY_RE.test(key) || (typeof raw === 'string' && raw.length > UNDECLARED_MAX_LENGTH) || Object.keys(undeclared).length >= UNDECLARED_MAX_KEYS) {
          throw new ServiceError(400, 'UNKNOWN_FIELD', `Field "${key}" is not declared for this collection.`)
        }
        undeclared[key] = raw as string | number | boolean | null
        continue
      }
      // Forms send text. Accept the obvious spellings of a number, a yes/no and a plain value for a text field.
      let value = raw
      if (type === 'number' && typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) value = Number(value)
      else if (type === 'boolean' && (value === 'true' || value === 'false')) value = value === 'true'
      else if (type === 'string' && (typeof value === 'number' || typeof value === 'boolean')) value = String(value)
      const ok = type === 'json' || value === null
        || (type === 'string' && typeof value === 'string' && value.length <= 10_000)
        || (type === 'number' && typeof value === 'number' && Number.isFinite(value))
        || (type === 'boolean' && typeof value === 'boolean')
        || (type === 'date' && typeof value === 'string' && !Number.isNaN(Date.parse(value)))
      if (!ok) throw new ServiceError(400, 'INVALID_FIELD', `Field "${key}" must be of type ${type}.`)
      out[key] = value
    }
    if (Object.keys(undeclared).length) out[UNDECLARED_BUCKET] = undeclared
    return out
  }
  return data
}

@Injectable()
export class DataService {
  constructor(private readonly db: ProjectDataDb) {}

  private async collection(tx: Tx, appId: string, name: string) {
    if (!NAME_RE.test(name)) throw new ServiceError(400, 'INVALID_COLLECTION', 'Invalid collection name.')
    const rows = await tx.$queryRawUnsafe<Array<{ access: CollectionAccess; fields: Record<string, string> }>>(
      `SELECT access, fields FROM ${t('collections')} WHERE app_id = $1 AND name = $2`, appId, name)
    // Collections are declared in the manifest. Unknown collection == nothing there (no oracle for other names).
    if (!rows[0]) throw new ServiceError(404, 'COLLECTION_NOT_FOUND', 'Collection not found.')
    return rows[0]
  }

  private actorCtx(actor: Actor) { return actor.kind === 'user' ? { userId: actor.userId, role: actor.role } : {} }

  async create(project: ProjectRecord, name: string, actor: Actor, body: unknown): Promise<RecordView> {
    const appId = project.appId
    return this.db.withApp(appId, async (tx) => {
      const col = await this.collection(tx, appId, name)
      if (!isAllowed(col.access, 'create', actor).allowed) throw new ServiceError(actor.kind === 'anonymous' ? 401 : 403, 'FORBIDDEN', 'You cannot create records in this collection.')
      const data = validateData(body, col.fields)
      const max = project.limits.maxRecords ?? DEFAULT_LIMITS.maxRecords
      const [{ n }] = await tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM ${t('records')} WHERE app_id = $1`, appId)
      if (Number(n) >= max) throw new ServiceError(429, 'QUOTA_EXCEEDED', 'This project reached its record limit.')
      const ownerId = actor.kind === 'user' ? actor.userId : null
      const rows = await tx.$queryRawUnsafe<Row[]>(
        `INSERT INTO ${t('records')} (app_id, collection, owner_id, data) VALUES ($1, $2, $3::uuid, $4::jsonb) RETURNING id, collection, data, owner_id, version, created_at, updated_at`,
        appId, name, ownerId, JSON.stringify(data))
      await this.count(tx, appId, 'writes')
      return view(rows[0])
    }, this.actorCtx(actor))
  }

  async list(project: ProjectRecord, name: string, actor: Actor, opts: { limit?: number; cursor?: string; where?: Record<string, string> } = {}) {
    const appId = project.appId
    return this.db.withApp(appId, async (tx) => {
      const col = await this.collection(tx, appId, name)
      const rule = isAllowed(col.access, 'read', actor)
      if (!rule.allowed) throw new ServiceError(actor.kind === 'anonymous' ? 401 : 403, 'FORBIDDEN', 'You cannot read this collection.')
      const limit = Math.min(100, Math.max(1, Math.trunc(opts.limit ?? 25)))
      const params: unknown[] = [appId, name]
      let where = 'app_id = $1 AND collection = $2'
      if (rule.ownerScoped) { params.push((actor as { userId: string }).userId); where += ` AND owner_id = $${params.length}::uuid` }
      for (const [key, value] of Object.entries(opts.where ?? {}).slice(0, 5)) {
        if (!NAME_RE.test(key) || typeof value !== 'string' || value.length > 200) throw new ServiceError(400, 'INVALID_FILTER', 'Invalid filter.')
        params.push(key, value)
        where += ` AND data->>$${params.length - 1} = $${params.length}`
      }
      if (opts.cursor) {
        const decoded = decodeCursor(opts.cursor)
        params.push(decoded.at, decoded.id)
        where += ` AND (created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`
      }
      params.push(limit + 1)
      const rows = await tx.$queryRawUnsafe<Row[]>(
        `SELECT id, collection, data, owner_id, version, created_at, updated_at FROM ${t('records')} WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`, ...params)
      await this.count(tx, appId, 'reads')
      const page = rows.slice(0, limit)
      const last = page[page.length - 1]
      return { data: page.map(view), nextCursor: rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null }
    }, this.actorCtx(actor))
  }

  async get(project: ProjectRecord, name: string, actor: Actor, id: string): Promise<RecordView> {
    return this.single(project, name, actor, id, 'read', async (tx, scope) => {
      const rows = await tx.$queryRawUnsafe<Row[]>(`SELECT id, collection, data, owner_id, version, created_at, updated_at FROM ${t('records')} WHERE ${scope.where}`, ...scope.params)
      if (!rows[0]) throw new ServiceError(404, 'RECORD_NOT_FOUND', 'Record not found.')
      return view(rows[0])
    })
  }

  async update(project: ProjectRecord, name: string, actor: Actor, id: string, body: unknown, expectedVersion?: number): Promise<RecordView> {
    return this.single(project, name, actor, id, 'update', async (tx, scope, col) => {
      const data = validateData(body, col.fields)
      const params = [...scope.params, JSON.stringify(data)]
      let where = scope.where
      if (expectedVersion !== undefined) { params.push(expectedVersion); where += ` AND version = $${params.length}` }
      const rows = await tx.$queryRawUnsafe<Row[]>(
        `UPDATE ${t('records')} SET data = $${scope.params.length + 1}::jsonb, version = version + 1, updated_at = now() WHERE ${where} RETURNING id, collection, data, owner_id, version, created_at, updated_at`, ...params)
      if (!rows[0]) {
        // Distinguish "gone" from "someone else changed it" so the client can refetch instead of overwriting.
        const exists = await tx.$queryRawUnsafe<Array<{ version: number }>>(`SELECT version FROM ${t('records')} WHERE ${scope.where}`, ...scope.params)
        if (exists[0]) throw new ServiceError(409, 'VERSION_CONFLICT', 'The record changed since you loaded it.')
        throw new ServiceError(404, 'RECORD_NOT_FOUND', 'Record not found.')
      }
      await this.count(tx, project.appId, 'writes')
      return view(rows[0])
    })
  }

  async remove(project: ProjectRecord, name: string, actor: Actor, id: string): Promise<{ deleted: true }> {
    return this.single(project, name, actor, id, 'delete', async (tx, scope) => {
      const n = await tx.$executeRawUnsafe(`DELETE FROM ${t('records')} WHERE ${scope.where}`, ...scope.params)
      if (!n) throw new ServiceError(404, 'RECORD_NOT_FOUND', 'Record not found.')
      await this.count(tx, project.appId, 'writes')
      return { deleted: true as const }
    })
  }

  async stats(appId: string) {
    return this.db.withApp(appId, async (tx) => {
      const records = await tx.$queryRawUnsafe<Array<{ collection: string; n: bigint }>>(`SELECT collection, count(*)::bigint AS n FROM ${t('records')} WHERE app_id = $1 GROUP BY collection`, appId)
      const [users] = await tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM ${t('app_users')} WHERE app_id = $1`, appId)
      const usage = await tx.$queryRawUnsafe<Array<{ reads: bigint; writes: bigint; auth_events: bigint }>>(`SELECT COALESCE(sum(reads),0)::bigint AS reads, COALESCE(sum(writes),0)::bigint AS writes, COALESCE(sum(auth_events),0)::bigint AS auth_events FROM ${t('usage_daily')} WHERE app_id = $1 AND day > current_date - 30`, appId)
      return {
        collections: records.map((r) => ({ name: r.collection, records: Number(r.n) })),
        users: Number(users?.n ?? 0),
        usage30d: { reads: Number(usage[0]?.reads ?? 0), writes: Number(usage[0]?.writes ?? 0), authEvents: Number(usage[0]?.auth_events ?? 0) },
      }
    })
  }

  private async single<T>(project: ProjectRecord, name: string, actor: Actor, id: string, op: Operation, fn: (tx: Tx, scope: { where: string; params: unknown[] }, col: { access: CollectionAccess; fields: Record<string, string> }) => Promise<T>): Promise<T> {
    if (!UUID_RE.test(id)) throw new ServiceError(404, 'RECORD_NOT_FOUND', 'Record not found.')
    const appId = project.appId
    return this.db.withApp(appId, async (tx) => {
      const col = await this.collection(tx, appId, name)
      const rule = isAllowed(col.access, op, actor)
      if (!rule.allowed) throw new ServiceError(actor.kind === 'anonymous' ? 401 : 403, 'FORBIDDEN', 'You cannot perform this action on this collection.')
      const params: unknown[] = [appId, name, id]
      let where = 'app_id = $1 AND collection = $2 AND id = $3::uuid'
      if (rule.ownerScoped) { params.push((actor as { userId: string }).userId); where += ` AND owner_id = $4::uuid` }
      return fn(tx, { where, params }, col)
    }, this.actorCtx(actor))
  }

  private count(tx: Tx, appId: string, column: 'reads' | 'writes' | 'auth_events') {
    return tx.$executeRawUnsafe(
      `INSERT INTO ${t('usage_daily')} (app_id, day, ${column}) VALUES ($1, current_date, 1) ON CONFLICT (app_id, day) DO UPDATE SET ${column} = ${t('usage_daily')}.${column} + 1`, appId)
  }
}

function encodeCursor(at: Date, id: string) { return Buffer.from(JSON.stringify([at.toISOString(), id])).toString('base64url') }
function decodeCursor(cursor: string): { at: string; id: string } {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (typeof at !== 'string' || Number.isNaN(Date.parse(at)) || typeof id !== 'string' || !UUID_RE.test(id)) throw new Error('bad')
    return { at, id }
  } catch { throw new ServiceError(400, 'INVALID_CURSOR', 'Invalid cursor.') }
}
