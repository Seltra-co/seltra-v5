import type { NextConfig } from 'next'
import path from 'node:path'

const projectRoot = path.join(__dirname, '../..')

// Baseline browser protections for every page. Kept compatible with the builder (previews are framed by this app,
// never the other way round), the voice composer (microphone on our own origin) and payment and sign-in popups.
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), usb=(), serial=(), hid=(), microphone=(self), interest-cohort=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
  {
    key: 'Content-Security-Policy',
    value: ["frame-ancestors 'self'", "base-uri 'self'", "object-src 'none'", ...(process.env.NODE_ENV === 'production' ? ['upgrade-insecure-requests'] : [])].join('; '),
  },
]

const nextConfig: NextConfig = {
  outputFileTracingRoot: projectRoot,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]
  },
  turbopack: {
    root: projectRoot,
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: '*.unsplash.com' },
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      { protocol: 'https', hostname: 'storage.googleapis.com' },
      { protocol: 'https', hostname: 'fal.media' },
      { protocol: 'https', hostname: '*.fal.media' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      { protocol: 'https', hostname: 'api.dicebear.com' },
      { protocol: 'https', hostname: 'images.pexels.com' },
      { protocol: 'https', hostname: 'pixabay.com' },
      { protocol: 'https', hostname: 'cdn.pixabay.com' },
      { protocol: 'https', hostname: 'example.com' }, 
    ],
    dangerouslyAllowSVG: true,
    // Optimised SVGs are served as sandboxed downloads, so a crafted SVG can never run script on our origin.
    contentDispositionType: 'attachment',
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
  env: {
    NEXT_PUBLIC_ROOT_DOMAIN: process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? 'seltra.co',
  },
  async redirects() {
    return [{ source: '/store', destination: '/dashboard', permanent: false }]
  },
  // Same-origin proxy so the browser never hits cross-origin CORS for auth/API calls
  // (fixes “couldn't reach Seltra” from LAN Network URLs and some preview hosts).
  async rewrites() {
    const api =
      process.env.API_PROXY_TARGET?.replace(/\/$/, '') ||
      process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ||
      'https://seltra-merchant-backend.onrender.com'
    return {
      // afterFiles rewrites run before dynamic routes, so this rewrite (not the
      // app/api/v5/[...path] route handler) serves /api/v5 in production. It
      // keeps large uploads and SSE streams off the function limits. The
      // visitor's signed address is added in proxy.ts before the rewrite.
      afterFiles: [
        {
          source: '/api/v5/:path*',
          destination: `${api}/api/v5/:path*`,
        },
      ],
    }
  },
}

export default nextConfig
