// seltra-web/frontend/lib/builder/pending.ts
// A prompt and its attachments, held in this browser only while the visitor signs in. Nothing here is sent anywhere:
// the dashboard picks it up after authentication and uploads through the signed-in, server-limited path.
import { COMPOSER_LIMITS, isAllowedAttachment } from '@/lib/builder/composer-limits'

export type PendingBuild = { prompt: string; mode: 'build' | 'plan' | 'chat'; attachmentCount: number }
type StoredBuild = { prompt: string; mode: PendingBuild['mode']; files: File[]; figma?: boolean; savedAt?: number }
type TakenBuild = { prompt: string; mode: PendingBuild['mode']; files: File[]; figma?: boolean }

const DB = 'seltra-builder-handoff'
const STORE = 'payloads'
const KEY = 'seltra:pending_builder'
/** A held build is dropped if sign-in takes longer than this, so files never linger on a shared computer. */
const PENDING_TTL_MS = 30 * 60_000
const MODES = new Set<PendingBuild['mode']>(['build', 'plan', 'chat'])

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function clearAll(db: IDBDatabase) {
  return new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).clear()
    tx.oncomplete = () => resolve()
    tx.onerror = () => resolve()
  })
}

/** Keeps only what the composer itself would accept, in case stored data was altered. */
function sanitize(value: StoredBuild | undefined): TakenBuild | null {
  if (!value || typeof value !== 'object') return null
  if (typeof value.savedAt !== 'number' || Date.now() - value.savedAt > PENDING_TTL_MS) return null
  const prompt = typeof value.prompt === 'string' ? value.prompt.slice(0, COMPOSER_LIMITS.maxPromptChars) : ''
  const mode = MODES.has(value.mode) ? value.mode : 'build'
  const files: File[] = []
  let total = 0
  for (const file of Array.isArray(value.files) ? value.files : []) {
    if (!(file instanceof File) || !isAllowedAttachment(file)) continue
    if (files.length >= COMPOSER_LIMITS.maxFiles || total + file.size > COMPOSER_LIMITS.maxTotalBytes) break
    files.push(file)
    total += file.size
  }
  return { prompt, mode, files, figma: value.figma === true }
}

export async function savePendingBuild(payload: { prompt: string; mode: PendingBuild['mode']; files: File[]; figma?: boolean }) {
  const id = crypto.randomUUID()
  const db = await openDb()
  // One held build at a time: anything older is discarded.
  await clearAll(db)
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    const stored: StoredBuild = { prompt: payload.prompt, mode: payload.mode, files: payload.files, figma: payload.figma, savedAt: Date.now() }
    tx.objectStore(STORE).put(stored, id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
  sessionStorage.setItem(KEY, id)
}

export async function takePendingBuild(): Promise<TakenBuild | null> {
  const id = sessionStorage.getItem(KEY)
  if (!id) return null
  sessionStorage.removeItem(KEY)
  const db = await openDb()
  const value = await new Promise<StoredBuild | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const request = tx.objectStore(STORE).get(id)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  await clearAll(db)
  db.close()
  return sanitize(value)
}
