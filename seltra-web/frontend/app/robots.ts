import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/seo'

const PRIVATE = ['/dashboard', '/auth', '/onboarding', '/api/']

// Search and answer-engine crawlers are welcome on the public marketing pages. They are named so the intent is explicit
// and a later blanket rule cannot silently hide Seltra from AI search.
const SEARCH_AND_ANSWER_BOTS = [
  'Googlebot', 'Bingbot', 'DuckDuckBot', 'Applebot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot',
  'Perplexity-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'Google-Extended', 'Amazonbot',
]

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: SEARCH_AND_ANSWER_BOTS, allow: '/', disallow: PRIVATE },
      { userAgent: '*', allow: '/', disallow: PRIVATE },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  }
}
