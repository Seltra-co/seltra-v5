/**
 * Conversation memory for the dashboard.
 *
 * Each conversation belongs to one store. The browser keeps a copy of each conversation and of the store it belongs
 * to, so reopening paints at once. The database is the lasting record and also serves other devices; when it answers,
 * it is used unless the browser holds a newer copy of the same thread (a reply saved here but not yet stored there).
 */

import { proseOf } from './workbench/stored-reply.ts'

export type ThreadMode = 'build' | 'plan' | 'chat'
export type ThreadMessage = { role: 'user' | 'assistant'; content: string; createdAt?: string; mode?: ThreadMode }

const storeKey = (conversationId: string) => `seltra:conv-store:${conversationId}`

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function storage(): StorageLike | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

export function rememberConversationStore(conversationId: string, storeId: string, local: StorageLike | null = storage()): void {
  try { local?.setItem(storeKey(conversationId), storeId) } catch { /* Full or blocked storage only loses the shortcut. */ }
}

/** The store a conversation belongs to: the database's answer first, then this browser's memory. */
export function conversationStoreId(conversation: { id: string; store_id?: string | null }, local: StorageLike | null = storage()): string | undefined {
  if (conversation.store_id) return conversation.store_id
  try { return local?.getItem(storeKey(conversation.id)) ?? undefined } catch { return undefined }
}

/** The database copy, unless the browser's copy is the same thread carried further. */
export function preferThread<T extends ThreadMessage>(local: T[] | null | undefined, remote: T[] | null | undefined): T[] {
  const browser = local ?? []
  const database = remote ?? []
  if (!database.length) return browser
  if (browser.length <= database.length) return database
  // Compared on prose alone: the saved copy has the reasoning and file bodies cut out of it.
  const opening = (message?: ThreadMessage) => message && proseOf(message.content).slice(0, 200)
  const sameStart = database.every((message, index) => browser[index]?.role === message.role && opening(browser[index]) === opening(message))
  return sameStart ? browser : database
}

/** A reply can be undone only when it came from a Build turn; Plan and Chat turns change nothing. */
export function replyCanUndo(messageMode: ThreadMode | undefined, livePromptMode: ThreadMode | undefined): boolean {
  return (messageMode ?? livePromptMode) === 'build'
}
