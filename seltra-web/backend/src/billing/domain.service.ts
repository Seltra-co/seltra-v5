import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { prisma } from '../db'
import { ResendService } from '../resend/resend.service'
import { billingAudit, logBilling } from './audit'
import { BillingService } from './billing.service'
import { advanceConnection, disconnectHostnames, ensureZone, importExistingDns, resyncHostRecords } from './domain-connector'
import { activeRegistrar, encodeAuthCode, normalizeFqdn, RegistrationPendingError, type RegistrantContact, type RegistrarQuote } from './domain-registrar'
import { EntitlementService } from './entitlement.service'
import { openSecret, sealSecret } from './secret-box'
import { commissionMinor, decimalToMinor, minorToDecimal, priceDomain } from './money'

const QUOTE_TTL_MS = 15 * 60_000
const DEFAULT_TLDS = ['com', 'net', 'org', 'co', 'shop', 'store', 'online', 'app']
const REMINDER_DAYS = [60, 30, 14, 7, 1]
const TRANSFER_MAX_DAYS = 14
const searchWindow = new Map<string, number[]>()

function commissionBps() {
  const value = Number(process.env.DOMAIN_COMMISSION_BPS)
  return Number.isInteger(value) && value >= 0 ? value : 100 // 1%
}

function timelineEntry(event: string, detail?: string) {
  return { at: new Date().toISOString(), event, ...(detail ? { detail } : {}) }
}

// Transfer auth codes: encrypted at rest (AES-256-GCM, see secret-box), never logged, deleted once submitted.
export const sealAuthCode = sealSecret
export const openAuthCode = openSecret

const TRANSFER_REASONS: Record<string, string> = {
  invalid_auth_code: 'The transfer code was not accepted. Request a new one from your current provider.',
  domain_locked: 'The domain is locked at your current provider. Unlock it there first.',
  dnssec_enabled: 'DNSSEC is switched on. Turn it off at your current provider, then try again.',
  registry_status: 'The registry is blocking this transfer right now.',
  domain_premium: 'Premium domains cannot be transferred yet.',
  domain_on_cloudflare: 'This domain is already managed by us.',
  domain_outside_transfer_window: 'This domain was registered or transferred too recently to move.',
  zone_not_found: 'We could not prepare the domain for transfer. Please try again.',
}

export function describeTransferReasons(codes: string[]) {
  return codes.map((c) => TRANSFER_REASONS[c] ?? 'This domain cannot be transferred right now.')
}

@Injectable()
export class DomainService {
  private readonly registrar = activeRegistrar()
  private reconciling = false

  constructor(
    private readonly billing: BillingService,
    private readonly entitlements: EntitlementService,
    private readonly resend: ResendService,
  ) {
    this.billing.registerPurpose(
      'domain_order',
      (attempt) => this.onPaid(attempt.referenceId, attempt.id),
      (attempt, reason) => this.onPaymentFailed(attempt.referenceId, reason),
    )
  }

  available() { return this.registrar.isConfigured() }

  private rateLimit(userId: string) {
    const now = Date.now()
    const recent = (searchWindow.get(userId) ?? []).filter((t) => now - t < 60_000)
    if (recent.length >= 20) throw new HttpException('Too many searches. Please wait a moment.', 429)
    recent.push(now)
    searchWindow.set(userId, recent)
  }

  private async requirePro(userId: string) {
    if ((await this.entitlements.resolve(userId)).plan !== 'pro') throw new ForbiddenException('Custom domains require the Pro plan.')
  }

  private view(quote: RegistrarQuote) {
    const base = quote.registrationMinor
    const priced = base !== undefined && quote.availability === 'available' ? priceDomain(base, 0, commissionBps()) : null
    const money = (minor?: number) => (minor === undefined ? null : minorToDecimal(minor, quote.currency))
    return {
      domain: quote.fqdn, status: quote.availability, currency: quote.currency,
      basePrice: money(priced?.baseMinor), seltraFee: money(priced?.commissionMinor), total: money(priced?.totalMinor),
      renewalPrice: money(quote.renewalMinor), note: quote.note ?? null,
    }
  }

  // -- Search -------------------------------------------------------------------------------------

