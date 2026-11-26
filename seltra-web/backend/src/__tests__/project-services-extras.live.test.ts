// Live tests (real Postgres + real Cloudflare R2): verification, reset, magic link, OAuth callback, file uploads.
// Run: RUN_PROJECT_SERVICES_LIVE=1 npx jest src/__tests__/project-services-extras.live.test.ts
import { randomUUID } from 'node:crypto'

const live = process.env.RUN_PROJECT_SERVICES_LIVE === '1'
if (live) require('dotenv').config()
jest.setTimeout(240_000)

import { AppAuthService } from '../project-services/app-auth.service'
import { normalizeCapabilities } from '../project-services/capabilities'
import { DataService } from '../project-services/data.service'
import { FilesService, safeFileName } from '../project-services/files.service'
import { readState, signState } from '../project-services/oauth'
import { ProjectDataDb } from '../project-services/project-data.db'
import { ProjectRecord, ProvisioningService } from '../project-services/provisioning.service'

const ORIGIN = 'https://extras.example.com'
const caps = normalizeCapabilities({
  applicationType: 'full_stack',
  data: { required: true, collections: [{ name: 'notes', access: 'owner' }] },
  authentication: { required: true, methods: ['email_password', 'magic_link', 'oauth'], roles: ['user', 'admin'] },
  storage: { fileStorageRequired: true, categories: ['documents', 'public_avatars'] },
})

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)])

