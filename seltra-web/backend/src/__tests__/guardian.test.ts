import { GuardianSnapshot, ProjectSnapshot, evaluate, shouldEscalate } from '../project-services/guardian'

const project = (over: Partial<ProjectSnapshot> = {}): ProjectSnapshot => ({
  appId: 'app-1', status: 'READY', statusAgeMinutes: 1, failedLogins15m: 0, records: 10, users: 2,
  maxRecords: 20_000, maxUsers: 5_000, requestLimit: 600, ...over,
})
const snapshot = (over: Partial<GuardianSnapshot> = {}): GuardianSnapshot => ({
  db: { ok: true, latencyMs: 120, consecutiveFailures: 0 }, dbBytes: 100 * 1024 * 1024, dbLimitBytes: 1024 * 1024 * 1024,
  production: true, hasDedicatedDatabase: true, weakSecrets: false, projects: [project()], ...over,
})

describe('guardian evaluate()', () => {
  it('is silent when everything is healthy', () => { expect(evaluate(snapshot())).toEqual([]) })

  it('escalates a database outage from high to critical on the second consecutive failure', () => {
    expect(evaluate(snapshot({ db: { ok: false, latencyMs: 5000, consecutiveFailures: 1 }, projects: [] }))[0]).toMatchObject({ code: 'DB_UNAVAILABLE', severity: 'high' })
    expect(evaluate(snapshot({ db: { ok: false, latencyMs: 5000, consecutiveFailures: 2 }, projects: [] }))[0]).toMatchObject({ code: 'DB_UNAVAILABLE', severity: 'critical' })
  })

  it('flags storage nearing the Neon free-plan limit', () => {
    const gb = 1024 * 1024 * 1024
    expect(evaluate(snapshot({ dbBytes: 0.85 * gb })).map((f) => [f.code, f.severity])).toEqual([['DB_STORAGE_HIGH', 'high']])
    expect(evaluate(snapshot({ dbBytes: 0.97 * gb })).map((f) => [f.code, f.severity])).toEqual([['DB_STORAGE_CRITICAL', 'critical']])
  })

  it('flags production running without a dedicated project-data database', () => {
    expect(evaluate(snapshot({ hasDedicatedDatabase: false }))[0]).toMatchObject({ code: 'DATA_DB_NOT_DEDICATED', severity: 'critical' })
    expect(evaluate(snapshot({ hasDedicatedDatabase: false, production: false }))).toEqual([])
  })

  it('detects credential stuffing and asks the supervisor to throttle', () => {
    const f = evaluate(snapshot({ projects: [project({ failedLogins15m: 400 })] }))
    expect(f).toEqual([expect.objectContaining({ code: 'CREDENTIAL_STUFFING_SUSPECTED', severity: 'high', appId: 'app-1', remediation: 'throttle_project' })])
    expect(evaluate(snapshot({ projects: [project({ failedLogins15m: 60 })] }))[0]).toMatchObject({ code: 'ELEVATED_FAILED_LOGINS', severity: 'medium', remediation: 'none' })
  })

  it('detects stuck or failed provisioning and asks the supervisor to retry', () => {
    expect(evaluate(snapshot({ projects: [project({ status: 'PROVISIONING', statusAgeMinutes: 3 })] }))).toEqual([])
    expect(evaluate(snapshot({ projects: [project({ status: 'PROVISIONING', statusAgeMinutes: 30 })] }))[0]).toMatchObject({ code: 'PROVISIONING_STUCK', remediation: 'retry_provisioning' })
    expect(evaluate(snapshot({ projects: [project({ status: 'FAILED', statusAgeMinutes: 20 })] }))[0]).toMatchObject({ code: 'PROVISIONING_FAILED' })
  })

  it('warns before quotas are hit', () => {
    expect(evaluate(snapshot({ projects: [project({ records: 19_000 })] }))[0]).toMatchObject({ code: 'RECORD_QUOTA_NEAR', severity: 'medium' })
  })

  it('orders findings most severe first', () => {
    const f = evaluate(snapshot({ dbBytes: 0.99 * 1024 ** 3, projects: [project({ records: 19_500 }), project({ appId: 'app-2', failedLogins15m: 500 })] }))
    expect(f.map((x) => x.severity)).toEqual(['critical', 'high', 'medium'])
  })
})

describe('escalation policy (supervisor first)', () => {
  const finding = (severity: 'low' | 'medium' | 'high' | 'critical') => ({ code: 'X', severity, message: '', remediation: 'none' as const })
  it('always emails critical findings, even if mitigated', () => { expect(shouldEscalate(finding('critical'), true)).toBe(true) })
  it('emails high findings only when the supervisor could not mitigate them', () => {
    expect(shouldEscalate(finding('high'), true)).toBe(false)
    expect(shouldEscalate(finding('high'), false)).toBe(true)
  })
  it('never emails for medium/low', () => {
    expect(shouldEscalate(finding('medium'), false)).toBe(false)
    expect(shouldEscalate(finding('low'), false)).toBe(false)
  })
})
