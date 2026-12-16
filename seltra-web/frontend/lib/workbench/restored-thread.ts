/** The image grid is saved by the dashboard; Core's chat never holds it. */
const IMAGE_GRID = '<dyad-image-generation'

/**
 * A thread restored from Core replaces what is on screen only when it already contains it. While a new
 * prompt is being sent, the stored chat is older than the screen: replacing would make the user's own
 * message and the first reply vanish when the workspace finally connects.
 */
export function adoptRestoredThread<T extends { role: string; content: string }>(current: T[], restored: T[]): T[] {
  if (current.length === 0) return restored
  const lastUser = [...current].reverse().find((message) => message.role === 'user')
  if (!lastUser) return restored
  const wanted = lastUser.content.trim()
  // Core may keep the prompt wrapped in instructions; the merchant's words inside it still identify the thread.
  if (!restored.some((message) => message.role === 'user' && message.content.trim().includes(wanted))) return current
  const hasGrid = (thread: T[]) => thread.some((message) => message.content.includes(IMAGE_GRID))
  if (hasGrid(current) && !hasGrid(restored)) return current
  // Core's chat does not hold a Plan turn's plan (it arrives as plan:update), so its copy can lack the latest reply
  // the saved conversation shows; never swap the merchant's plan away for it.
  const lastReply = [...current].reverse().find((message) => message.role === 'assistant')?.content.trim()
  if (!lastReply) return restored
  const probe = lastReply.slice(-200)
  return restored.some((message) => message.role === 'assistant' && message.content.includes(probe)) ? restored : current
}
