/**
 * Core refuses unsafe or unreadable attachments with a merchant-safe sentence (attachment_safety.ts,
 * office_text_extract.ts, the per-message file limit). These are the merchant's file to fix, not a
 * Seltra fault, so the UI shows the sentence plainly and offers no Retry (retrying fails the same way).
 */
/** The chat reply after a refused file: nothing was read or changed, and the merchant can resend. */
export const ATTACHMENT_REFUSED_REPLY = 'I didn’t read your message or change anything, because one of your files couldn’t be attached. Remove that file or attach a different one, then send your message again.'

const IMAGE_SIGNATURES: Record<string, (b: Uint8Array) => boolean> = {
  png: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38,
  webp: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
}

/** Programs: Windows (MZ), Linux (ELF), macOS (Mach-O) and scripts with a #! line. */
function isProgram(b: Uint8Array): boolean {
  const word = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0
  return (b[0] === 0x4d && b[1] === 0x5a) ||
    (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) ||
    [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(word) ||
    (b[0] === 0x23 && b[1] === 0x21)
}

/**
 * The first-bytes check Core runs (attachment_safety.ts), done in the browser too so an obvious refusal is
 * immediate and never starts a run. Core still checks every file in full; this only catches the plain cases.
 */
export async function quickAttachmentRefusal(files: File[]): Promise<string | undefined> {
  for (const file of files) {
    const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer())
    const label = `"${file.name}"`
    if (isProgram(bytes)) return `${label} was not attached: programs, scripts and macro-enabled files can't be uploaded.`
    const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? ''
    const matches = IMAGE_SIGNATURES[ext]
    if (matches && bytes.length >= 4 && !matches(bytes)) return `${label} was not attached: its contents are not a real ${ext.toUpperCase()} file.`
  }
  return undefined
}

export function attachmentRefusalText(reason: unknown): string | undefined {
  if (reason && typeof reason === 'object') {
    const record = reason as Record<string, unknown>
    for (const key of ['message', 'error', 'reason', 'user_message']) {
      const found = attachmentRefusalText(record[key])
      if (found) return found
    }
    return undefined
  }
  if (typeof reason !== 'string') return undefined
  const text = reason
    .replace(/^Sorry, there was an error processing your request:\s*/i, '')
    .replace(/^(?:Error invoking remote method '[^']+':\s*)/i, '')
    .replace(/^(?:[A-Z][A-Za-z]*Error|DyadError)(?:\s*\[[^\]]*\])?\s*:\s*/, '')
    .trim()
  return /was not attached|can.t be uploaded|could not be read|You can attach up to \d+ files/i.test(text) ? text.split('\n')[0] : undefined
}