  async search(userId: string, query: string) {
    if (!this.available()) throw new ServiceUnavailableException('Domain purchase is not available yet.')
    this.rateLimit(userId)
    const raw = query.trim().toLowerCase()
    if (!raw || raw.length > 253) throw new BadRequestException('Enter a domain name to search.')
    const tlds = (process.env.DOMAIN_TLDS ?? DEFAULT_TLDS.join(',')).split(',').map((t) => t.trim()).filter(Boolean)
    const exact = normalizeFqdn(raw)
    const label = exact && exact.includes('.') ? exact.split('.')[0] : normalizeFqdn(raw.replace(/\s+/g, '-'))
    if (!label) throw new BadRequestException('That name has characters domains cannot use.')
    const candidates = [...new Set([...(exact?.includes('.') ? [exact] : []), ...tlds.map((t) => `${label.split('.')[0]}.${t}`)])].slice(0, 12)
    return { results: (await this.registrar.quote(candidates)).map((q) => this.view(q)) }
  }

  // -- Orders -------------------------------------------------------------------------------------

  private async newOrder(userId: string, data: { kind: 'register' | 'transfer' | 'renew'; domain: string; tenantId?: string; domainId?: string; currency: string; baseMinor: number; commissionMinor: number; renewalMinor: number; contact?: RegistrantContact; authCode?: string }) {
    const id = randomUUID()
    return prisma.domainOrder.create({
      data: {
        id, userId, kind: data.kind, domainId: data.domainId ?? null, tenantId: data.tenantId ?? null, domain: data.domain, status: 'quoted', currency: data.currency,
        baseMinor: data.baseMinor, commissionMinor: data.commissionMinor, totalMinor: data.baseMinor + data.commissionMinor, renewalMinor: data.renewalMinor,
        quoteExpiresAt: new Date(Date.now() + QUOTE_TTL_MS), registrar: this.registrar.name, idempotencyKey: `domain-${data.kind}:${id}`,
        contact: (data.contact ?? undefined) as unknown as Prisma.InputJsonValue, authCodeEnc: data.authCode ? sealAuthCode(data.authCode) : null,
        timeline: [timelineEntry('quoted')],
      },
    })
  }

  private async startPayment(order: { id: string; userId: string; domain: string; totalMinor: number; currency: string; kind: string }) {
    const label = order.kind === 'transfer' ? `Transfer ${order.domain}` : order.kind === 'renew' ? `Renew ${order.domain} (1 year)` : `Domain ${order.domain} (1 year)`
    const payment = await this.billing.createPayment({
      userId: order.userId, purpose: 'domain_order', referenceId: order.id, amountMinor: order.totalMinor, currency: order.currency,
      description: label, openKey: `open:domain_order:${order.id}`, returnQuery: `domain=return&order=${order.id}`,
    })
    await prisma.domainOrder.updateMany({ where: { id: order.id, status: 'quoted' }, data: { status: 'payment_pending', paymentAttemptId: payment.attemptId } })
    return { orderId: order.id, checkoutUrl: payment.checkoutUrl as string | null }
  }

  async createOrder(userId: string, input: { domain: string; tenantId?: string; contact: RegistrantContact }) {
    if (!this.available()) throw new ServiceUnavailableException('Domain purchase is not available yet.')
    await this.requirePro(userId)
    const fqdn = normalizeFqdn(input.domain)
    if (!fqdn || !fqdn.includes('.')) throw new BadRequestException('Enter a valid domain name.')
    if (input.tenantId) await this.assertOwnsTenant(userId, input.tenantId)
    if (await prisma.domain.findUnique({ where: { hostname: fqdn } })) throw new ConflictException('This domain is already registered on Seltra.')
    // Availability and price are re-checked right before checkout. Search results are never trusted.
    const [quote] = await this.registrar.quote([fqdn])
    if (!quote || quote.availability !== 'available' || quote.registrationMinor === undefined || quote.renewalMinor === undefined) {
      throw new ConflictException(quote?.availability === 'unknown' ? 'We could not check this domain. Please try again.' : 'This domain is no longer available.')
    }
    const price = priceDomain(quote.registrationMinor, 0, commissionBps())
    const order = await this.newOrder(userId, { kind: 'register', domain: fqdn, tenantId: input.tenantId, currency: quote.currency, baseMinor: price.baseMinor, commissionMinor: price.commissionMinor, renewalMinor: quote.renewalMinor, contact: input.contact })
    return this.startPayment(order)
  }

