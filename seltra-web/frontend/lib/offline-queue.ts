/** One message typed while offline is kept per project and sent when the connection returns. */
const key = (userId?: string, storeId?: string) => `seltra:offline-prompt:${userId ?? ''}:${storeId ?? 'new'}`

export function queuePrompt(userId: string | undefined, storeId: string | undefined, text: string) {
  if (!text.trim()) return
  try { localStorage.setItem(key(userId, storeId), text) } catch { /* private mode: the text stays in the composer */ }
}

/** Returns the queued message once, removing it. */
export function takeQueuedPrompt(userId: string | undefined, storeId: string | undefined): string | null {
  try {
    const value = localStorage.getItem(key(userId, storeId))
    if (value !== null) localStorage.removeItem(key(userId, storeId))
    return value
  } catch { return null }
}
