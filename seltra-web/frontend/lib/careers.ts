//seltra-web/frontend/lib/careers.ts
export const CANDIDATE_KEY = 'seltra-candidate'

export const CAREERS_API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001').replace(/\/$/, '')

export interface StoredCandidate {
  slug: string
  name: string
  email: string
  at: number
}

export function readCandidate(slug: string): StoredCandidate | null {
  try {
    const raw = sessionStorage.getItem(CANDIDATE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredCandidate
    return parsed.slug === slug ? parsed : null
  } catch {
    return null
  }
}
