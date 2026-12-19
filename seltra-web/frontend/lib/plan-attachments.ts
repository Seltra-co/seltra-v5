/** Turns what the merchant attached into something small enough to send with the planning request. */
export type PlanAttachment = { name: string; type: string; data: string }

const MAX_FILES = 6
const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024
const MAX_EDGE = 1400

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

/** A screenshot can be several MB; the planner only needs to see it clearly, so it is sent at most 1400px wide as a JPEG. */
async function shrinkImage(file: File): Promise<string> {
  const original = await readAsDataUrl(file)
  if (typeof document === 'undefined') return original
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('decode failed'))
      element.src = original
    })
    const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height))
    // A tall page screenshot keeps its width; only very large ones are scaled down.
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
    const shrunk = canvas.toDataURL('image/jpeg', 0.82)
    return shrunk.length < original.length || file.type === 'image/svg+xml' ? shrunk : original
  } catch {
    return original
  }
}

export async function prepareAttachmentsForPlan(files: File[]): Promise<PlanAttachment[]> {
  const prepared: PlanAttachment[] = []
  for (const file of files.slice(0, MAX_FILES)) {
    try {
      if (file.type.startsWith('image/')) {
        const data = await shrinkImage(file)
        prepared.push({ name: file.name, type: data.startsWith('data:image/jpeg') ? 'image/jpeg' : file.type, data })
      } else if (file.size <= MAX_DOCUMENT_BYTES) {
        prepared.push({ name: file.name, type: file.type || 'application/octet-stream', data: await readAsDataUrl(file) })
      } else {
        // Too big to send for planning: it still counts, the planner just asks what it holds.
        prepared.push({ name: file.name, type: file.type || 'application/octet-stream', data: 'too-large' })
      }
    } catch {
      prepared.push({ name: file.name, type: file.type || 'application/octet-stream', data: 'unreadable' })
    }
  }
  return prepared
}
