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

type ApiTarget = { account: string; token: string; bucket: string }

/** The Cloudflare API route to the media bucket, when this deploy has an account token for it. */
function apiTarget(env: NodeJS.ProcessEnv = process.env): ApiTarget | null {
  const bucket = env.R2_BUCKET_ROUTES?.trim()
  const account = (env.R2_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim()
  const token = (env.R2_API_TOKEN || env.R2_TOKEN || env.CLOUDFLARE_API_TOKEN || '').trim()
  return bucket && account && token ? { account, token, bucket } : null
}

/**
 * Writes one object through the Cloudflare API rather than the S3 endpoint. Uploads to the S3 endpoint can fail
 * from some Cloudflare locations (from Accra they wait about 40 seconds and end in a 500) while the API takes them
 * in about a second, so the API is tried first and the S3 endpoint stays as the fallback.
 */
async function putThroughApi(target: ApiTarget, key: string, body: Buffer, type: string, fetcher: typeof fetch = fetch) {
  const path = key.split('/').map(encodeURIComponent).join('/')
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(target.account)}/r2/buckets/${encodeURIComponent(target.bucket)}/objects/${path}`
  const response = await fetcher(url, {
    method: 'PUT',
    headers: { authorization: `Bearer ${target.token}`, 'content-type': type },
    body: new Blob([Uint8Array.from(body)]),
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`R2 API upload failed with ${response.status}`)
}

/** Stores one image and returns its public URL. Same shape as the old Cloudinary helper, so callers did not change. */
export async function uploadImageBuffer(
  base64: string,
  mimeType: string,
  publicId: string,
  fetcher: typeof fetch = fetch,
): Promise<{ secure_url: string }> {
  const type = (mimeType || 'image/jpeg').toLowerCase()
  const store = routesStore()
  const target = apiTarget()
  if (!store && !target) {
    logger.warn('R2 is not configured (R2_BUCKET_ROUTES and its keys); this image is stored on Cloudinary.')
    return uploadToCloudinary(base64, type, publicId)
  }
  const key = mediaKey(publicId, type)
  const body = Buffer.from(base64, 'base64')
  if (target) {
    try {
      await putThroughApi(target, key, body, type, fetcher)
      return { secure_url: `${mediaBaseUrl()}/${key}` }
    } catch (error) {
      if (!store) throw error
      logger.warn(`${error instanceof Error ? error.message : 'R2 API upload failed'}; trying the S3 endpoint.`)
    }
  }
  await store!.put(key, body, type)
  return { secure_url: `${mediaBaseUrl()}/${key}` }
}
