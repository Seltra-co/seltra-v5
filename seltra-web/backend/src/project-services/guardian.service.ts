// Seltra DB / Auth / Security guardian. Single responsibility: watch generated-app data and auth for uptime, failure,
// abuse and risk; ask the supervisor to remediate first; escalate to the Seltra team by email only when needed.
import { Injectable, Logger } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { prisma } from '../db'
import { ResendService } from '../resend/resend.service'
import { AppAuthService } from './app-auth.service'
import { Finding, GuardianSnapshot, ProjectSnapshot, evaluate, shouldEscalate } from './guardian'
import { ProjectDataDb, PROJECT_SCHEMA } from './project-data.db'
import { DEFAULT_LIMITS, ProvisioningService } from './provisioning.service'
import { ProjectServicesService } from './project-services.service'

const t = (name: string) => `"${PROJECT_SCHEMA}"."${name}"`
const ESCALATION_COOLDOWN_MS = 6 * 60 * 60 * 1000
const MAX_PROJECTS_PER_RUN = 300

@Injectable()
export class GuardianService {
  private readonly logger = new Logger('SeltraGuardian')
  private readonly lastEscalation = new Map<string, number>()
  private consecutiveDbFailures = 0
  private running = false

  constructor(
    private readonly db: ProjectDataDb,
    private readonly provisioning: ProvisioningService,
    private readonly services: ProjectServicesService,
    private readonly auth: AppAuthService,
    private readonly resend: ResendService,
  ) {}

  @Cron('*/10 * * * *')
  async scheduledScan() {
    if (process.env.PROJECT_GUARDIAN_ENABLED === 'false' || this.running) return
    this.running = true
    try { await this.scan() } catch (error) {
      this.logger.error(JSON.stringify({ event: 'guardian_scan_failed', errorName: error instanceof Error ? error.name : 'unknown' }))
    } finally { this.running = false }
  }

