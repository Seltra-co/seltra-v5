//store/image-storage.ts
import { Logger } from '@nestjs/common'
import { routesStore } from '../billing/domain-connector'
import { uploadImageBuffer as uploadToCloudinary } from './cloudinary.service'

/**
 * Where every new image Seltra stores goes: snapshots, generated hero and story pictures, merchant uploads and
 * re-hosted links. New images live in R2 (the routes bucket, under media/) and are served by the subdomain-router
 * Worker at https://cdn.seltra.co/media/<key>. Images stored earlier on Cloudinary keep their URLs and keep working.
 * Cloudinary is only used when R2 is not configured, so a deploy without the R2 settings still saves pictures.
 */

const logger = new Logger('ImageStorage')

export const MEDIA_PREFIX = 'media/'

/** The image types the Worker serves. Anything else is refused rather than stored. */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
}

export function mediaBaseUrl(): string {
  return (process.env.MEDIA_PUBLIC_BASE_URL?.trim() || 'https://cdn.seltra.co').replace(/\/+$/, '')
}

/**
 * The R2 key for an image: media/<publicId>-<version>.<ext>, with the publicId reduced to safe path segments. The
 * version makes every upload its own object: the CDN caches images for a year, so replacing a product photo under
 * the same key would keep showing the old one (Cloudinary avoided this with versioned URLs).
 */
export function mediaKey(publicId: string, mimeType: string, version: string = Date.now().toString(36)): string {
  const extension = EXTENSIONS[mimeType.toLowerCase()]
  if (!extension) throw new Error(`Unsupported image type: ${mimeType}`)
  const segments = publicId.split('/')
    .map((segment) => segment.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 80))
    .filter(Boolean)
    .slice(0, 6)
  if (!segments.length) throw new Error('An image needs a name to be stored.')
  return `${MEDIA_PREFIX}${segments.join('/')}-${version}.${extension}`
}

/** Stores one image and returns its public URL. Same shape as the old Cloudinary helper, so callers did not change. */
export async function uploadImageBuffer(base64: string, mimeType: string, publicId: string): Promise<{ secure_url: string }> {
  const type = (mimeType || 'image/jpeg').toLowerCase()
  const store = routesStore()
  if (!store) {
    logger.warn('R2 is not configured (R2_BUCKET_ROUTES and its keys); this image is stored on Cloudinary.')
    return uploadToCloudinary(base64, type, publicId)
  }
  const key = mediaKey(publicId, type)
  await store.put(key, Buffer.from(base64, 'base64'), type)
  return { secure_url: `${mediaBaseUrl()}/${key}` }
}
