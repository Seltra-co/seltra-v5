import { NextResponse } from 'next/server'

// Development only: writes the phone reload diagnostic (lib/reload-diagnostic.ts) into the Next.js log.
export async function POST(request: Request) {
  if (process.env.NODE_ENV !== 'development') return new NextResponse(null, { status: 404 })
  const text = (await request.text()).slice(0, 4000)
  let report: unknown = text
  try { report = JSON.parse(text) } catch { /* keep the raw text */ }
  console.info(JSON.stringify({ event: 'client_reload_diagnostic', report }))
  return new NextResponse(null, { status: 204 })
}
