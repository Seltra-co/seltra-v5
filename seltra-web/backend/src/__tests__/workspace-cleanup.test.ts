import { destroyCoreWorkspace, revokeCoreWorkspaceAccess } from '../store/workspace-cleanup'

describe('destroyCoreWorkspace', () => {
  const originalUrl = process.env.CORE_PUBLIC_URL
  const originalSecret = process.env.CORE_SERVICE_SECRET
  const originalFetch = global.fetch

  afterEach(() => {
    process.env.CORE_PUBLIC_URL = originalUrl
    process.env.CORE_SERVICE_SECRET = originalSecret
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('retries transient gateway errors and succeeds idempotently through Core', async () => {
    process.env.CORE_PUBLIC_URL = 'https://core.example.test'
    process.env.CORE_SERVICE_SECRET = 'test-only-core-service-secret-0123456789'
    global.fetch = jest.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch

    await destroyCoreWorkspace('0123456789abcdef')

    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(global.fetch).toHaveBeenLastCalledWith(
      'https://core.example.test/internal/workspaces/destroy',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ workspaceKey: '0123456789abcdef', caller: 'store_delete' }) }),
    )
  })

  it('revokes Core access for the supplied workspaces without destroying them', async () => {
    process.env.CORE_PUBLIC_URL = 'https://core.example.test'
    process.env.CORE_SERVICE_SECRET = 'test-only-core-service-secret-0123456789'
    global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, revoked: 1 }), { status: 200 })) as typeof fetch

    await revokeCoreWorkspaceAccess(['f4f87309-cadc-41d9-b123-123456789abc'])

    expect(global.fetch).toHaveBeenCalledWith(
      'https://core.example.test/internal/workspaces/revoke',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-core-service-secret': process.env.CORE_SERVICE_SECRET }),
        body: JSON.stringify({ workspaceIds: ['f4f87309-cadc-41d9-b123-123456789abc'] }),
      }),
    )
  })
})
