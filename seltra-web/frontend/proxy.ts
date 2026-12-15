//seltra-web/frontend/proxy.ts
import { NextResponse, type NextRequest } from 'next/server'
import { setSignedClientIp } from '@/lib/client-ip.server'

export function proxy(request: NextRequest) {
  const supplied = request.headers.get('x-request-id') || request.headers.get('x-dyad-request-id')
  const requestId = supplied && /^[A-Za-z0-9._:-]{1,128}$/.test(supplied) ? supplied : crypto.randomUUID()
  if (process.env.NODE_ENV === 'development') console.info(JSON.stringify({ event: 'next_http_request', requestId, method: request.method, path: request.nextUrl.pathname, at: new Date().toISOString() }))
  const headers = new Headers(request.headers)
  headers.set('x-request-id', requestId)
  // /api/v5 is served by a next.config rewrite straight to the backend (rewrites win over the [...path] route
  // handler), so the visitor's signed address has to be attached here, before the rewrite, for per-visitor limits.
  if (request.nextUrl.pathname.startsWith('/api/')) {
    headers.delete('x-seltra-client-ip')
    headers.delete('x-seltra-client-ip-sig')
    setSignedClientIp(request, headers)
  }
  const response = NextResponse.next({ request: { headers } })
  response.headers.set('x-request-id', requestId)
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