  // Transfer-in policy (standard, reviewable): Pro only. No Seltra transfer service fee. The registrar's transfer
  // charge (which usually adds a year of registration) is passed through at cost and shown before payment.

  async transferQuote(userId: string, input: { domain: string; authCode: string }) {
    await this.requirePro(userId)
    if (!this.available() || !this.registrar.transferCheck) throw new ServiceUnavailableException('Domain transfer is not available yet.')
    const fqdn = normalizeFqdn(input.domain)
    if (!fqdn || !fqdn.includes('.')) throw new BadRequestException('Enter a valid domain name.')
    if (await prisma.domain.findUnique({ where: { hostname: fqdn } })) throw new ConflictException('This domain is already on Seltra.')
    const check = await this.registrar.transferCheck(fqdn, encodeAuthCode(input.authCode.trim()))
    const currency = check.currency ?? 'USD'
    return {
      domain: fqdn, transferable: check.transferable, problems: describeTransferReasons(check.reasons), currency,
      transferPrice: check.transferMinor === undefined ? null : minorToDecimal(check.transferMinor, currency),
      seltraFee: minorToDecimal(0, currency),
      renewalPrice: check.renewalMinor === undefined ? null : minorToDecimal(check.renewalMinor, currency),
      note: 'Transfers usually add one year to your registration and take up to 10 days. You will get approval emails from your current provider.',
    }
  }

  async createTransferOrder(userId: string, input: { domain: string; authCode: string; tenantId?: string; contact: RegistrantContact; acknowledgeDns: boolean }) {
    await this.requirePro(userId)
    if (!input.acknowledgeDns) throw new BadRequestException('Please confirm you have checked your existing DNS records before transferring.')
    if (input.tenantId) await this.assertOwnsTenant(userId, input.tenantId)
    const quote = await this.transferQuote(userId, { domain: input.domain, authCode: input.authCode })
    if (!quote.transferable || quote.transferPrice === null) throw new ConflictException(quote.problems[0] ?? 'This domain cannot be transferred right now.')
    const cost = decimalToMinor(quote.transferPrice, quote.currency)
    const renewal = decimalToMinor(quote.renewalPrice ?? quote.transferPrice, quote.currency)
    const order = await this.newOrder(userId, { kind: 'transfer', domain: quote.domain, tenantId: input.tenantId, currency: quote.currency, baseMinor: cost, commissionMinor: 0, renewalMinor: renewal, contact: input.contact, authCode: input.authCode.trim() })
    if (cost === 0) {
      await prisma.domainOrder.update({ where: { id: order.id }, data: { status: 'registration_pending' } })
      await this.runTransfer(order.id)
      return { orderId: order.id, checkoutUrl: null as string | null }
    }
    return this.startPayment(order)
  }

  async createRenewalOrder(userId: string, domainId: string) {
    await this.requirePro(userId)
    const domain = await prisma.domain.findFirst({ where: { id: domainId, userId } })
    if (!domain) throw new NotFoundException('Domain not found')
    if (!domain.renewalMinor || !domain.currency || !domain.expiresAt) throw new ConflictException('Renewal is not available for this domain yet.')
    const registration = await this.registrar.getRegistration(domain.hostname).catch(() => null)
    if (registration && registration.status !== 'active') throw new ConflictException('This domain has expired. Contact support to restore it.')
    if (domain.renewalPaidUntil) throw new ConflictException('This domain is already paid for its next year.')
    if (domain.expiresAt.getTime() - Date.now() > 90 * 24 * 60 * 60 * 1000) throw new ConflictException('You can renew within 90 days of the expiry date.')
    const order = await this.newOrder(userId, { kind: 'renew', domain: domain.hostname, domainId: domain.id, tenantId: domain.tenantId ?? undefined, currency: domain.currency, baseMinor: domain.renewalMinor, commissionMinor: commissionMinor(domain.renewalMinor, commissionBps()), renewalMinor: domain.renewalMinor })
    return this.startPayment(order)
  }

