/**
 * Asks Core to remove a project's sandbox. A merchant deleting a store waits on this, so that call tries once and
 * briefly (`quick`): a sandbox that is asleep or slow is not worth a long wait, because the durable cleanup queue
 * keeps retrying every few seconds after the store record is gone. The background retry uses the full three tries.
 */
export async function destroyCoreWorkspace(workspaceKey: string, caller = 'store_delete', runId?: string, quick = false) {
  const baseUrl = (process.env.CORE_PUBLIC_URL ?? '').replace(/\/$/, '')
  const secret = process.env.CORE_SERVICE_SECRET ?? ''
  if (!baseUrl || secret.length < 32) throw Object.assign(new Error('Core workspace destroy is not configured.'), { code: 'CORE_DESTROY_NOT_CONFIGURED' })
  let status = 0
  const attempts = quick ? 1 : 3
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(`${baseUrl}/internal/workspaces/destroy`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-core-service-secret': secret, ...(runId && /^[a-f0-9-]{36}$/i.test(runId) ? { 'x-seltra-run-id': runId } : {}) },
        body: JSON.stringify({ workspaceKey, caller, ...(runId && /^[a-f0-9-]{36}$/i.test(runId) ? { traceId: runId } : {}) }), signal: AbortSignal.timeout(quick ? 8_000 : 12_000),
      })
      status = response.status
      if (response.ok) return
    } catch {}
    if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
  }
  throw Object.assign(new Error(`Core workspace destroy failed (${status || 'network'}).`), { code: `CORE_DESTROY_${status || 'NETWORK'}` })
}

export async function revokeCoreWorkspaceAccess(workspaceIds: string[]) {
  if (workspaceIds.length === 0) return
  const baseUrl = (process.env.CORE_PUBLIC_URL ?? '').replace(/\/$/, '')
  const secret = process.env.CORE_SERVICE_SECRET ?? ''
  if (!baseUrl || secret.length < 32) throw new Error('Core workspace access revocation is not configured.')
  for (let offset = 0; offset < workspaceIds.length; offset += 1000) {
    const batch = workspaceIds.slice(offset, offset + 1000)
    let status = 0
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(`${baseUrl}/internal/workspaces/revoke`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-core-service-secret': secret },
          body: JSON.stringify({ workspaceIds: batch }),
          signal: AbortSignal.timeout(12_000),
        })
        status = response.status
        if (response.ok) break
      } catch {}
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
    }
    if (status < 200 || status >= 300) {
      throw Object.assign(new Error(`Core workspace access revocation failed (${status || 'network'}).`), { code: `CORE_REVOKE_${status || 'NETWORK'}` })
    }
  }
}
