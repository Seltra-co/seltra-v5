// Live isolation + security suite against a REAL Postgres (the dev Neon database by default).
// Run: RUN_PROJECT_SERVICES_LIVE=1 npx jest src/__tests__/project-services.live.test.ts
// Everything is created under random app ids and purged afterwards.
import { randomUUID } from 'node:crypto'

const live = process.env.RUN_PROJECT_SERVICES_LIVE === '1'
if (live) require('dotenv').config()
jest.setTimeout(120_000)

import { AppAuthService } from '../project-services/app-auth.service'
import { normalizeCapabilities } from '../project-services/capabilities'
import { DataService } from '../project-services/data.service'
import { ProjectDataDb } from '../project-services/project-data.db'
import { ProvisioningService, ProjectRecord } from '../project-services/provisioning.service'

const caps = normalizeCapabilities({
  applicationType: 'authenticated',
  data: { required: true, collections: [
    { name: 'leads', access: 'public_create', fields: { email: 'string', note: 'string' } },
    { name: 'notes', access: 'owner' },
    { name: 'catalog', access: 'public_read' },
    { name: 'staff', access: 'admin' },
  ] },
  authentication: { required: true, roles: ['user', 'admin'] },
})

;(live ? describe : describe.skip)('project services (live Postgres)', () => {
  const db = new ProjectDataDb()
  const provisioning = new ProvisioningService(db)
  const data = new DataService(db)
  const auth = new AppAuthService(db)
  const tenantA = `tenant-${randomUUID()}`
  const tenantB = `tenant-${randomUUID()}`
  const appA = `app-${randomUUID()}`
  const appB = `app-${randomUUID()}`
  let A: ProjectRecord
  let B: ProjectRecord

  beforeAll(async () => {
    A = await provisioning.ensureProvisioned({ tenantId: tenantA, appId: appA, capabilities: caps, origins: ['https://a.example.com'] })
    B = await provisioning.ensureProvisioned({ tenantId: tenantB, appId: appB, capabilities: caps, origins: ['https://b.example.com'] })
  }, 120_000)

  afterAll(async () => {
    await provisioning.purgeNow(appA).catch(() => undefined)
    await provisioning.purgeNow(appB).catch(() => undefined)
    await db.onModuleDestroy()
  }, 60_000)

  it('runs tenant queries as the NOBYPASSRLS runtime role', async () => {
    const who = await db.withApp(appA, (tx) => tx.$queryRawUnsafe<Array<{ u: string; b: boolean }>>(`SELECT current_user AS u, (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS b`))
    expect(who[0]).toEqual({ u: 'seltra_app_runtime', b: false })
  })

  it('provisioning is idempotent and keeps the same publishable key', async () => {
    const again = await provisioning.ensureProvisioned({ tenantId: tenantA, appId: appA, capabilities: caps })
    expect(again.publishableKey).toBe(A.publishableKey)
    expect(again.status).toBe('READY')
    expect(await provisioning.resolveKey(A.publishableKey)).toMatchObject({ appId: appA })
    expect(await provisioning.resolveKey('pk_' + 'x'.repeat(30))).toBeNull()
  })

  it('refuses to re-register an app under a different tenant', async () => {
    await expect(provisioning.ensureProvisioned({ tenantId: tenantB, appId: appA, capabilities: caps })).rejects.toMatchObject({ code: 'PROJECT_OWNERSHIP_MISMATCH' })
  })

  it('does not provision anything for a manifest that needs no services', async () => {
    await expect(provisioning.ensureProvisioned({ tenantId: 't', appId: 'a', capabilities: normalizeCapabilities({ applicationType: 'static' }) })).rejects.toMatchObject({ code: 'SERVICES_NOT_REQUIRED' })
  })

  describe('data isolation (two projects)', () => {
    let recordA: string
    it('anonymous visitors can create but never read a public_create collection', async () => {
      const rec = await data.create(A, 'leads', { kind: 'anonymous' }, { email: 'a@x.com', note: 'hi' })
      recordA = rec.id
      await expect(data.list(A, 'leads', { kind: 'anonymous' })).rejects.toMatchObject({ status: 401 })
      expect((await data.list(A, 'leads', { kind: 'merchant' })).data).toHaveLength(1)
    })

    it('project B cannot read, modify or delete project A records, even knowing the id', async () => {
      const merchant = { kind: 'merchant' } as const
      await expect(data.get(B, 'leads', merchant, recordA)).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' })
      await expect(data.update(B, 'leads', merchant, recordA, { email: 'evil@x.com' })).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' })
      await expect(data.remove(B, 'leads', merchant, recordA)).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' })
      expect((await data.list(B, 'leads', merchant)).data).toHaveLength(0)
      expect((await data.get(A, 'leads', merchant, recordA)).data).toMatchObject({ email: 'a@x.com' })
    })

    it('RLS alone blocks cross-project access even if a query forgets its app_id filter', async () => {
      const visible = await db.withApp(appB, (tx) => tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM "seltra_apps"."records"`))
      expect(Number(visible[0].n)).toBe(0)
      await expect(db.withApp(appB, (tx) => tx.$executeRawUnsafe(`INSERT INTO "seltra_apps"."records" (app_id, collection, data) VALUES ($1, 'leads', '{}'::jsonb)`, appA))).rejects.toThrow()
      await expect(db.withApp(appB, (tx) => tx.$executeRawUnsafe(`DELETE FROM "seltra_apps"."records"`))).resolves.toBe(0)
      await expect(db.withApp(appB, (tx) => tx.$queryRawUnsafe(`SELECT * FROM "seltra_apps"."projects"`))).rejects.toThrow() // registry is invisible to tenant queries
    })

    it('rejects undeclared collections, undeclared fields, wrong types and prototype pollution', async () => {
      const anon = { kind: 'anonymous' } as const
      await expect(data.create(A, 'ghosts', anon, {})).rejects.toMatchObject({ code: 'COLLECTION_NOT_FOUND' })
      await expect(data.create(A, 'leads', anon, { email: 'x@y.z', evil: { nested: 1 } })).rejects.toMatchObject({ code: 'UNKNOWN_FIELD' })
      await expect(data.create(A, 'leads', anon, { email: 42 })).rejects.toMatchObject({ code: 'INVALID_FIELD' })
      await expect(data.create(A, 'leads', anon, JSON.parse('{"__proto__": {"x": 1}}'))).rejects.toMatchObject({ code: 'INVALID_DATA' })
      await expect(data.create(A, 'leads; DROP TABLE x', anon, {})).rejects.toMatchObject({ code: 'INVALID_COLLECTION' })
    })

    it('detects concurrent edits with optimistic versions', async () => {
      const m = { kind: 'merchant' } as const
      const updated = await data.update(A, 'leads', m, recordA, { email: 'b@x.com' }, 1)
      expect(updated.version).toBe(2)
      await expect(data.update(A, 'leads', m, recordA, { email: 'c@x.com' }, 1)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    })
  })

  describe('application authentication', () => {
    const ctx = { ip: '203.0.113.7', userAgent: 'jest' }
    let tokenA = ''
    let userA = ''

    it('registers, never stores the password or token in clear, and never grants admin on sign-up', async () => {
      const { user, session } = await auth.register(A, { email: 'Ada@Example.com', password: 'correct horse battery', name: 'Ada' }, ctx)
      tokenA = session.token; userA = user.id
      expect(user).toMatchObject({ email: 'ada@example.com', role: 'user' })
      const rows = await db.withApp(appA, (tx) => tx.$queryRawUnsafe<Array<{ password_hash: string }>>(`SELECT password_hash FROM "seltra_apps"."app_users" WHERE id = $1::uuid`, userA))
      expect(rows[0].password_hash.startsWith('scrypt$')).toBe(true)
      expect(rows[0].password_hash).not.toContain('correct horse')
      const sessions = await db.withApp(appA, (tx) => tx.$queryRawUnsafe<Array<{ token_hash: string }>>(`SELECT token_hash FROM "seltra_apps"."app_sessions"`))
      expect(sessions.every((s) => s.token_hash !== tokenA)).toBe(true)
    })

    it('rejects duplicate emails within a project but allows the same email in another project (separate identities)', async () => {
      await expect(auth.register(A, { email: 'ada@example.com', password: 'another password' }, ctx)).rejects.toMatchObject({ code: 'EMAIL_IN_USE' })
      const other = await auth.register(B, { email: 'ada@example.com', password: 'a totally different pw' }, ctx)
      expect(other.user.id).not.toBe(userA)
    })

    it('a session from project A is worthless in project B', async () => {
      expect(await auth.authenticate(A, tokenA)).toMatchObject({ user: { id: userA } })
      expect(await auth.authenticate(B, tokenA)).toBeNull()
    })

    it('owner-scoped collections only expose the signed-in user\'s own records', async () => {
      const u2 = await auth.register(A, { email: 'grace@example.com', password: 'grace hopper pw' }, ctx)
      const actor1 = { kind: 'user', userId: userA, role: 'user' } as const
      const actor2 = { kind: 'user', userId: u2.user.id, role: 'user' } as const
      const note = await data.create(A, 'notes', actor1, { text: 'private' })
      expect((await data.list(A, 'notes', actor2)).data).toHaveLength(0)
      await expect(data.get(A, 'notes', actor2, note.id)).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' })
      await expect(data.update(A, 'notes', actor2, note.id, { text: 'hacked' })).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' })
      await expect(data.remove(A, 'notes', actor2, note.id)).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' })
      await expect(data.list(A, 'notes', { kind: 'anonymous' })).rejects.toMatchObject({ status: 401 })
      expect((await data.list(A, 'notes', actor1)).data).toHaveLength(1)
      await expect(data.list(A, 'staff', actor1)).rejects.toMatchObject({ status: 403 }) // admin-only
    })

    it('logout revokes the session immediately', async () => {
      const login = await auth.login(A, { email: 'ada@example.com', password: 'correct horse battery' }, ctx)
      expect(await auth.authenticate(A, login.session.token)).not.toBeNull()
      await auth.logout(A, login.session.token)
      expect(await auth.authenticate(A, login.session.token)).toBeNull()
    })

    it('answers wrong password and unknown user identically, then locks out after repeated failures', async () => {
      const wrong = await auth.login(A, { email: 'ada@example.com', password: 'nope nope nope' }, { ip: '198.51.100.9' }).catch((e) => e)
      const unknown = await auth.login(A, { email: 'nobody@example.com', password: 'nope nope nope' }, { ip: '198.51.100.10' }).catch((e) => e)
      expect([wrong.status, wrong.code]).toEqual([unknown.status, unknown.code])
      for (let i = 0; i < 4; i++) await auth.login(A, { email: 'ada@example.com', password: 'bad bad bad bad' }, { ip: `198.51.100.${20 + i}` }).catch(() => undefined)
      // Even the CORRECT password is refused while locked out, and from a fresh IP.
      await expect(auth.login(A, { email: 'ada@example.com', password: 'correct horse battery' }, { ip: '198.51.100.99' })).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' })
    })

    it('records an audit trail that contains no raw email, IP, password or token', async () => {
      const events = await db.withApp(appA, (tx) => tx.$queryRawUnsafe<Array<Record<string, unknown>>>(`SELECT * FROM "seltra_apps"."auth_events"`))
      expect(events.length).toBeGreaterThan(3)
      const blob = JSON.stringify(events, (_k, v) => typeof v === 'bigint' ? v.toString() : v)
      expect(blob).not.toMatch(/ada@example\.com|203\.0\.113\.7|correct horse|198\.51\.100/)
    })

    it('merchant can promote a user only to a declared role', async () => {
      await auth.setRole(A, userA, 'admin')
      // (The lockout test above locked this email; clear it so we can sign in again.)
      await db.withApp(appA, (tx) => tx.$executeRawUnsafe(`DELETE FROM "seltra_apps"."auth_events" WHERE app_id = $1 AND event = 'login' AND ok = false`, appA))
      const login = await auth.login(A, { email: 'ada@example.com', password: 'correct horse battery' }, { ip: '192.0.2.1' })
      expect(login.user.role).toBe('admin')
      const adminActor = { kind: 'user', userId: userA, role: 'admin' } as const
      await expect(data.list(A, 'staff', adminActor)).resolves.toMatchObject({ data: [] }) // admin-only collection now readable
      await expect(auth.setRole(A, userA, 'superuser')).rejects.toMatchObject({ code: 'INVALID_ROLE' })
    })
  })

  it('backs up and restores a single project without touching the other', async () => {
    const m = { kind: 'merchant' } as const
    const before = (await data.list(A, 'leads', m)).data
    const otherBefore = (await data.list(B, 'leads', m)).data.length
    const backup = await provisioning.backupProject(appA)
    await db.withApp(appA, (tx) => tx.$executeRawUnsafe(`DELETE FROM "seltra_apps"."records" WHERE app_id = $1`, appA))
    expect((await data.list(A, 'leads', m)).data).toHaveLength(0)
    await provisioning.restoreProject(appA, backup)
    expect((await data.list(A, 'leads', m)).data.map((r) => r.id)).toEqual(before.map((r) => r.id))
    expect((await data.list(B, 'leads', m)).data.length).toBe(otherBefore)
    await expect(provisioning.restoreProject(appB, backup)).rejects.toMatchObject({ code: 'BACKUP_APP_MISMATCH' })
  })

  it('soft-deletes (API stops resolving) then purges all data', async () => {
    const tmp = `app-${randomUUID()}`
    const p = await provisioning.ensureProvisioned({ tenantId: 'tmp', appId: tmp, capabilities: caps })
    await data.create(p, 'leads', { kind: 'anonymous' }, { email: 'z@z.z' })
    await provisioning.scheduleDeletion(tmp)
    expect(await provisioning.resolveKey(p.publishableKey)).toBeNull()
    await provisioning.purgeNow(tmp)
    expect(await provisioning.get(tmp)).toBeNull()
  })

  it('migrations are versioned and re-runnable', async () => {
    const ping = await db.ping()
    expect(ping).toMatchObject({ ok: true, schemaVersion: 3 })
  })
})
