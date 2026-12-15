/** One message typed while offline is kept per project and sent when the connection returns. */
const key = (userId?: string, storeId?: string) => `seltra:offline-prompt:${userId ?? ''}:${storeId ?? 'new'}`

export function queuePrompt(userId: string | undefined, storeId: string | undefined, text: string) {
  if (!text.trim()) return
  try { localStorage.setItem(key(userId, storeId), text) } catch { /* private mode: the text stays in the composer */ }
}

/**
 * Called when a message is actually sent: a queued copy of the same text (for this project, or for a new one) is
 * dropped, so a message the merchant resent by hand is not sent a second time when the connection returns.
 */
export function discardQueuedPrompt(userId: string | undefined, storeId: string | undefined, text: string) {
  const sent = text.trim()
  if (!sent) return
  for (const id of new Set([storeId, undefined])) {
    try {
      if (localStorage.getItem(key(userId, id))?.trim() === sent) localStorage.removeItem(key(userId, id))
    } catch { /* storage blocked: nothing was queued */ }
  }
}

/** Returns the queued message once, removing it. */
export function takeQueuedPrompt(userId: string | undefined, storeId: string | undefined): string | null {
  try {
    const value = localStorage.getItem(key(userId, storeId))
    if (value !== null) localStorage.removeItem(key(userId, storeId))
    return value
  } catch { return null }
}