  async getOrder(userId: string, orderId: string) {
    const order = await prisma.domainOrder.findFirst({ where: { id: orderId, userId } })
    if (!order) throw new NotFoundException('Order not found')
    // The browser return is only a hint: ask the payment provider before reporting anything.
    if (order.status === 'payment_pending' && order.paymentAttemptId) await this.billing.attemptStatus(userId, order.paymentAttemptId)
    return this.orderView(await prisma.domainOrder.findUniqueOrThrow({ where: { id: orderId } }))
  }

  private orderView(order: { id: string; kind?: string; domain: string; status: string; currency: string; baseMinor: number; commissionMinor: number; totalMinor: number; renewalMinor: number; failureReason: string | null; timeline: unknown }) {
    const friendly: Record<string, string> = {
      quoted: 'Waiting for payment', payment_pending: 'Waiting for payment', paid: 'Payment received', registration_pending: 'Registering your domain',
      transfer_pending: 'Transfer in progress. This can take up to 10 days.', registered: 'Domain ready', dns_pending: 'Setting up your domain', connected: 'Connected',
      payment_failed: 'Payment did not go through', registration_failed: 'We hit a problem with this order', manual_review: 'Our team is finishing your order. If we cannot, you will be refunded.',
      refunded: 'Refunded', canceled: 'Canceled',
    }
    return {
      id: order.id, kind: order.kind ?? 'register', domain: order.domain, status: order.status, message: friendly[order.status] ?? order.status,
      total: minorToDecimal(order.totalMinor, order.currency), currency: order.currency,
      basePrice: minorToDecimal(order.baseMinor, order.currency), seltraFee: minorToDecimal(order.commissionMinor, order.currency),
      renewalPrice: minorToDecimal(order.renewalMinor, order.currency), failureReason: order.failureReason, timeline: order.timeline,
    }
  }

  private async setStatus(orderId: string, status: string, event: string, extra: Prisma.DomainOrderUpdateInput = {}, detail?: string) {
    const order = await prisma.domainOrder.findUnique({ where: { id: orderId }, select: { timeline: true } })
    const timeline = [...((order?.timeline as unknown[]) ?? []), timelineEntry(event, detail)]
    await prisma.domainOrder.update({ where: { id: orderId }, data: { status, timeline: timeline as Prisma.InputJsonValue, ...extra } })
  }

  // -- Payment outcomes ---------------------------------------------------------------------------

  private async onPaymentFailed(orderId: string | null, reason: string) {
    if (!orderId) return
    const order = await prisma.domainOrder.findUnique({ where: { id: orderId } })
    if (order && ['quoted', 'payment_pending'].includes(order.status)) await this.setStatus(orderId, 'payment_failed', 'payment_failed', { authCodeEnc: null }, reason)
  }

  /** Exactly one fulfilment per order: the status claim is a compare-and-set. */
  private async onPaid(orderId: string | null, attemptId: string) {
    if (!orderId) return
    const claim = await prisma.domainOrder.updateMany({ where: { id: orderId, status: { in: ['quoted', 'payment_pending', 'payment_failed'] } }, data: { status: 'registration_pending', paymentAttemptId: attemptId } })
    if (claim.count === 0) return
    const order = await prisma.domainOrder.findUniqueOrThrow({ where: { id: orderId } })
    if (order.kind === 'renew') return this.runRenewal(order.id)
    if (order.kind === 'transfer') return this.runTransfer(order.id)
    return this.runRegistration(order.id)
  }

  private async paidButFailed(orderId: string, userId: string, message: string, refund: boolean) {
    const order = await prisma.domainOrder.findUniqueOrThrow({ where: { id: orderId } })
    // Paid but not delivered: never silently keep the money. Refund through the original payment provider.
    const refunded = refund && order.paymentAttemptId ? await this.billing.refundAttempt(order.paymentAttemptId, `${order.kind} failed: ${message}`.slice(0, 190)) : false
    await this.setStatus(orderId, refunded ? 'refunded' : 'manual_review', refunded ? 'refund_initiated' : 'needs_manual_review', { failureReason: message.slice(0, 300), authCodeEnc: null }, message.slice(0, 300))
    await billingAudit({ targetId: userId, action: refunded ? 'domain_order_refunded' : 'domain_paid_not_delivered', after: { orderId, domain: order.domain, kind: order.kind }, reason: message.slice(0, 300) })
    logBilling(refunded ? 'domain_order_refunded' : 'domain_paid_not_delivered', { orderId, message })
  }