  @Cron('17 3 * * *')
  async dailyMaintenance() {
    if (process.env.PROJECT_GUARDIAN_ENABLED === 'false' || !this.db.configured) return
    try {
      const purged = await this.provisioning.purgeExpired()
      const apps = await this.db.service((tx) => tx.$queryRawUnsafe<Array<{ app_id: string }>>(`SELECT app_id FROM ${t('projects')} WHERE status = 'READY' LIMIT 1000`))
      await this.auth.purgeExpiredSessions(apps.map((a) => a.app_id))
      this.logger.log(JSON.stringify({ event: 'guardian_daily_maintenance', purgedProjects: purged, sessionSweeps: apps.length }))
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'guardian_maintenance_failed', errorName: error instanceof Error ? error.name : 'unknown' }))
    }
  }

  async scan(): Promise<Finding[]> {
    const snapshot = await this.snapshot()
    const findings = evaluate(snapshot)
    for (const finding of findings) {
      const mitigated = await this.askSupervisor(finding)
      await this.record(finding, mitigated)
      if (shouldEscalate(finding, mitigated)) await this.escalate(finding, mitigated)
    }
    return findings
  }

  private async snapshot(): Promise<GuardianSnapshot> {
    const production = process.env.NODE_ENV === 'production'
    const base = {
      production,
      hasDedicatedDatabase: Boolean(process.env.PROJECT_DATA_DATABASE_URL?.trim()),
      weakSecrets: production && (!process.env.CORE_SERVICE_SECRET || process.env.CORE_SERVICE_SECRET.length < 24 || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32),
      dbLimitBytes: Number(process.env.PROJECT_DATA_STORAGE_LIMIT_BYTES) || 1024 * 1024 * 1024,
    }
    if (!this.db.configured) return { ...base, db: { ok: !production, latencyMs: 0, consecutiveFailures: production ? 1 : 0 }, projects: [] }
    const ping = await this.db.ping()
    this.consecutiveDbFailures = ping.ok ? 0 : this.consecutiveDbFailures + 1
    if (!ping.ok) return { ...base, db: { ok: false, latencyMs: ping.latencyMs, consecutiveFailures: this.consecutiveDbFailures }, projects: [] }

    const [size, rows] = await this.db.service(async (tx) => Promise.all([
      tx.$queryRawUnsafe<Array<{ b: bigint }>>(`SELECT pg_database_size(current_database())::bigint AS b`),
      tx.$queryRawUnsafe<Array<{ app_id: string; status: string; age: number; limits: Record<string, number> }>>(
        `SELECT app_id, status, EXTRACT(EPOCH FROM (now() - updated_at)) / 60 AS age, limits FROM ${t('projects')} WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ${MAX_PROJECTS_PER_RUN}`),
    ]))
    const projects: ProjectSnapshot[] = []
    for (const row of rows) {
      let failed = 0, records = 0, users = 0
      if (row.status === 'READY') {
        // Per-app tenant transaction: works even where the owner role does not bypass RLS.
        const counts = await this.db.withApp(row.app_id, async (tx) => ({
          failed: await tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM ${t('auth_events')} WHERE app_id = $1 AND event = 'login' AND ok = false AND at > now() - interval '15 minutes'`, row.app_id),
          records: await tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM ${t('records')} WHERE app_id = $1`, row.app_id),
          users: await tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM ${t('app_users')} WHERE app_id = $1`, row.app_id),
        })).catch(() => null)
        if (counts) { failed = Number(counts.failed[0]?.n ?? 0); records = Number(counts.records[0]?.n ?? 0); users = Number(counts.users[0]?.n ?? 0) }
      }
      projects.push({
        appId: row.app_id, status: row.status, statusAgeMinutes: Number(row.age), failedLogins15m: failed, records, users,
        maxRecords: row.limits?.maxRecords ?? DEFAULT_LIMITS.maxRecords, maxUsers: row.limits?.maxUsers ?? DEFAULT_LIMITS.maxUsers,
        requestLimit: row.limits?.maxRequestsPerMinute ?? DEFAULT_LIMITS.maxRequestsPerMinute,
      })
    }
    return { ...base, db: { ok: true, latencyMs: ping.latencyMs, consecutiveFailures: 0 }, dbBytes: Number(size[0]?.b ?? 0), projects }
  }

  /** The supervisor acts first. Only safe, reversible remediations are ever applied automatically. */
  private async askSupervisor(finding: Finding): Promise<boolean> {
    if (!finding.appId || finding.remediation === 'none') return false
    try {
      if (finding.remediation === 'retry_provisioning') {
        const result = await this.services.provision(finding.appId, { planApproved: true })
        return result.ready
      }
      if (finding.remediation === 'throttle_project') {
        await this.provisioning.setLimits(finding.appId, { maxRequestsPerMinute: 120 })
        return true
      }
    } catch (error) {
      this.logger.warn(JSON.stringify({ event: 'guardian_remediation_failed', code: finding.code, appId: finding.appId, errorName: error instanceof Error ? error.name : 'unknown' }))
    }
    return false
  }

  private async record(finding: Finding, mitigated: boolean) {
    this.logger.warn(JSON.stringify({ event: 'guardian_finding', code: finding.code, severity: finding.severity, appId: finding.appId, mitigated }))
    if (finding.severity === 'low') return
    await prisma.agentEvent.create({ data: { agent: 'seltra-guardian', type: 'guardian.finding', action: finding.remediation === 'none' ? null : finding.remediation, status: mitigated ? 'mitigated' : 'open', payload: { code: finding.code, severity: finding.severity, appId: finding.appId ?? null, message: finding.message } } }).catch(() => undefined)
  }

  private async escalate(finding: Finding, mitigated: boolean) {
    const key = `${finding.code}:${finding.appId ?? 'platform'}`
    const last = this.lastEscalation.get(key) ?? 0
    if (Date.now() - last < ESCALATION_COOLDOWN_MS) return
    this.lastEscalation.set(key, Date.now())
    if (this.lastEscalation.size > 500) this.lastEscalation.clear()
    try {
      await this.resend.sendSecurityEscalation({ severity: finding.severity, code: finding.code, appId: finding.appId, message: finding.message, supervisorMitigated: mitigated })
    } catch (error) {
      this.lastEscalation.delete(key) // retry on the next scan
      this.logger.error(JSON.stringify({ event: 'guardian_escalation_email_failed', code: finding.code, errorName: error instanceof Error ? error.name : 'unknown' }))
    }
  }
}