;(live ? describe : describe.skip)('auth extras + files (live)', () => {
  process.env.OAUTH_STATE_SECRET ||= 'test-state-secret-0123456789'
  process.env.GOOGLE_OAUTH_CLIENT_ID ||= 'test-client'
  process.env.GOOGLE_OAUTH_CLIENT_SECRET ||= 'test-secret'
  process.env.PROJECT_SERVICES_PUBLIC_URL ||= 'http://localhost:3001'

  const db = new ProjectDataDb()
  const provisioning = new ProvisioningService(db)
  const sent: Array<{ to: string; kind: string; url: string }> = []
  const mailer = { send: async (_p: ProjectRecord, m: { to: string; kind: string; url: string }) => { sent.push(m) } } as never
  let googleProfile = { sub: 'g-1', email: 'gina@example.com', email_verified: true, name: 'Gina' }
  const fakeFetch = (async (url: string) => {
    const u = String(url)
    if (u.includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 })
    return new Response(JSON.stringify(googleProfile), { status: 200 })
  }) as unknown as typeof fetch
  const auth = new AppAuthService(db, mailer, fakeFetch)
  const data = new DataService(db)
  const files = new FilesService(db, provisioning)
  const appId = `x-${randomUUID()}`
  const appId2 = `x-${randomUUID()}`
  let P: ProjectRecord
  let P2: ProjectRecord
  const ctx = { ip: '203.0.113.50' }
  const tokenOf = (url: string) => new URL(url).searchParams.get('seltra_token')!

  beforeAll(async () => {
    P = await provisioning.ensureProvisioned({ tenantId: `t-${appId}`, appId, capabilities: caps, origins: [ORIGIN] })
    P2 = await provisioning.ensureProvisioned({ tenantId: `t2-${appId}`, appId: appId2, capabilities: caps, origins: ['https://other-extras.example.com'] })
  })
  afterAll(async () => {
    await provisioning.purgeNow(appId).catch(() => undefined)
    await provisioning.purgeNow(appId2).catch(() => undefined)
    await db.onModuleDestroy()
  })

  describe('email verification', () => {
    it('sends a single-use link that verifies the email', async () => {
      const { user, session } = await auth.register(P, { email: 'vera@example.com', password: 'a decent password' }, ctx)
      expect(user.emailVerified).toBe(false)
      const a = await auth.authenticate(P, session.token)
      await auth.requestEmailVerification(P, a!.user.id, ORIGIN, ctx)
      const mail = sent.find((m) => m.to === 'vera@example.com' && m.kind === 'verify')!
      expect(mail.url.startsWith(`${ORIGIN}/?`)).toBe(true)
      const token = tokenOf(mail.url)
      expect((await auth.confirmEmailVerification(P, token)).user.emailVerified).toBe(true)
      await expect(auth.confirmEmailVerification(P, token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' }) // replay
    })
    it('refuses to build a link for an origin the project does not allow', async () => {
      await expect(auth.requestEmailVerification(P, randomUUID(), 'https://evil.example', ctx)).rejects.toMatchObject({ code: 'ORIGIN_REQUIRED' })
      await expect(auth.forgotPassword(P, 'vera@example.com', undefined, ctx)).rejects.toMatchObject({ code: 'ORIGIN_REQUIRED' })
    })
  })

  describe('password reset', () => {
    it('does not reveal whether an account exists and never emails unknown addresses', async () => {
      const before = sent.length
      expect(await auth.forgotPassword(P, 'nobody@example.com', ORIGIN, ctx)).toEqual({ ok: true })
      expect(sent.length).toBe(before)
    })
    it('resets the password once, revokes every session and rejects the old password', async () => {
      const login = await auth.login(P, { email: 'vera@example.com', password: 'a decent password' }, { ip: '203.0.113.51' })
      await auth.forgotPassword(P, 'Vera@Example.com', ORIGIN, { ip: '203.0.113.52' })
      const token = tokenOf(sent.filter((m) => m.kind === 'reset').at(-1)!.url)
      await expect(auth.resetPassword(P, token, 'short')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' })
      await auth.resetPassword(P, token, 'a brand new password')
      await expect(auth.resetPassword(P, token, 'another new password')).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
      expect(await auth.authenticate(P, login.session.token)).toBeNull()
      await expect(auth.login(P, { email: 'vera@example.com', password: 'a decent password' }, { ip: '203.0.113.53' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' })
      expect((await auth.login(P, { email: 'vera@example.com', password: 'a brand new password' }, { ip: '203.0.113.54' })).user.emailVerified).toBe(true)
    })
    it('a token from project A is useless in project B', async () => {
      await auth.register(P2, { email: 'vera@example.com', password: 'project b password' }, ctx)
      await auth.forgotPassword(P, 'vera@example.com', ORIGIN, { ip: '203.0.113.60' })
      const token = tokenOf(sent.filter((m) => m.kind === 'reset').at(-1)!.url)
      await expect(auth.resetPassword(P2, token, 'hijacked password')).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
    })
    it('throttles repeated reset requests per address', async () => {
      const start = sent.length
      for (let i = 0; i < 6; i++) await auth.forgotPassword(P, 'throttle@example.com', ORIGIN, { ip: `198.18.0.${i}` })
      await auth.register(P, { email: 'throttle@example.com', password: 'throttle password' }, { ip: '198.18.1.1' })
      const afterRegister = sent.length
      for (let i = 0; i < 6; i++) await auth.forgotPassword(P, 'throttle@example.com', ORIGIN, { ip: `198.18.2.${i}` })
      expect(afterRegister - start).toBe(0)
      expect(sent.length - afterRegister).toBeLessThanOrEqual(1) // earlier unknown-address attempts already consumed the hourly allowance
    })
  })

  describe('magic link', () => {
    it('creates a passwordless account, signs in once, and marks the email verified', async () => {
      await auth.requestMagicLink(P, 'maggie@example.com', ORIGIN, ctx)
      const mail = sent.find((m) => m.to === 'maggie@example.com' && m.kind === 'magic')!
      const token = tokenOf(mail.url)
      const { user, session } = await auth.confirmMagicLink(P, token, ctx)
      expect(user).toMatchObject({ email: 'maggie@example.com', emailVerified: true, role: 'user' })
      expect(await auth.authenticate(P, session.token)).not.toBeNull()
      await expect(auth.confirmMagicLink(P, token, ctx)).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
      await expect(auth.login(P, { email: 'maggie@example.com', password: 'whatever password' }, { ip: '203.0.113.70' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' })
    })
    it('rejects invalid emails', async () => {
      await expect(auth.requestMagicLink(P, 'not-an-email', ORIGIN, ctx)).rejects.toMatchObject({ code: 'INVALID_EMAIL' })
    })
  })

  describe('google oauth', () => {
    const run = async (profile?: Partial<typeof googleProfile>) => {
      if (profile) googleProfile = { ...googleProfile, ...profile }
      const { url } = auth.oauthStart(P, ORIGIN)
      const state = new URL(url).searchParams.get('state')!
      return { url, back: new URL(await auth.oauthCallback((id) => provisioning.get(id), { code: 'abc', state })) }
    }
    it('builds a PKCE authorization URL and a signed, expiring state', async () => {
      const { url } = auth.oauthStart(P, ORIGIN)
      const q = new URL(url).searchParams
      expect(q.get('code_challenge_method')).toBe('S256')
      expect(q.get('redirect_uri')).toContain('/api/v5/app-services/v1/auth/oauth/google/callback')
      const { state } = signState(appId, ORIGIN, 1000)
      expect(() => readState(state, 1000 + 11 * 60_000)).toThrow()
      expect(() => readState(state.slice(0, -2) + 'xx', 1500)).toThrow()
      expect(readState(state, 1500).payload).toMatchObject({ a: appId, o: ORIGIN })
    })
    it('refuses to start from a non-allowed origin', () => {
      expect(() => auth.oauthStart(P, 'https://evil.example')).toThrow()
    })
    it('creates a verified user, redirects with a single-use code, and the code exchanges for a session', async () => {
      const { back } = await run()
      expect(back.origin).toBe(ORIGIN)
      const code = back.searchParams.get('seltra_code')!
      const { user, session } = await auth.oauthExchange(P, code, ctx)
      expect(user).toMatchObject({ email: 'gina@example.com', emailVerified: true, name: 'Gina' })
      expect(await auth.authenticate(P, session.token)).not.toBeNull()
      await expect(auth.oauthExchange(P, code, ctx)).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
    })
    it('links to an existing account by verified email, and refuses unverified provider emails', async () => {
      await auth.register(P, { email: 'link@example.com', password: 'link me password' }, { ip: '203.0.113.80' })
      const linked = await run({ sub: 'g-2', email: 'link@example.com' })
      const { user } = await auth.oauthExchange(P, linked.back.searchParams.get('seltra_code')!, ctx)
      expect(user.email).toBe('link@example.com')
      const unverified = await run({ sub: 'g-3', email: 'liar@example.com', email_verified: false })
      expect(unverified.back.searchParams.get('seltra_error')).toBe('EMAIL_NOT_VERIFIED')
    })
    it('a state minted for project A cannot complete against project B', async () => {
      const { state } = signState(appId, 'https://other-extras.example.com')
      const out = new URL(await auth.oauthCallback((id) => provisioning.get(id), { code: 'abc', state }).catch(() => 'https://x.test/?e=1'))
      expect(out.searchParams.get('seltra_code')).toBeNull()
    })
  })

  describe('file uploads (real R2)', () => {
    let userA: { kind: 'user'; userId: string; role: string }
    let userB: { kind: 'user'; userId: string; role: string }
    beforeAll(async () => {
      const a = await auth.register(P, { email: 'filea@example.com', password: 'file a password' }, { ip: '203.0.113.90' })
      const b = await auth.register(P, { email: 'fileb@example.com', password: 'file b password' }, { ip: '203.0.113.91' })
      userA = { kind: 'user', userId: a.user.id, role: 'user' }
      userB = { kind: 'user', userId: b.user.id, role: 'user' }
    })

    it('uploads a PNG, stores metadata, and serves it through a short-lived signed URL', async () => {
      const f = await files.upload(P, userA, { category: 'documents', name: 'My Pic!.exe', contentType: 'image/png', bytes: PNG })
      expect(f).toMatchObject({ category: 'documents', contentType: 'image/png', size: PNG.length, public: false })
      expect(f.name).toBe('My-Pic.png') // extension comes from the verified type, not the client
      const { url } = await files.url(P, userA, f.id)
      const res = await fetch(url)
      expect(res.status).toBe(200)
      expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true)
      expect(url).toContain('X-Amz-Expires=300')
      expect(url).not.toContain(process.env.R2_SECRET_ACCESS_KEY!)
    })
    it('private files are visible only to their owner', async () => {
      const f = await files.upload(P, userA, { category: 'documents', name: 'secret', contentType: 'image/png', bytes: PNG })
      await expect(files.url(P, userB, f.id)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
      await expect(files.remove(P, userB, f.id)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
      await expect(files.url(P, { kind: 'anonymous' }, f.id)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
      expect((await files.list(P, userB)).data).toHaveLength(0)
      expect((await files.list(P, userA)).data.length).toBeGreaterThanOrEqual(2)
    })
    it('public_ categories are readable by anyone with the signed URL', async () => {
      const f = await files.upload(P, userA, { category: 'public_avatars', name: 'avatar', contentType: 'image/png', bytes: PNG })
      expect(f.public).toBe(true)
      expect((await fetch((await files.url(P, { kind: 'anonymous' }, f.id)).url)).status).toBe(200)
    })
    it('is project-scoped: project B cannot see project A files', async () => {
      const f = (await files.list(P, userA)).data[0]
      await expect(files.url(P2, { kind: 'merchant' }, f.id)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
    })
    it('rejects anonymous uploads, undeclared categories, wrong/fake types, empty and oversize files', async () => {
      const base = { category: 'documents', name: 'x', contentType: 'image/png', bytes: PNG }
      await expect(files.upload(P, { kind: 'anonymous' }, base)).rejects.toMatchObject({ status: 401 })
      await expect(files.upload(P, userA, { ...base, category: 'secrets' })).rejects.toMatchObject({ code: 'UNKNOWN_CATEGORY' })
      await expect(files.upload(P, userA, { ...base, contentType: 'application/x-msdownload' })).rejects.toMatchObject({ status: 415 })
      await expect(files.upload(P, userA, { ...base, contentType: 'image/jpeg' })).rejects.toMatchObject({ code: 'CONTENT_MISMATCH' }) // PNG bytes claiming JPEG
      await expect(files.upload(P, userA, { ...base, bytes: Buffer.from('<?php echo 1;') , contentType: 'image/png' })).rejects.toMatchObject({ code: 'CONTENT_MISMATCH' })
      await expect(files.upload(P, userA, { ...base, bytes: Buffer.alloc(0) })).rejects.toMatchObject({ code: 'EMPTY_FILE' })
      await expect(files.upload(P, userA, { ...base, bytes: Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]) })).rejects.toMatchObject({ status: 413 })
    })
    it('owner delete removes metadata and the R2 object', async () => {
      const f = await files.upload(P, userA, { category: 'documents', name: 'gone', contentType: 'image/png', bytes: PNG })
      const { url } = await files.url(P, userA, f.id)
      expect((await fetch(url)).status).toBe(200)
      await files.remove(P, userA, f.id)
      await expect(files.url(P, userA, f.id)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
      expect((await fetch(url)).status).toBe(404)
    })
    it('purging a project erases its R2 objects', async () => {
      const tmpApp = `x-${randomUUID()}`
      const p = await provisioning.ensureProvisioned({ tenantId: `t-${tmpApp}`, appId: tmpApp, capabilities: caps, origins: [ORIGIN] })
      const u = await auth.register(p, { email: 'purge@example.com', password: 'purge password 1' }, { ip: '203.0.113.99' })
      const f = await files.upload(p, { kind: 'user', userId: u.user.id, role: 'user' }, { category: 'documents', name: 'p', contentType: 'image/png', bytes: PNG })
      const { url } = await files.url(p, { kind: 'merchant' }, f.id)
      await provisioning.purgeNow(tmpApp)
      expect((await fetch(url)).status).toBe(404)
    })
  })

  it('safeFileName never keeps client extensions or path tricks', () => {
    expect(safeFileName('../../etc/passwd.sh', 'image/png')).toBe('etcpasswd.png')
    expect(safeFileName(undefined, 'application/pdf')).toBe('file.pdf')
    expect(safeFileName('a b.JPG', 'image/jpeg')).toBe('a-b.jpg')
  })
})
