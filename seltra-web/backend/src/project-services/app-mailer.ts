// Transactional email for generated apps (verification, reset, magic link). Sent through Seltra's Resend account,
// capped per project per day, and counted in usage_daily so spend can be attributed to each merchant.
import { Injectable, Logger } from '@nestjs/common'
import { prisma } from '../db'
import { ResendService } from '../resend/resend.service'
import { ProjectDataDb, PROJECT_SCHEMA } from './project-data.db'
import { ProjectRecord } from './provisioning.service'
import { ServiceError } from './service-error'

const t = (name: string) => `"${PROJECT_SCHEMA}"."${name}"`
export const DEFAULT_MAX_EMAILS_PER_DAY = Number(process.env.PROJECT_MAX_EMAILS_PER_DAY) || 200

export type AppEmailKind = 'verify' | 'reset' | 'magic'
export interface AppEmail { to: string; kind: AppEmailKind; url: string }

const COPY: Record<AppEmailKind, { subject: (app: string) => string; heading: string; intro: string; cta: string }> = {
  verify: { subject: (a) => `Confirm your email for ${a}`, heading: 'Confirm your email', intro: 'Confirm this email address to finish setting up your account. The link works once and expires in 24 hours.', cta: 'Confirm email' },
  reset: { subject: (a) => `Reset your ${a} password`, heading: 'Reset your password', intro: 'We received a request to reset your password. The link works once and expires in 1 hour. If you did not ask for this, you can ignore this email.', cta: 'Choose a new password' },
  magic: { subject: (a) => `Your sign-in link for ${a}`, heading: 'Sign in', intro: 'Use this link to sign in. It works once and expires in 15 minutes. If you did not ask for it, you can ignore this email.', cta: 'Sign in' },
}

@Injectable()
export class AppMailer {
  private readonly logger = new Logger('AppMailer')
  private readonly names = new Map<string, { name: string; at: number }>()

  constructor(private readonly db: ProjectDataDb, private readonly resend: ResendService) {}

  async send(project: ProjectRecord, mail: AppEmail): Promise<void> {
    const cap = project.limits.maxEmailsPerDay ?? DEFAULT_MAX_EMAILS_PER_DAY
    const allowed = await this.db.withApp(project.appId, async (tx) => {
      // Reserve the slot atomically: increments only while under the cap.
      const n = await tx.$executeRawUnsafe(
        `INSERT INTO ${t('usage_daily')} (app_id, day, emails) VALUES ($1, current_date, 1)
         ON CONFLICT (app_id, day) DO UPDATE SET emails = ${t('usage_daily')}.emails + 1 WHERE ${t('usage_daily')}.emails < $2`, project.appId, cap)
      return n > 0
    })
    if (!allowed) throw new ServiceError(429, 'EMAIL_QUOTA_EXCEEDED', 'This app reached its daily email limit. Try again tomorrow.')
    const appName = await this.appName(project.appId)
    const copy = COPY[mail.kind]
    try {
      await this.resend.sendAppAuthEmail({ to: mail.to, subject: copy.subject(appName), heading: copy.heading, intro: copy.intro, ctaLabel: copy.cta, ctaUrl: mail.url, appName })
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'app_email_failed', appId: project.appId, kind: mail.kind, errorName: error instanceof Error ? error.name : 'unknown' }))
      throw new ServiceError(502, 'EMAIL_UNAVAILABLE', 'We could not send the email right now. Try again shortly.')
    }
  }

  private async appName(appId: string): Promise<string> {
    const hit = this.names.get(appId)
    if (hit && Date.now() - hit.at < 300_000) return hit.name
    const app = await prisma.tenantApp.findUnique({ where: { id: appId }, select: { name: true } }).catch(() => null)
    const name = (app?.name ?? 'your account').slice(0, 80)
    if (this.names.size > 500) this.names.clear()
    this.names.set(appId, { name, at: Date.now() })
    return name
  }
}
