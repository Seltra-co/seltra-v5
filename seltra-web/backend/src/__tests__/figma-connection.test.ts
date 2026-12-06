jest.mock('../auth/resolve-user', () => ({ resolveUserIdFromAuthorization: jest.fn(async (auth?: string) => (auth ? 'user-1' : null)) }))
jest.mock('../db', () => ({ prisma: {} }))

import { FIGMA_SCOPES, FigmaService } from '../integrations/figma.service'
import { openSecret, sealSecret } from '../billing/secret-box'

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
const DAY = 24 * 60 * 60_000

function fakeDb() {
  const rows = new Map<string, any>()
  return {
    rows,
    figmaConnection: {
      findUnique: jest.fn(async ({ where }: any) => rows.get(where.userId) ?? null),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const row = rows.has(where.userId) ? { ...rows.get(where.userId), ...update } : { ...create }
        rows.set(where.userId, row)
        return row
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = { ...rows.get(where.userId), ...data }
        rows.set(where.userId, row)
        return row
      }),
      deleteMany: jest.fn(async ({ where }: any) => ({ count: rows.delete(where.userId) ? 1 : 0 })),
    },
  }
}

function service(fetchImpl: jest.Mock = jest.fn(), now = Date.UTC(2026, 11, 6)) {
  const instance = new FigmaService({} as any)
  const db = fakeDb()
  instance.db = db as any
  instance.fetchImpl = fetchImpl as any
  instance.now = () => now
  return { instance, db }
}

describe('FigmaService', () => {
  const saved = { ...process.env }
  beforeEach(() => {
    process.env.FIGMA_CLIENT_ID = 'client-id'
    process.env.FIGMA_CLIENT_SECRET = 'client-secret'
    process.env.PUBLIC_API_URL = 'https://api.example.test'
    process.env.JWT_SECRET = 'test-secret'
    delete process.env.FIGMA_REDIRECT_URI
  })
  afterAll(() => { process.env = saved })

  it('reports Figma as unavailable until the OAuth app is configured', async () => {
    delete process.env.FIGMA_CLIENT_ID
    const { instance } = service()
    await expect(instance.status('Bearer t')).resolves.toEqual({ available: false, connected: false, handle: null })
    await expect(instance.connectUrl('Bearer t')).rejects.toThrow('not available')
  })

  it('builds a PKCE sign-in link whose state is sealed and names the user', async () => {
    const { instance } = service()
    const { url } = await instance.connectUrl('Bearer t')
    const link = new URL(url)
    expect(link.origin + link.pathname).toBe('https://www.figma.com/oauth')
    expect(link.searchParams.get('scope')).toBe(FIGMA_SCOPES)
    expect(link.searchParams.get('redirect_uri')).toBe('https://api.example.test/api/v5/integrations/figma/callback')
    expect(link.searchParams.get('code_challenge_method')).toBe('S256')
    const state = JSON.parse(openSecret(link.searchParams.get('state')!))
    expect(state.u).toBe('user-1')
    expect(state.v).toHaveLength(43)
  })

  it('exchanges the code, stores sealed tokens and reports success to the opener', async () => {
    const fetchImpl = jest.fn(async (url: string, _init?: any) =>
      url.endsWith('/oauth/token')
        ? json({ access_token: 'figu_access', refresh_token: 'figur_refresh', expires_in: 7_776_000, user_id_string: '42' })
        : json({ handle: 'Ama' }),
    )
    const { instance, db } = service(fetchImpl)
    const { url } = await instance.connectUrl('Bearer t')
    const state = new URL(url).searchParams.get('state')!
    const page = await instance.callback({ code: 'abc', state }, 'n0nce')
    expect(page).toContain('ok:true')
    expect(page).toContain('nonce="n0nce"')
    const init = fetchImpl.mock.calls[0][1] as any
    expect(init.headers.authorization).toBe(`Basic ${Buffer.from('client-id:client-secret').toString('base64')}`)
    expect(String(init.body)).toContain('code_verifier=')
    const row = db.rows.get('user-1')
    expect(row.handle).toBe('Ama')
    expect(row.accessTokenSealed).not.toContain('figu_access')
    expect(openSecret(row.refreshTokenSealed)).toBe('figur_refresh')
    await expect(instance.status('Bearer t')).resolves.toEqual({ available: true, connected: true, handle: 'Ama' })
  })

  it('refuses a forged, expired or declined callback without calling Figma', async () => {
    const fetchImpl = jest.fn()
    const { instance } = service(fetchImpl)
    expect(await instance.callback({ code: 'abc', state: 'forged' })).toContain('ok:false')
    const expired = sealSecret(JSON.stringify({ u: 'user-1', v: 'v', e: Date.UTC(2026, 11, 5) }))
    expect(await instance.callback({ code: 'abc', state: expired })).toContain('ok:false')
    expect(await instance.callback({ error: 'access_denied', state: expired })).toContain('ok:false')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('gives Core the stored token, and renews it a day before it expires', async () => {
    const now = Date.UTC(2026, 11, 6)
    const fetchImpl = jest.fn(async (_url: string) => json({ access_token: "figu_new", expires_in: 7_776_000 }))
    const { instance, db } = service(fetchImpl, now)
    db.rows.set('user-1', { accessTokenSealed: sealSecret('figu_old'), refreshTokenSealed: sealSecret('figur'), accessTokenExpiresAt: new Date(now + 10 * DAY) })
    await expect(instance.accessTokenFor('user-1')).resolves.toEqual({ accessToken: 'figu_old' })
    expect(fetchImpl).not.toHaveBeenCalled()
    db.rows.get('user-1').accessTokenExpiresAt = new Date(now + DAY / 2)
    await expect(instance.accessTokenFor('user-1')).resolves.toEqual({ accessToken: 'figu_new' })
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.figma.com/v1/oauth/refresh')
    expect(openSecret(db.rows.get('user-1').accessTokenSealed)).toBe('figu_new')
  })

  it('asks the merchant to connect again when Figma refuses the refresh', async () => {
    const now = Date.UTC(2026, 11, 6)
    const { instance, db } = service(jest.fn(async () => json({}, 400)), now)
    db.rows.set('user-1', { accessTokenSealed: sealSecret('a'), refreshTokenSealed: sealSecret('r'), accessTokenExpiresAt: new Date(now) })
    await expect(instance.accessTokenFor('user-1')).rejects.toMatchObject({ response: { code: 'FIGMA_NOT_CONNECTED' } })
    expect(db.rows.has('user-1')).toBe(false)
    await expect(instance.accessTokenFor('nobody')).rejects.toMatchObject({ response: { code: 'FIGMA_NOT_CONNECTED' } })
  })
})
