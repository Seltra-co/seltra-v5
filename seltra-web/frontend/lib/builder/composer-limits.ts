// Limits for the public (signed-out) composer on the marketing pages. These keep the page usable and cheap to
// abuse-proof; the real enforcement is server-side, after sign-in, where every upload and run is checked again.

export const COMPOSER_LIMITS = {
  maxFiles: 3,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 25 * 1024 * 1024,
  maxPromptChars: 4000,
  /** Sends allowed per minute from one page. */
  sendsPerMinute: 5,
  /** Attachment picks/drops/pastes allowed per minute. */
  attachesPerMinute: 15,
  /** Voice sessions allowed per five minutes, and the longest a session may run. */
  voiceSessionsPerFiveMinutes: 6,
  maxVoiceMs: 120_000,
} as const

/**
 * Only formats a brief can actually use. Anything that can run code or carry active content (programs, scripts,
 * macro documents, HTML, SVG, archives) is refused.
 */
const ALLOWED_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'heic', 'heif',
  'pdf', 'txt', 'md', 'csv', 'docx', 'xlsx', 'pptx',
])

const ALLOWED_TYPES = /^(image\/(png|jpe?g|webp|gif|avif|heic|heif)|application\/pdf|text\/(plain|markdown|csv)|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation))$/i

export function attachmentExtension(name: string) {
  const match = /\.([a-z0-9]{1,8})$/i.exec(name)
  return match ? match[1].toLowerCase() : ''
}

export function isAllowedAttachment(file: { name: string; type: string; size: number }) {
  if (!ALLOWED_EXTENSIONS.has(attachmentExtension(file.name))) return false
  // Browsers leave the type empty for some valid files (e.g. .md); when one is given it has to agree.
  if (file.type && !ALLOWED_TYPES.test(file.type)) return false
  return file.size > 0 && file.size <= COMPOSER_LIMITS.maxFileBytes
}

export const ATTACHMENT_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.avif,.heic,.heif,.pdf,.txt,.md,.csv,.docx,.xlsx,.pptx'
export const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.avif,.heic,.heif'

/** A sliding-window counter kept in memory for the life of the page. */
export function createWindowLimiter(limit: number, windowMs: number) {
  const hits: number[] = []
  return {
    /** Returns seconds to wait, or 0 when the action may go ahead (and records it). */
    take(now = Date.now()) {
      while (hits.length && hits[0] <= now - windowMs) hits.shift()
      if (hits.length >= limit) return Math.max(1, Math.ceil((hits[0] + windowMs - now) / 1000))
      hits.push(now)
      return 0
    },
  }
}