  private async runRegistration(orderId: string) {
    const order = await prisma.domainOrder.findUniqueOrThrow({ where: { id: orderId } })
    await this.setStatus(orderId, 'registration_pending', 'paid_registering')
    try {
      const [fresh] = await this.registrar.quote([order.domain])
      if (!fresh || fresh.availability !== 'available') throw new Error('Domain became unavailable after payment')
      const result = await this.registrar.register({ fqdn: order.domain, years: order.years, contact: order.contact as unknown as RegistrantContact, idempotencyKey: order.idempotencyKey })
      await this.finishDelivery(order.id, result.registrarRef, result.expiresAt)
    } catch (error) {
      if (error instanceof RegistrationPendingError) { await this.setStatus(orderId, 'registration_pending', 'registry_processing'); return }
      await this.paidButFailed(orderId, order.userId, error instanceof Error ? error.message : String(error), true)
    }
  }

  private async finishDelivery(orderId: string, registrarRef: string, expiresAt: Date) {
    const order = await prisma.domainOrder.findUniqueOrThrow({ where: { id: orderId } })
    const domain = await prisma.domain.upsert({
      where: { hostname: order.domain },
      create: {
        userId: order.userId, tenantId: order.tenantId, hostname: order.domain, registrar: order.registrar, registrarRef, orderId: order.id, expiresAt,
        renewalMinor: order.renewalMinor, currency: order.currency, connection: order.tenantId ? 'setting_up' : 'not_connected',
        connectionDetail: order.tenantId ? 'Setting up your domain.' : null,
      },
      update: {},
    })
    await this.setStatus(orderId, order.tenantId ? 'dns_pending' : 'registered', 'delivered', { registrarRef, domainId: domain.id, authCodeEnc: null })
    logBilling('domain_delivered', { orderId, kind: order.kind })
    if (order.tenantId) void advanceConnection(domain.id).catch(() => undefined)
  }

  private async runTransfer(orderId: string) {
    const order = await prisma.domainOrder.findUniqueOrThrow({ where: { id: orderId } })
    try {
      if (!this.registrar.transferIn || !order.authCodeEnc) throw new Error('Transfer is not available')
      // The zone must exist in our account before a transfer-in is accepted.
      let imported = 0
      if (this.registrar.managesDns && !this.registrar.isSimulated) { const zone = await ensureZone(order.domain); imported = await importExistingDns(zone.id) }
      await this.registrar.transferIn({ fqdn: order.domain, authCodeBase64: encodeAuthCode(openAuthCode(order.authCodeEnc)), contact: order.contact as unknown as RegistrantContact })
      // The code has done its job: delete it.
      await this.setStatus(orderId, 'transfer_pending', 'transfer_submitted', { authCodeEnc: null }, imported ? `${imported} existing DNS records copied` : undefined)
    } catch (error) {
      await this.paidButFailed(orderId, order.userId, error instanceof Error ? error.message : String(error), true)
    }
  }

  private async runRenewal(orderId: string) {
    const order = await prisma.domainOrder.findUniqueOrThrow({ where: { id: orderId } })
    try {
      const domain = await prisma.domain.findUniqueOrThrow({ where: { id: order.domainId as string } })
      // The registrar has no renew call: it renews on its own when auto-renew is armed, charging Seltra. We only
      // arm it after the merchant has paid us, and disarm it once the new expiry date shows up.
      await this.registrar.setAutoRenew(domain.hostname, true)
      const paidUntil = new Date(domain.expiresAt ?? Date.now()); paidUntil.setUTCFullYear(paidUntil.getUTCFullYear() + 1)
      await prisma.domain.update({ where: { id: domain.id }, data: { autoRenew: true, renewalPaidUntil: paidUntil } })
      await this.setStatus(orderId, 'registered', 'renewal_armed')
    } catch (error) {
      await this.paidButFailed(orderId, order.userId, error instanceof Error ? error.message : String(error), true)
    }
  }

