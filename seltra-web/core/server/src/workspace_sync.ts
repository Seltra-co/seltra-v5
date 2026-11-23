import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export type WorkspaceSyncFile = { path: string; content: string }
export type WorkspaceSyncHash = { path: string; sha256: string }

const IGNORED_DIRECTORY_NAMES = new Set(['.git', '.next', 'dist', 'node_modules', 'build', 'logs', 'out', 'temp', 'tmp', 'userdata'])
const scaffoldManifestCache = new Map<string, Promise<Map<string, string>>>()

function hashFileContent(content: string): string {
  const bytes = content.startsWith('base64:') ? Buffer.from(content.slice(7), 'base64') : Buffer.from(content, 'utf8')
  return createHash('sha256').update(bytes).digest('hex')
}

export async function readWorkspaceApps(
  appsRoot: string,
  isAllowed: (relativePath: string) => boolean,
): Promise<WorkspaceSyncFile[]> {
  const files: WorkspaceSyncFile[] = []
  const walk = async (directory: string, relative = ''): Promise<void> => {
    let entries: Array<import('node:fs').Dirent>
    try {
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch (error) {
      if (directory === appsRoot && (error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || IGNORED_DIRECTORY_NAMES.has(entry.name.toLowerCase())) continue
      if ((entry.name.startsWith('.') && entry.name !== '.dyad') || files.length >= 2000) continue
      const absolute = path.join(directory, entry.name)
      const relativePath = path.join(relative, entry.name).replaceAll('\\', '/')
      if (!isAllowed(relativePath)) continue
      if (entry.isDirectory()) {
        await walk(absolute, relativePath)
      } else if (entry.isFile()) {
        const stat = await fs.stat(absolute)
        if (stat.size > 10 * 1024 * 1024) throw Object.assign(new Error('Workspace file exceeds the sync limit.'), { code: 'file_exceeds_sync_limit' })
        if (isRasterImagePath(relativePath)) {
          if (stat.size > 6 * 1024 * 1024) throw Object.assign(new Error('Workspace image exceeds the sync limit.'), { code: 'image_exceeds_sync_limit' })
          files.push({ path: relativePath, content: `base64:${(await fs.readFile(absolute)).toString('base64')}` })
        } else {
          const content = await fs.readFile(absolute, 'utf8')
          if (!content.includes('\0')) files.push({ path: relativePath, content })
        }
      }
    }
  }
  await walk(appsRoot, 'apps')
  return files
}

function isRasterImagePath(relativePath: string): boolean {
  return /\.(?:png|jpe?g|webp|gif|avif)$/i.test(relativePath)
}

export function workspaceFileListHash(files: WorkspaceSyncFile[]): string {
  const rows = files.map(({ path: filePath, content }) => {
    return `${filePath.replaceAll('\\', '/')}:${hashFileContent(content)}`
  }).sort()
  return createHash('sha256').update(rows.join('\n')).digest('hex')
}

export function workspaceFileHashes(files: WorkspaceSyncFile[]): Map<string, string> {
  return new Map(files.map(({ path: filePath, content }) => [filePath.replaceAll('\\', '/'), hashFileContent(content)]))
}

function readScaffoldManifest(scaffoldRoot: string): Promise<Map<string, string>> {
  const root = path.resolve(scaffoldRoot)
  let pending = scaffoldManifestCache.get(root)
  if (!pending) {
    pending = fs.stat(root).then((stat) => {
      if (!stat.isDirectory()) throw new Error('Scaffold root is not a directory.')
      return readWorkspaceApps(root, () => true)
    }).then((files) => new Map(
      files
        .filter((file) => file.path.startsWith('apps/'))
        .map((file) => [file.path.slice('apps/'.length), hashFileContent(file.content)]),
    ))
    scaffoldManifestCache.set(root, pending)
  }
  return pending.catch((error) => {
    if (scaffoldManifestCache.get(root) === pending) scaffoldManifestCache.delete(root)
    throw error
  })
}

function scaffoldRelativePath(filePath: string): string | undefined {
  const segments = filePath.replaceAll('\\', '/').split('/')
  return segments[0] === 'apps' && segments.length > 2 ? segments.slice(2).join('/') : undefined
}

export type WorkspaceSyncResult = { filesCount: number; unchanged: boolean; verified: boolean; durationMs: number; syncFromExecutionMs: number }

export class WorkspaceFileSyncQueue {
  private readonly active = new Map<string, Promise<{ verified: boolean }>>()
  private readonly tails = new Map<string, Promise<void>>()

  run(workspaceId: string, scope: string, sync: () => Promise<{ verified: boolean }>): Promise<{ verified: boolean }> {
    const scopeKey = `${workspaceId}:${scope}`
    const active = this.active.get(scopeKey)
    if (active) return active

    const previous = this.tails.get(workspaceId) ?? Promise.resolve()
    let release!: () => void
    const barrier = new Promise<void>((resolve) => { release = resolve })
    const tail = previous.catch(() => {}).then(() => barrier)
    this.tails.set(workspaceId, tail)

    let queued!: Promise<{ verified: boolean }>
    queued = previous.catch(() => {}).then(sync).finally(() => {
      release()
      if (this.active.get(scopeKey) === queued) this.active.delete(scopeKey)
      if (this.tails.get(workspaceId) === tail) this.tails.delete(workspaceId)
    })
    this.active.set(scopeKey, queued)
    return queued
  }
}

/** Serializes sync requests and caches only manifests whose backend verification passed. */
export class WorkspaceSyncState {
  private lastSuccessfulHash?: string
  private lastSuccessfulManifest?: Map<string, string>
  private active?: Promise<WorkspaceSyncResult>

  async synchronize(input: {
    appsRoot: string
    scaffoldRoot: string
    onStart?: () => void
    onCoalesced?: () => void
    syncFromExecution?: (scope: 'apps') => Promise<void>
    isAllowed: (relativePath: string) => boolean
    syncBackend: (changedFiles: WorkspaceSyncFile[], manifest: WorkspaceSyncHash[], scaffoldFiles: WorkspaceSyncHash[], deletedPaths: string[]) => Promise<{ verified: boolean }>
    onFailure: (reasonCode: string, error?: unknown) => void
    onSuccess?: (result: WorkspaceSyncResult) => void
    forceVerify?: boolean
  }): Promise<WorkspaceSyncResult> {
    if (this.active) {
      input.onCoalesced?.()
      return this.active
    }
    input.onStart?.()
    const operation = this.perform(input)
    this.active = operation
    try {
      return await operation
    } finally {
      if (this.active === operation) this.active = undefined
    }
  }

  private async perform(input: Parameters<WorkspaceSyncState['synchronize']>[0]): Promise<WorkspaceSyncResult> {
    const startedAt = Date.now()
    const executionSyncStartedAt = performance.now()
    try {
      await input.syncFromExecution?.('apps')
    } catch (error) {
      input.onFailure('container_sync_failed', error)
      throw Object.assign(new Error('Container workspace sync failed.'), { code: 'container_sync_failed' })
    }
    const syncFromExecutionMs = Math.round((performance.now() - executionSyncStartedAt) * 100) / 100

    let files: WorkspaceSyncFile[]
    try {
      files = await readWorkspaceApps(input.appsRoot, input.isAllowed)
    } catch (error) {
      const reason = typeof (error as NodeJS.ErrnoException)?.code === 'string' ? (error as NodeJS.ErrnoException).code!.toLowerCase() : 'filesystem_error'
      input.onFailure(reason === 'file_exceeds_sync_limit' || reason === 'image_exceeds_sync_limit' ? reason : 'workspace_scan_failed', error)
      throw Object.assign(new Error('Workspace files could not be scanned.'), { code: 'workspace_scan_failed' })
    }

    const hash = workspaceFileListHash(files)
    if (hash === this.lastSuccessfulHash && input.forceVerify !== true) {
      const result = { filesCount: files.length, unchanged: true, verified: true, durationMs: Date.now() - startedAt, syncFromExecutionMs }
      input.onSuccess?.(result)
      return result
    }

    try {
      let scaffoldManifest: Map<string, string>
      try {
        scaffoldManifest = await readScaffoldManifest(input.scaffoldRoot)
      } catch (error) {
        throw Object.assign(new Error('Scaffold manifest could not be read.'), { code: 'scaffold_manifest_failed', cause: error })
      }
      const currentManifest = workspaceFileHashes(files)
      const scaffoldFiles = files.flatMap(({ path: filePath }) => {
        const relative = scaffoldRelativePath(filePath)
        const sha256 = relative ? scaffoldManifest.get(relative) : undefined
        return sha256 && currentManifest.get(filePath) === sha256 ? [{ path: filePath, sha256 }] : []
      })
      const scaffoldHashes = new Map(scaffoldFiles.map(({ path: filePath, sha256 }) => [filePath, sha256]))
      const changedFiles = files.filter(({ path: filePath }) => {
        const currentHash = currentManifest.get(filePath)
        if (currentHash === scaffoldHashes.get(filePath)) return false
        return this.lastSuccessfulManifest?.get(filePath) !== currentHash
      })
      const deletedPaths = new Set<string>()
      for (const [filePath, previousHash] of this.lastSuccessfulManifest ?? []) {
        const currentHash = currentManifest.get(filePath)
        if (currentHash === undefined || (currentHash === scaffoldHashes.get(filePath) && previousHash !== currentHash)) {
          deletedPaths.add(filePath)
        }
      }
      if (!this.lastSuccessfulManifest) {
        for (const { path: filePath } of scaffoldFiles) deletedPaths.add(filePath)
      }
      const manifest = [...currentManifest].map(([filePath, sha256]) => ({ path: filePath, sha256 }))
      const backend = await input.syncBackend(changedFiles, manifest, scaffoldFiles, [...deletedPaths])
      const result = { filesCount: files.length, unchanged: false, verified: backend.verified, durationMs: Date.now() - startedAt, syncFromExecutionMs }
      if (backend.verified) {
        this.lastSuccessfulHash = hash
        this.lastSuccessfulManifest = currentManifest
      }
      input.onSuccess?.(result)
      return result
    } catch (error) {
      const reason = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'backend_sync_failed'
      input.onFailure(reason, error)
      throw Object.assign(new Error('Backend workspace sync failed.'), { code: 'backend_sync_failed' })
    }
  }
}
