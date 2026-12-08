/**
 * Shrinks very large photos and screenshots before they are sent. A 12-megapixel phone photo costs upload
 * time and vision tokens without helping the model or the site; 2048 px on the long side keeps it sharp.
 * Small images, GIFs, SVGs and everything that is not an image pass through untouched.
 */
export const MAX_IMAGE_SIDE = 2048
export const RESIZE_ABOVE_BYTES = 1_500_000

export function targetSize(width: number, height: number, max = MAX_IMAGE_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale }
}

/** The new file's name, with the extension that matches its real type (the builder checks that they agree). */
export function renamedFor(name: string, type: string) {
  const extension = type === 'image/webp' ? 'webp' : type === 'image/jpeg' ? 'jpg' : 'png'
  return `${name.replace(/\.[a-z0-9]+$/i, '') || 'image'}.${extension}`
}

export async function shrinkImage(file: File): Promise<File> {
  if (!/^image\/(png|jpe?g|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file
  try {
    const bitmap = await createImageBitmap(file)
    const size = targetSize(bitmap.width, bitmap.height)
    if (size.scale === 1 && file.size <= RESIZE_ABOVE_BYTES) {
      bitmap.close()
      return file
    }
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, size.width, size.height)
    bitmap.close()
    // WebP keeps transparency; a browser that cannot write it returns PNG, and the name follows.
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], renamedFor(file.name, blob.type), { type: blob.type })
  } catch {
    return file
  }
}