  // -- Background reconciliation ------------------------------------------------------------------

  @Cron('*/2 * * * *')
  async reconcile() {
    if (this.reconciling || !this.available()) return
    this.reconciling = true
    try {
      await this.reconcileOrders()
      await this.reconcileRenewals()
      const due = await prisma.domain.findMany({ where: { connection: 'setting_up', tenantId: { not: null } }, take: 25 })
      for (const d of due) await advanceConnection(d.id).catch(() => undefined)
    } catch (error) {
      logBilling('domain_reconcile_failed', { message: error instanceof Error ? error.message : String(error) })
    } finally {
      this.reconciling = false
    }
  }

  @Cron('*/5 * * * *')
  async resyncRoutes() { await resyncHostRecords().catch(() => undefined) }

  private async reconcileOrders() {
    const orders = await prisma.domainOrder.findMany({ where: { OR: [{ status: 'transfer_pending' }, { status: 'registration_pending', updatedAt: { lt: new Date(Date.now() - 60_000) } }] }, take: 50 })
    for (const order of orders) {
      try {
        const ageMs = Date.now() - order.createdAt.getTime()
        if (order.kind === 'register') {
          if (order.registrarRef) continue // already delivered; the domain row exists
          const held = await this.registrar.getRegistration(order.domain)
          if (held?.status === 'active' && held.expiresAt) await this.finishDelivery(order.id, order.domain, held.expiresAt)
          else if (ageMs > 60 * 60_000) await this.paidButFailed(order.id, order.userId, 'Registration did not complete in time', true)
        } else if (order.kind === 'transfer') {
          if (this.registrar.isSimulated && ageMs > 60_000) { await this.finishDelivery(order.id, `simulated_${order.domain}`, new Date(Date.now() + 365 * 86_400_000)); continue }
          const held = await this.registrar.getRegistration(order.domain)
          if (held?.status === 'active' && held.expiresAt) await this.finishDelivery(order.id, order.domain, held.expiresAt)
          else if (ageMs > TRANSFER_MAX_DAYS * 86_400_000) await this.paidButFailed(order.id, order.userId, 'The transfer was not completed. It may have been rejected or not approved.', true)
        }
      } catch (error) {
        logBilling('domain_order_reconcile_error', { orderId: order.id, message: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  /** Disarms registrar auto-renew once the new expiry has landed. */
  private async reconcileRenewals() {
    const armed = await prisma.domain.findMany({ where: { autoRenew: true, expiresAt: { not: null } }, take: 100 })
    for (const d of armed) {
      const reg = await this.registrar.getRegistration(d.hostname).catch(() => null)
      const renewed = reg?.expiresAt && d.expiresAt && reg.expiresAt.getTime() > d.expiresAt.getTime() + 30 * 86_400_000
      const simulatedDone = this.registrar.isSimulated && d.renewalPaidUntil && d.expiresAt && d.expiresAt.getTime() - Date.now() < 30 * 86_400_000
      if (renewed || simulatedDone) {
        await this.registrar.setAutoRenew(d.hostname, false).catch(() => undefined)
        await prisma.domain.update({ where: { id: d.id }, data: { expiresAt: renewed ? reg!.expiresAt : d.renewalPaidUntil, autoRenew: false, renewalPaidUntil: null, reminderStage: null } })
        await billingAudit({ targetId: d.userId, action: 'domain_renewed', after: { hostname: d.hostname } })
      }
    }
  }

  // Card auto-renew: the merchant opted in and saved a card. We charge it ~14 days before expiry (off-session, with an
  // idempotency key so a rerun never double-charges), then the normal paid-renewal path arms the registrar. A failed
  // charge is retried on the next two daily runs and the merchant is emailed each time.
  @Cron('0 8 * * *')
  async chargeCardRenewals() {
    if (!this.available()) return
    const horizon = new Date(Date.now() + 14 * 86_400_000)
    const due = await prisma.domain.findMany({
      where: { cardRenew: true, status: 'active', renewalPaidUntil: null, renewalMinor: { not: null }, cardRenewFailures: { lt: 3 }, expiresAt: { lt: horizon, not: null } },
      take: 50,
    })
    for (const d of due) await this.cardRenewOne(d.id).catch((error) => logBilling('card_renewal_error', { domainId: d.id, message: error instanceof Error ? error.message : String(error) }))
  }

  async cardRenewOne(domainId: string) {
    const d = await prisma.domain.findUnique({ where: { id: domainId } })
    if (!d || !d.cardRenew || !d.renewalMinor || !d.currency || !d.expiresAt || d.renewalPaidUntil) return
    if ((await this.entitlements.resolve(d.userId)).plan !== 'pro') return
    const registration = await this.registrar.getRegistration(d.hostname).catch(() => null)
    if (registration && registration.status !== 'active') return
    const order = await this.newOrder(d.userId, { kind: 'renew', domain: d.hostname, domainId: d.id, tenantId: d.tenantId ?? undefined, currency: d.currency, baseMinor: d.renewalMinor, commissionMinor: commissionMinor(d.renewalMinor, commissionBps()), renewalMinor: d.renewalMinor })
    const result = await this.billing.chargeSavedCard({
      userId: d.userId, purpose: 'domain_order', referenceId: order.id, amountMinor: order.totalMinor, currency: order.currency,
      description: `Renew ${d.hostname} (1 year)`, idempotencyKey: `card-renew:${d.id}:${d.expiresAt.getUTCFullYear()}:${d.cardRenewFailures}`,
    })
    if (result.ok) {
      await prisma.domainOrder.updateMany({ where: { id: order.id, status: 'quoted' }, data: { status: 'payment_pending', paymentAttemptId: result.attemptId } })
      return
    }
    await prisma.domainOrder.updateMany({ where: { id: order.id, status: { in: ['quoted', 'payment_failed'] } }, data: { status: 'canceled' } })
    if (result.reason === 'Already attempted.') return
    const failures = d.cardRenewFailures + 1
    await prisma.domain.update({ where: { id: d.id }, data: { cardRenewFailures: failures, ...(failures >= 3 ? { cardRenew: false } : {}) } })
    await billingAudit({ targetId: d.userId, action: 'domain_card_renewal_failed', after: { hostname: d.hostname, failures }, reason: result.reason })
    const user = await prisma.user.findUnique({ where: { id: d.userId }, select: { email: true } })
    if (user) {
      await this.resend.sendAppAuthEmail({
        to: user.email, subject: `We could not renew ${d.hostname}`, heading: 'Your domain renewal payment failed',
        intro: `We tried to charge your saved card to renew ${d.hostname} (expires ${d.expiresAt.toDateString()}) and it did not go through. Update your card, or renew it yourself in Settings > Domain.`,
        ctaLabel: 'Open Settings', ctaUrl: `${(process.env.SELTRA_FRONTEND_URL || 'https://commerce.seltra.co').replace(/\/+$/, '')}/dashboard`, appName: 'Seltra',
      }).catch(() => undefined)
    }
  }

  async setCardRenew(userId: string, domainId: string, enabled: boolean) {
    await this.requirePro(userId)
    const d = await prisma.domain.findFirst({ where: { id: domainId, userId } })
    if (!d) throw new NotFoundException('Domain not found')
    if (enabled) {
      const methods = await this.billing.listPaymentMethods(userId)
      if (!methods.methods.length) throw new ConflictException('Save a card first.')
    }
    await prisma.domain.update({ where: { id: d.id }, data: { cardRenew: enabled, cardRenewFailures: 0 } })
    await billingAudit({ targetId: userId, action: enabled ? 'domain_card_renew_enabled' : 'domain_card_renew_disabled', after: { hostname: d.hostname } })
    return { ok: true, cardRenew: enabled }
  }

  @Cron('0 9 * * *')
  async sendExpiryReminders() {
    const horizon = new Date(Date.now() + 61 * 86_400_000)
    const domains = await prisma.domain.findMany({ where: { expiresAt: { lt: horizon, not: null }, renewalPaidUntil: null } })
    for (const d of domains) {
      const daysLeft = Math.ceil(((d.expiresAt as Date).getTime() - Date.now()) / 86_400_000)
      const stage = REMINDER_DAYS.filter((s) => daysLeft <= s).pop()
      if (stage === undefined || (d.reminderStage !== null && d.reminderStage <= stage)) continue
      if (d.cardRenew && d.cardRenewFailures === 0) continue // the saved card will be charged; no need to nag
      const user = await prisma.user.findUnique({ where: { id: d.userId }, select: { email: true } })
      if (!user) continue
      const url = `${(process.env.SELTRA_FRONTEND_URL || 'https://commerce.seltra.co').replace(/\/+$/, '')}/dashboard`
      await this.resend.sendAppAuthEmail({
        to: user.email, subject: `${d.hostname} expires in ${Math.max(daysLeft, 0)} day${daysLeft === 1 ? '' : 's'}`, heading: 'Your domain is about to expire',
        intro: `${d.hostname} expires on ${(d.expiresAt as Date).toDateString()}. It will NOT renew by itself: open Settings > Domain and choose Renew to keep it.`,
        ctaLabel: 'Renew domain', ctaUrl: url, appName: 'Seltra',
      }).catch(() => undefined)
      await prisma.domain.update({ where: { id: d.id }, data: { reminderStage: stage } })
    }
  }

  // -- Owned domains ------------------------------------------------------------------------------

  async list(userId: string) {
    const [domains, orders] = await Promise.all([
      prisma.domain.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } }),
      prisma.domainOrder.findMany({ where: { userId, status: { in: ['payment_pending', 'registration_pending', 'transfer_pending', 'manual_review', 'registration_failed'] } }, orderBy: { createdAt: 'desc' }, take: 10 }),
    ])
    return {
      available: this.available(),
      canTransfer: Boolean(this.registrar.transferCheck),
      domains: domains.map((d) => ({
        id: d.id, hostname: d.hostname, tenantId: d.tenantId, connection: d.connection, connectionDetail: d.connectionDetail, expiresAt: d.expiresAt,
        autoRenew: d.autoRenew, cardRenew: d.cardRenew, renewalPaid: Boolean(d.renewalPaidUntil),
        renewalPrice: d.renewalMinor && d.currency ? minorToDecimal(commissionMinor(d.renewalMinor, commissionBps()) + d.renewalMinor, d.currency) : null,
        canRenew: Boolean(d.renewalMinor && d.expiresAt && !d.renewalPaidUntil && d.expiresAt.getTime() - Date.now() < 90 * 86_400_000),
        currency: d.currency,
      })),
      pendingOrders: orders.map((o) => this.orderView(o)),
    }
  }

  private async assertOwnsTenant(userId: string, tenantId: string) {
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, ownerId: userId }, select: { id: true } })
    if (!tenant) throw new ForbiddenException('That project does not belong to your account.')
  }

  /** Attaches the hostname to exactly one of the merchant's projects; hosting setup runs in the background. */
  async connect(userId: string, domainId: string, tenantId: string, confirmReplace = false) {
    const domain = await prisma.domain.findFirst({ where: { id: domainId, userId } })
    if (!domain) throw new NotFoundException('Domain not found')
    await this.assertOwnsTenant(userId, tenantId)
    const updated = await prisma.domain.update({ where: { id: domain.id }, data: { tenantId, connection: 'setting_up', connectionDetail: 'Setting up your domain.', connectAttempts: 0 } })
    await billingAudit({ actorId: userId, targetId: userId, action: 'domain_connect_requested', after: { hostname: domain.hostname, tenantId, confirmReplace } })
    void advanceConnection(domain.id, { confirmReplace }).catch(() => undefined)
    return { id: updated.id, connection: updated.connection }
  }

  async disconnect(userId: string, domainId: string) {
    const domain = await prisma.domain.findFirst({ where: { id: domainId, userId } })
    if (!domain) throw new NotFoundException('Domain not found')
    await disconnectHostnames(domain.id)
    await prisma.domain.update({ where: { id: domain.id }, data: { tenantId: null, connection: 'not_connected', connectionDetail: null } })
    await billingAudit({ actorId: userId, targetId: userId, action: 'domain_disconnected', after: { hostname: domain.hostname } })
    return { ok: true }
  }
}
