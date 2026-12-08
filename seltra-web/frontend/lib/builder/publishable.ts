/**
 * Whether a project has anything of the merchant's own to publish. A new project, or a first build that failed
 * before writing code, holds only the starter page.
 *
 * Saved screenshots and preview links are no proof: the starter page has both.
 */
export function hasPublishableVersion(input: {
  /** Counts finished builds. */
  version?: number
  publishedUrl?: string | null
  runComplete: boolean
  building: boolean
  /** The builder's replies in this chat. */
  replies: string[]
}): boolean {
  if ((input.version ?? 0) > 0 || input.publishedUrl || input.runComplete) return true
  // A build that stopped part-way still has the merchant's own code once it has settled.
  return !input.building && input.replies.some((reply) => /<dyad-(?:write|search-replace|edit)\s[^>]*path="src\//.test(reply))
}
