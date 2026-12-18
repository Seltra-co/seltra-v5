//seltra-web/frontend/app/layout.tsx
import type { Metadata, Viewport } from 'next'
import { GeistSans } from 'geist/font/sans'
import { GeistMono } from 'geist/font/mono'
import { Fraunces, Poppins } from 'next/font/google'
import { ThemeProvider } from 'next-themes'
import { Toaster } from 'sonner'
import { StoreProvider } from '@/context/StoreContext'
import { WorkspaceProvider } from '@/context/WorkspaceContext'
import { SessionGuard } from '@/components/auth/SessionGuard'
import { ScrollReveal } from '@/components/marketing/ScrollReveal'
import { ScrollToTop } from '@/components/marketing/ScrollToTop'
import { CookieBanner } from '@/components/marketing/CookieBanner'
import { defaultDescription, ogImage, siteName, siteUrl } from '@/lib/seo'
import './globals.css'

const menuFont = Poppins({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-menu',
})

const displayFont = Fraunces({
  variable: '--font-display',
  subsets: ['latin'],
  display: 'swap',
  style: 'normal',
})

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),

  title: {
    default: 'Seltra | AI Commerce Platform for Modern Businesses',
    template: '%s | Seltra',
  },

  description: defaultDescription,

  applicationName: 'Seltra',

  keywords: [
    'Seltra',
    'AI commerce',
    'AI ecommerce',
    'AI storefront',
    'AI online store',
    'AI business',
    'AI agents',
    'AI shopping',
    'commerce automation',
    'ecommerce automation',
    'online store builder',
    'AI website builder',
    'merchant platform',
    'AI startup',
    'digital commerce',
    'small business software',
    'Africa ecommerce',
    'Ghana ecommerce',
    'AI business platform',
    'AI merchant tools',
    'storefront builder',
  ],

  authors: [{ name: 'Seltra' }],
  creator: 'Seltra',
  publisher: 'Seltra',

  category: 'Technology',

  referrer: 'origin-when-cross-origin',

  robots: {
    index: true,
    follow: true,
    nocache: false,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },

  icons: {
    icon: [
      { url: '/assets/brand/icon.svg', type: 'image/svg+xml' },
      { url: '/assets/brand/icon-48.png', type: 'image/png', sizes: '48x48' },
      { url: '/assets/brand/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    shortcut: '/assets/brand/icon-48.png',
    apple: [{ url: '/assets/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },

  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: siteUrl,
    siteName: 'Seltra',
    title: 'Seltra | AI Commerce Platform for Modern Businesses',
    description: defaultDescription,
    images: [
      {
        url: ogImage,
        width: 1200,
        height: 630,
        alt: 'Seltra — AI Commerce Platform',
      },
    ],
  },

  twitter: {
    card: 'summary_large_image',
    site: '@seltra_co',
    creator: '@seltra_co',
    title: 'Seltra | AI Commerce Platform for Modern Businesses',
    description: defaultDescription,
    images: [ogImage],
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Lets safe-area insets apply on notched phones.
  viewportFit: 'cover',
  // Android Chrome shrinks the layout when the keyboard opens, so the composer stays above it.
  interactiveWidget: 'resizes-content',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${GeistSans.variable} ${GeistMono.variable} ${displayFont.variable} ${menuFont.variable}`}
    >
      <head>
        <link rel="preload" href="/assets/brand/logo.png" as="image" />
        <script
          id="seltra-structured-data"
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@graph': [
                {
                  '@type': 'Organization',
                  '@id': `${siteUrl}/#organization`,
                  name: siteName,
                  legalName: 'Seltra Company Limited',
                  alternateName: ['seltra', 'Seltra', 'seltra.co', 'Seltra Company Limited'],
                  url: siteUrl,
                  logo: { '@type': 'ImageObject', url: `${siteUrl}/assets/brand/icon-512.png`, width: 512, height: 512 },
                  image: `${siteUrl}${ogImage}`,
                  description: defaultDescription,
                  foundingLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressCountry: 'GH' } },
                  areaServed: ['GH', 'Africa'],
                  sameAs: ['https://www.linkedin.com/company/seltra-inc/', 'https://www.instagram.com/seltra.co/'],
                },
                {
                  '@type': 'WebSite',
                  '@id': `${siteUrl}/#website`,
                  name: siteName,
                  alternateName: ['seltra', 'seltra.co', 'Seltra Company Limited'],
                  url: siteUrl,
                  inLanguage: 'en',
                  description: defaultDescription,
                  publisher: { '@id': `${siteUrl}/#organization` },
                },
                {
                  '@type': 'SoftwareApplication',
                  name: siteName,
                  applicationCategory: 'BusinessApplication',
                  operatingSystem: 'Web',
                  url: siteUrl,
                  description: defaultDescription,
                  provider: { '@id': `${siteUrl}/#organization` },
                },
              ],
            }).replace(/</g, '\\u003c'),
          }}
        />
      </head>
      <body suppressHydrationWarning>
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
          storageKey="seltra-theme"
        >
          <StoreProvider>
            <WorkspaceProvider>
              <SessionGuard>{children}</SessionGuard>
            </WorkspaceProvider>
            <ScrollReveal />
            <ScrollToTop />
            <CookieBanner />
          </StoreProvider>
          <Toaster
            position="bottom-left"
            toastOptions={{
              style: {
                background: 'hsl(var(--card))',
                border: '1px solid hsl(var(--border))',
                color: 'hsl(var(--foreground))',
              },
            }}
          />
        </ThemeProvider>
      </body>
    </html>
  )
}
