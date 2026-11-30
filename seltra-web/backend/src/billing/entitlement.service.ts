import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { prisma } from '../db'
import { billingAudit } from './audit'

export type EntitlementSource = 'billing_exempt' | 'admin_grant' | 'subscription' | 'none'
export interface Entitlement {
  plan: 'free' | 'pro'
  source: EntitlementSource
  billingExempt: boolean
  expiresAt: Date | null
}

const GRACE_MS_RECURRING = 3 * 24 * 60 * 60 * 1000
const DEFAULT_EXEMPT_SEED = ['williamofosuparwar@gmail.com', 'jerryrichman70@gmail.com']

/**
 * Central entitlement resolver. Combines billing exemption, admin grant and subscription. Every plan gate reads
 * User.plan, which this service keeps in sync (syncPlan), so existing gates keep working unchanged.
 */
@Injectable()
export class EntitlementService implements OnModuleInit {
  private readonly logger = new Logger(EntitlementService.name)

  async onModuleInit() {
    try { await this.bootstrapExemptions() } catch (error) {
      this.logger.warn(`Billing exemption bootstrap skipped: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Seeds the founder exemption onto existing accounts, keyed by account ID from then on (an email change keeps
   * the policy). Idempotent: never re-creates a policy that ops removed.
   */
  async bootstrapExemptions() {
    const emails = (process.env.BILLING_EXEMPT_SEED_EMAILS ?? DEFAULT_EXEMPT_SEED.join(','))
      .split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
    for (const email of emails) {
      const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null }, select: { id: true } })
      if (!user) continue
      const seeded = await prisma.billingAuditLog.findFirst({ where: { targetId: user.id, action: 'billing_exemption_seeded' }, select: { id: true } })
      if (seeded) { await this.syncPlan(user.id); continue }
      await prisma.billingPolicy.upsert({
        where: { userId: user.id },
        create: { userId: user.id, billingExempt: true, exemptionReason: 'founder_admin' },
        update: { billingExempt: true, exemptionReason: 'founder_admin' },
      })
      await billingAudit({ targetId: user.id, action: 'billing_exemption_seeded', after: { billingExempt: true, exemptionReason: 'founder_admin' }, reason: 'bootstrap seed' })
      await this.syncPlan(user.id)
    }
  }

  async resolve(userId: string, now = new Date()): Promise<Entitlement> {
    const [policy, subscription] = await Promise.all([
      prisma.billingPolicy.findUnique({ where: { userId } }),
      prisma.subscription.findUnique({ where: { userId } }),
    ])
    if (policy?.billingExempt) return { plan: 'pro', source: 'billing_exempt', billingExempt: true, expiresAt: null }
    if (policy?.grantPlan === 'pro' && (!policy.grantExpiresAt || policy.grantExpiresAt > now)) {
      return { plan: 'pro', source: 'admin_grant', billingExempt: false, expiresAt: policy.grantExpiresAt }
    }
    if (subscription && this.subscriptionEntitles(subscription, now)) {
      return { plan: 'pro', source: 'subscription', billingExempt: false, expiresAt: subscription.currentPeriodEnd }
    }
    return { plan: 'free', source: 'none', billingExempt: false, expiresAt: null }
  }

  subscriptionEntitles(sub: { status: string; recurring: boolean; currentPeriodEnd: Date | null }, now = new Date()) {
    if (!['active', 'past_due', 'cancel_at_period_end'].includes(sub.status)) return false
    if (!sub.currentPeriodEnd) return false
    const grace = sub.recurring && sub.status !== 'cancel_at_period_end' ? GRACE_MS_RECURRING : 0
    return sub.currentPeriodEnd.getTime() + grace > now.getTime()
  }

  /** Writes the effective plan to User.plan (the value the rest of the app gates on). */
  async syncPlan(userId: string) {
    const entitlement = await this.resolve(userId)
    const target = entitlement.plan === 'pro' ? 'premium' : 'free'
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { plan: true } })
    if (!user || user.plan === target) return entitlement
    await prisma.user.update({ where: { id: userId }, data: { plan: target } })
    await billingAudit({ targetId: userId, action: 'plan_changed', before: { plan: user.plan }, after: { plan: target, source: entitlement.source } })
    return entitlement
  }

  /** Ends subscriptions whose paid period (plus grace) has passed and re-syncs plans (also expired admin grants). */
  @Cron('0 * * * *')
  async expireDue() {
    const now = new Date()
    const candidates = await prisma.subscription.findMany({
      where: { status: { in: ['active', 'past_due', 'cancel_at_period_end'] }, currentPeriodEnd: { lt: now } },
      take: 500,
    })
    for (const sub of candidates) {
      if (this.subscriptionEntitles(sub, now)) continue
      await prisma.subscription.update({ where: { id: sub.id }, data: { status: sub.status === 'cancel_at_period_end' ? 'canceled' : 'expired' } })
      await billingAudit({ targetId: sub.userId, action: 'subscription_ended', before: { status: sub.status }, after: { status: sub.status === 'cancel_at_period_end' ? 'canceled' : 'expired' } })
      await this.syncPlan(sub.userId)
    }
    const grants = await prisma.billingPolicy.findMany({ where: { grantPlan: { not: null }, grantExpiresAt: { lt: now } }, select: { userId: true }, take: 500 })
    for (const grant of grants) await this.syncPlan(grant.userId)
  }
}
