import { timingSafeEqual } from 'node:crypto'
import { revalidateTag } from 'next/cache'

/**
 * Called by the backend when the list of live stores changes. Marks the Businesses page's cached store list stale;
 * the next visit rebuilds it once. Protected by a shared secret so nobody else can force rebuilds.
 */
export async function POST(request: Request) {
  const secret = process.env.SHOWCASE_REVALIDATE_SECRET
  if (!secret) return Response.json({ ok: false, error: 'not configured' }, { status: 503 })
  const given = request.headers.get('x-showcase-secret') ?? ''
  const a = Buffer.from(given)
  const b = Buffer.from(secret)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return Response.json({ ok: false }, { status: 401 })
  revalidateTag('showcase', 'max')
  return Response.json({ ok: true })
}
