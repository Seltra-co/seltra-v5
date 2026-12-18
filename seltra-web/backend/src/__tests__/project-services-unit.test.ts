import { hashPassword, validateCredentials, verifyPassword } from '../project-services/app-auth.service'
import { isAllowed, validateData } from '../project-services/data.service'
import { normalizeOrigin } from '../project-services/provisioning.service'
import { RateLimiter } from '../project-services/rate-limiter'
import { resolveProjectDataUrl } from '../project-services/project-data.db'

describe('collection access matrix (fails closed)', () => {
  const anon = { kind: 'anonymous' } as const
  const user = { kind: 'user', userId: 'u', role: 'user' } as const
  const admin = { kind: 'user', userId: 'a', role: 'admin' } as const
  const merchant = { kind: 'merchant' } as const

  it('public_create: anyone creates, nobody but the merchant reads or edits', () => {
    expect(isAllowed('public_create', 'create', anon).allowed).toBe(true)
    for (const op of ['read', 'update', 'delete'] as const) {
      expect(isAllowed('public_create', op, anon).allowed).toBe(false)
      expect(isAllowed('public_create', op, admin).allowed).toBe(false)
      expect(isAllowed('public_create', op, merchant).allowed).toBe(true)
    }
  })
  it('public_read: anyone reads, nobody but the merchant writes', () => {
    expect(isAllowed('public_read', 'read', anon).allowed).toBe(true)
    for (const op of ['create', 'update', 'delete'] as const) {
      expect(isAllowed('public_read', op, user).allowed).toBe(false)
      expect(isAllowed('public_read', op, admin).allowed).toBe(false)
    }
  })
  it('owner: signed-in only and scoped to own rows (admins see all)', () => {
    expect(isAllowed('owner', 'read', anon).allowed).toBe(false)
    expect(isAllowed('owner', 'read', user)).toEqual({ allowed: true, ownerScoped: true })
    expect(isAllowed('owner', 'read', admin)).toEqual({ allowed: true, ownerScoped: false })
  })
  it('admin: only admins', () => {
    expect(isAllowed('admin', 'read', user).allowed).toBe(false)
    expect(isAllowed('admin', 'read', admin).allowed).toBe(true)
  })
  it('unknown access mode denies', () => { expect(isAllowed('whatever' as any, 'read', user).allowed).toBe(false) })
})

describe('validateData', () => {
  it('rejects non-objects, deep nesting, oversized and polluting payloads', () => {
    expect(() => validateData([1])).toThrow()
    expect(() => validateData('x')).toThrow()
    let deep: any = { v: 1 }
    for (let i = 0; i < 8; i++) deep = { n: deep }
    expect(() => validateData(deep)).toThrow(/nested/)
    expect(() => validateData({ big: 'x'.repeat(70_000) })).toThrow(/60KB/)
    expect(() => validateData(JSON.parse('{"constructor":{"a":1}}'))).toThrow()
  })
  it('enforces declared field types', () => {
    expect(validateData({ n: 1, d: '2026-01-02' }, { n: 'number', d: 'date' })).toEqual({ n: 1, d: '2026-01-02' })
    expect(validateData({ n: '1' }, { n: 'number' })).toEqual({ n: 1 })
    expect(() => validateData({ n: 'abc' }, { n: 'number' })).toThrow()
    expect(() => validateData({ d: 'yesterday-ish' }, { d: 'date' })).toThrow()
    // A field the manifest forgot is kept, not refused: this is the booking form's "customerName" error.
    expect(validateData({ n: 1, customerName: 'Ama' }, { n: 'number' })).toEqual({ n: 1, _undeclared: { customerName: 'Ama' } })
    expect(validateData({ phone: 233 }, { n: 'number' })).toEqual({ _undeclared: { phone: 233 } })
  })
  it('still refuses undeclared fields that are nested, oversized, oddly named or too many', () => {
    expect(() => validateData({ other: { a: 1 } }, { n: 'number' })).toThrow(/not declared/)
    expect(() => validateData({ other: 'x'.repeat(2_001) }, { n: 'number' })).toThrow(/not declared/)
    expect(() => validateData({ _undeclared: 'x' }, { n: 'number' })).toThrow(/not declared/)
    expect(() => validateData({ 'a b': 1 }, { n: 'number' })).toThrow(/not declared/)
    expect(() => validateData(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`f${i}`, 'x'])), { n: 'number' })).toThrow(/not declared/)
  })
})

describe('credentials + hashing', () => {
  it('validates and normalizes', () => {
    expect(validateCredentials('  Ada@X.com ', 'longenough')).toEqual({ email: 'ada@x.com', password: 'longenough' })
    expect(() => validateCredentials('nope', 'longenough')).toThrow()
    expect(() => validateCredentials('a@x.com', 'short')).toThrow()
    expect(() => validateCredentials('a@x.com', 'p'.repeat(129))).toThrow()
    expect(() => validateCredentials('a@x.com', 'A@X.COM')).toThrow()
    expect(() => validateCredentials(1, 2)).toThrow()
  })
  it('scrypt hashes are salted, verifiable and never contain the password', async () => {
    const a = await hashPassword('correct horse')
    const b = await hashPassword('correct horse')
    expect(a).not.toBe(b)
    expect(a).not.toContain('correct horse')
    expect(await verifyPassword('correct horse', a)).toBe(true)
    expect(await verifyPassword('Correct horse', a)).toBe(false)
    expect(await verifyPassword('x', 'garbage')).toBe(false)
  })
})

describe('RateLimiter', () => {
  it('allows up to the limit then returns a retry delay, and recovers', () => {
    const rl = new RateLimiter(3, 1000)
    expect([0, 0, 0].map(() => rl.take('k', 1000))).toEqual([0, 0, 0])
    expect(rl.take('k', 1100)).toBeGreaterThan(0)
    expect(rl.take('other', 1100)).toBe(0)
    expect(rl.take('k', 2500)).toBe(0)
  })
  it('stays bounded under key flooding', () => {
    const rl = new RateLimiter(1, 1000, 50)
    for (let i = 0; i < 500; i++) rl.take(`k${i}`, 1000 + i)
    rl.take('z', 100000)
    expect((rl as any).hits.size).toBeLessThanOrEqual(50)
  })
})

describe('origins + data url resolution', () => {
  it('only accepts https (or localhost http) origins', () => {
    expect(normalizeOrigin('https://shop.seltra.co/path?x=1')).toBe('https://shop.seltra.co')
    expect(normalizeOrigin('http://localhost:5173')).toBe('http://localhost:5173')
    for (const bad of ['http://evil.com', 'javascript:alert(1)', 'nonsense', '*']) expect(normalizeOrigin(bad)).toBeNull()
  })
  it('requires an explicit data database in production but falls back to dev DATABASE_URL elsewhere', () => {
    expect(resolveProjectDataUrl({ NODE_ENV: 'production', DATABASE_URL: 'postgres://core' } as any).source).toBe('unconfigured')
    expect(resolveProjectDataUrl({ NODE_ENV: 'production', PROJECT_DATA_DATABASE_URL: 'postgres://apps', DATABASE_URL: 'postgres://core' } as any)).toEqual({ url: 'postgres://apps', source: 'dedicated' })
    expect(resolveProjectDataUrl({ NODE_ENV: 'development', DATABASE_URL: 'postgres://core' } as any).source).toBe('dev-fallback')
  })
})
