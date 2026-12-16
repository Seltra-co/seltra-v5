/**
 * Whether the chat should keep jumping to the newest content.
 *
 * Distance from the bottom alone is not enough: a small upward swipe stays "near the bottom", so the next streamed
 * update pulled the merchant straight back down and the chat shook. Moving up lets go; coming back down to the end
 * takes hold again.
 */
export function followsStream(
  following: boolean,
  previousTop: number,
  viewport: { scrollTop: number; scrollHeight: number; clientHeight: number },
): boolean {
  const gap = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
  // Content shrinking also lowers scrollTop, but leaves the view at the end: that is not the merchant moving.
  if (viewport.scrollTop < previousTop && gap > 4) return false
  return gap < 96 ? true : following
}
