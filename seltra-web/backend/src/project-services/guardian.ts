// Pure risk evaluation for the DB / Auth / Security guardian. No I/O: the service gathers a snapshot, this decides.

export type Severity = 'low' | 'medium' | 'high' | 'critical'

export interface ProjectSnapshot {
  appId: string
  status: string
  statusAgeMinutes: number
  failedLogins15m: number
  records: number
  users: number
  maxRecords: number
  maxUsers: number
  requestLimit: number
}

export interface GuardianSnapshot {
  db: { ok: boolean; latencyMs: number; consecutiveFailures: number }
  dbBytes?: number
  dbLimitBytes: number
  production: boolean
  hasDedicatedDatabase: boolean
  weakSecrets: boolean
  projects: ProjectSnapshot[]
}

export type RemediationKind = 'retry_provisioning' | 'throttle_project' | 'none'

export interface Finding {
  code: string
  severity: Severity
  appId?: string
  message: string
  /** What the supervisor may do safely and automatically. Anything destructive is never auto-applied. */
  remediation: RemediationKind
}

export const THRESHOLDS = {
  slowDbMs: 1500,
  stuckProvisioningMinutes: 15,
  failedLoginsHigh: 150,
  failedLoginsMedium: 40,
  quotaWarn: 0.9,
  storageHigh: 0.8,
  storageCritical: 0.95,
}

export function evaluate(snapshot: GuardianSnapshot): Finding[] {
  const out: Finding[] = []
  if (!snapshot.db.ok) {
    out.push({ code: 'DB_UNAVAILABLE', severity: snapshot.db.consecutiveFailures >= 2 ? 'critical' : 'high', message: `Project data database failed its health check (${snapshot.db.consecutiveFailures} consecutive).`, remediation: 'none' })
  } else if (snapshot.db.latencyMs > THRESHOLDS.slowDbMs) {
    out.push({ code: 'DB_SLOW', severity: 'medium', message: `Project data database latency is ${snapshot.db.latencyMs}ms.`, remediation: 'none' })
  }
  if (snapshot.dbBytes !== undefined && snapshot.dbLimitBytes > 0) {
    const used = snapshot.dbBytes / snapshot.dbLimitBytes
    if (used >= THRESHOLDS.storageCritical) out.push({ code: 'DB_STORAGE_CRITICAL', severity: 'critical', message: `Project data storage is ${(used * 100).toFixed(0)}% of its limit. Writes will start failing: upgrade the Neon plan or move heavy projects out.`, remediation: 'none' })
    else if (used >= THRESHOLDS.storageHigh) out.push({ code: 'DB_STORAGE_HIGH', severity: 'high', message: `Project data storage is ${(used * 100).toFixed(0)}% of its limit.`, remediation: 'none' })
  }
  if (snapshot.production && !snapshot.hasDedicatedDatabase) {
    out.push({ code: 'DATA_DB_NOT_DEDICATED', severity: 'critical', message: 'Production has no PROJECT_DATA_DATABASE_URL: generated-app data cannot be provisioned.', remediation: 'none' })
  }
  if (snapshot.weakSecrets) out.push({ code: 'WEAK_SECRETS', severity: 'high', message: 'A required service secret is missing or too weak in this environment.', remediation: 'none' })

  for (const p of snapshot.projects) {
    if ((p.status === 'PROVISIONING' || p.status === 'FAILED') && p.statusAgeMinutes >= THRESHOLDS.stuckProvisioningMinutes) {
      out.push({ code: p.status === 'FAILED' ? 'PROVISIONING_FAILED' : 'PROVISIONING_STUCK', severity: 'high', appId: p.appId, message: `Project has been ${p.status} for ${Math.round(p.statusAgeMinutes)} minutes.`, remediation: 'retry_provisioning' })
    }
    if (p.failedLogins15m >= THRESHOLDS.failedLoginsHigh) {
      out.push({ code: 'CREDENTIAL_STUFFING_SUSPECTED', severity: 'high', appId: p.appId, message: `${p.failedLogins15m} failed sign-ins in 15 minutes.`, remediation: 'throttle_project' })
    } else if (p.failedLogins15m >= THRESHOLDS.failedLoginsMedium) {
      out.push({ code: 'ELEVATED_FAILED_LOGINS', severity: 'medium', appId: p.appId, message: `${p.failedLogins15m} failed sign-ins in 15 minutes.`, remediation: 'none' })
    }
    if (p.maxRecords > 0 && p.records / p.maxRecords >= THRESHOLDS.quotaWarn) out.push({ code: 'RECORD_QUOTA_NEAR', severity: 'medium', appId: p.appId, message: `Project used ${p.records}/${p.maxRecords} records.`, remediation: 'none' })
    if (p.maxUsers > 0 && p.users / p.maxUsers >= THRESHOLDS.quotaWarn) out.push({ code: 'USER_QUOTA_NEAR', severity: 'medium', appId: p.appId, message: `Project has ${p.users}/${p.maxUsers} users.`, remediation: 'none' })
  }
  return out.sort((a, b) => rank(b.severity) - rank(a.severity))
}

export const rank = (s: Severity) => ({ low: 0, medium: 1, high: 2, critical: 3 })[s]

/**
 * Escalation policy: the supervisor always gets the first chance to act. The Seltra team is emailed when something is
 * critical, or high and the supervisor could not mitigate it.
 */
export function shouldEscalate(finding: Finding, mitigated: boolean): boolean {
  if (finding.severity === 'critical') return true
  if (finding.severity === 'high') return !mitigated
  return false
}
