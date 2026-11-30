import { promises as dns } from 'node:dns'
import { domainToASCII } from 'node:url'
import { parsePhoneNumberFromString } from 'libphonenumber-js'
import { accountId, cf, CloudflareError, cloudflareConfigured } from './cloudflare'
import { decimalToMinor } from './money'

// Registrar/reseller abstraction. A registrar is NOT the payment provider (Bachs is payments only) and NOT the
// DNS/routing layer. Production registrar selection is a founder decision (see decision report); until one is
// integrated, only the sandbox adapter exists and it is refused in production.
export type DomainAvailability = 'available' | 'unavailable' | 'premium' | 'unsupported' | 'unknown'

export interface RegistrarQuote {
  fqdn: string
  availability: DomainAvailability
  currency: string
  registrationMinor?: number
  renewalMinor?: number
  transferMinor?: number
  premium?: boolean
  note?: string
}

export interface RegistrantContact {
  firstName: string
  lastName: string
  email: string
  phone: string
  address1: string
  city: string
  country: string
  state: string
  postalCode: string
}

export interface DomainRegistrarAdapter {
  readonly name: string
  isConfigured(): boolean
  quote(fqdns: string[]): Promise<RegistrarQuote[]>
  /** Throws RegistrationPendingError when the registry has not finished yet (the order is reconciled later). */
  register(input: { fqdn: string; years: number; contact: RegistrantContact; idempotencyKey: string }): Promise<{ registrarRef: string; expiresAt: Date }>
  /** Current registration at the registrar, or null if we do not hold it. */
  getRegistration(fqdn: string): Promise<{ status: 'active' | 'pending' | 'expired' | 'redemption' | 'other'; expiresAt: Date | null; autoRenew: boolean } | null>
  /** Arms or disarms the registrar's own auto-renew (the registrar then charges Seltra, never the merchant). */
  setAutoRenew(fqdn: string, autoRenew: boolean): Promise<void>
  transferCheck?(fqdn: string, authCodeBase64: string): Promise<{ transferable: boolean; transferMinor?: number; renewalMinor?: number; currency?: string; reasons: string[] }>
  transferIn?(input: { fqdn: string; authCodeBase64: string; contact: RegistrantContact }): Promise<void>
  /** True when the registrar also hosts DNS for the domain (Cloudflare) so Seltra can attach hostnames itself. */
  readonly managesDns: boolean
  /** True when registrations are simulated (sandbox payments): nothing is bought and no money moves. */
  readonly isSimulated: boolean
}

export class RegistrationPendingError extends Error {}

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/

export function normalizeFqdn(input: string): string | null {
  const cleaned = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0]
  if (!cleaned || cleaned.length > 253) return null
  const ascii = domainToASCII(cleaned)
  if (!ascii) return null
  const labels = ascii.split('.')
  return labels.every((label) => LABEL.test(label)) ? ascii : null
}

// Illustrative sandbox prices (USD minor units). NOT real wholesale pricing.
const SANDBOX_PRICES: Record<string, [number, number]> = {
  com: [1299, 1499], net: [1399, 1599], org: [1299, 1499], co: [2999, 3199], shop: [2499, 2899], store: [2999, 3499], online: [3299, 3499], app: [1799, 1999],
}

export class SandboxRegistrar implements DomainRegistrarAdapter {
  readonly name = 'sandbox'
  isConfigured() {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SANDBOX_REGISTRAR !== 'true') return false
    return process.env.DOMAIN_REGISTRAR === 'sandbox' || process.env.NODE_ENV !== 'production'
  }

  async quote(fqdns: string[]): Promise<RegistrarQuote[]> {
    return Promise.all(fqdns.map(async (fqdn): Promise<RegistrarQuote> => {
      const tld = fqdn.split('.').slice(1).join('.')
      const price = SANDBOX_PRICES[tld]
      if (!price) return { fqdn, availability: 'unsupported', currency: 'USD' }
      try {
        const ns = await dns.resolveNs(fqdn)
        return { fqdn, availability: ns.length ? 'unavailable' : 'available', currency: 'USD', registrationMinor: price[0], renewalMinor: price[1] }
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code === 'ENOTFOUND' || code === 'ENODATA') return { fqdn, availability: 'available', currency: 'USD', registrationMinor: price[0], renewalMinor: price[1] }
        return { fqdn, availability: 'unknown', currency: 'USD' }
      }
    }))
  }

  readonly managesDns = false
  readonly isSimulated = true
  private readonly held = new Map<string, Date>()
  async getRegistration(fqdn: string) {
    const expiresAt = this.held.get(fqdn)
    return expiresAt ? { status: 'active' as const, expiresAt, autoRenew: false } : null
  }
  async setAutoRenew() { /* no-op in sandbox */ }
  async register(input: { fqdn: string; years: number; idempotencyKey: string }) {
    const expiresAt = new Date()
    expiresAt.setUTCFullYear(expiresAt.getUTCFullYear() + input.years)
    this.held.set(input.fqdn, expiresAt)
    return { registrarRef: `sandbox_${input.idempotencyKey.slice(0, 12)}`, expiresAt }
  }
}

const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64')
export const encodeAuthCode = b64

/** "+233241234567" -> "+233.241234567" (Cloudflare wants +CC.NNNN). Returns null if unparsable. */
export function toRegistryPhone(input: string) {
  const parsed = parsePhoneNumberFromString(input.trim())
  return parsed?.isPossible() ? `+${parsed.countryCallingCode}.${parsed.nationalNumber}` : null
}

function cfContact(c: RegistrantContact) {
  const phone = toRegistryPhone(c.phone)
  if (!phone) throw new Error('Invalid phone number for domain registration')
  return { email: c.email, phone, postal_info: { name: `${c.firstName} ${c.lastName}`.trim(), address: { street: c.address1, city: c.city, state: c.state, postal_code: c.postalCode, country_code: c.country } } }
}

type CfDomain = { name: string; registrable: boolean; tier?: string; reason?: string; pricing?: { currency: string; registration_cost: string; renewal_cost: string } }
type CfRegistration = { domain_name: string; status: string; expires_at: string | null; auto_renew: boolean }

/**
 * Cloudflare Registrar (at-cost pricing, no markup). Registration charges Seltra's Cloudflare account payment
 * method, so the merchant must have paid Seltra first (Bachs). In a sandbox payment environment real
 * registration is SIMULATED (no charge) unless DOMAIN_LIVE_REGISTRATION=true.
 */
export class CloudflareRegistrar implements DomainRegistrarAdapter {
  readonly name = 'cloudflare'
  readonly managesDns = true
  isConfigured() { return cloudflareConfigured() }

  get isSimulated() { return this.simulate }

  private get simulate() {
    return (process.env.BACHS_SECRET_KEY ?? '').startsWith('sk_sandbox_') && process.env.DOMAIN_LIVE_REGISTRATION !== 'true'
  }

  async quote(fqdns: string[]): Promise<RegistrarQuote[]> {
    const out: RegistrarQuote[] = []
    for (let i = 0; i < fqdns.length; i += 20) {
      const batch = fqdns.slice(i, i + 20)
      try {
        const res = await cf<{ domains: CfDomain[] }>('POST', `/accounts/${accountId()}/registrar/domain-check`, { domains: batch })
        for (const d of res.result.domains) {
          const currency = d.pricing?.currency ?? 'USD'
          if (d.registrable && d.tier === 'standard' && d.pricing) {
            out.push({ fqdn: d.name, availability: 'available', currency, registrationMinor: decimalToMinor(d.pricing.registration_cost, currency), renewalMinor: decimalToMinor(d.pricing.renewal_cost, currency) })
          } else if (d.registrable) {
            out.push({ fqdn: d.name, availability: 'premium', currency, note: 'Premium domains are not available yet.' })
          } else if (d.reason === 'domain_unavailable') out.push({ fqdn: d.name, availability: 'unavailable', currency })
          else if (d.reason?.startsWith('extension_')) out.push({ fqdn: d.name, availability: 'unsupported', currency })
          else out.push({ fqdn: d.name, availability: 'unknown', currency })
        }
      } catch {
        for (const fqdn of batch) out.push({ fqdn, availability: 'unknown', currency: 'USD' })
      }
    }
    return out
  }

  async getRegistration(fqdn: string) {
    try {
      const res = await cf<CfRegistration>('GET', `/accounts/${accountId()}/registrar/registrations/${encodeURIComponent(fqdn)}`)
      const r = res.result
      const status = r.status === 'active' ? 'active' : ['registration_pending', 'transfer_pending'].includes(r.status) ? 'pending' : r.status === 'expired' ? 'expired' : ['redemption_period', 'pending_delete'].includes(r.status) ? 'redemption' : 'other'
      return { status: status as 'active' | 'pending' | 'expired' | 'redemption' | 'other', expiresAt: r.expires_at ? new Date(r.expires_at) : null, autoRenew: r.auto_renew }
    } catch (error) {
      if (error instanceof CloudflareError && error.status === 404) return null
      throw error
    }
  }

  async register(input: { fqdn: string; years: number; contact: RegistrantContact; idempotencyKey: string }) {
    if (this.simulate) {
      console.info(JSON.stringify({ level: 'info', event: 'domain_registration_simulated', fqdn: input.fqdn }))
      const expiresAt = new Date(); expiresAt.setUTCFullYear(expiresAt.getUTCFullYear() + input.years)
      return { registrarRef: `simulated_${input.fqdn}`, expiresAt }
    }
    // Idempotent: if we already hold the domain (retry after a timeout), do not register twice.
    const held = await this.getRegistration(input.fqdn)
    if (held?.status === 'active' && held.expiresAt) return { registrarRef: input.fqdn, expiresAt: held.expiresAt }
    if (!held) {
      await cf('POST', `/accounts/${accountId()}/registrar/registrations`, {
        domain_name: input.fqdn, years: input.years, auto_renew: false, privacy_mode: 'redaction', contacts: { registrant: cfContact(input.contact) },
      }, { Prefer: 'respond-async' })
    }
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 2_000))
      const now = await this.getRegistration(input.fqdn)
      if (now?.status === 'active' && now.expiresAt) return { registrarRef: input.fqdn, expiresAt: now.expiresAt }
      if (now && ['expired', 'other'].includes(now.status)) throw new Error('Registry rejected the registration')
    }
    throw new RegistrationPendingError('Registration still in progress')
  }

  async setAutoRenew(fqdn: string, autoRenew: boolean) {
    if (this.simulate) return
    await cf('PATCH', `/accounts/${accountId()}/registrar/registrations/${encodeURIComponent(fqdn)}`, { auto_renew: autoRenew })
  }

  async transferCheck(fqdn: string, authCodeBase64: string) {
    const res = await cf<{ domains: Record<string, { transferable: boolean; reasons?: Array<{ code: string }>; pricing?: { currency: string; renewal_cost: string; transfer_cost: string } }> }>(
      'POST', `/accounts/${accountId()}/registrar/domain-transfer-check`, { domains: [{ domain_name: fqdn, auth_code: authCodeBase64 }] })
    const d = res.result.domains[fqdn]
    if (!d) return { transferable: false, reasons: ['unknown'] }
    const currency = d.pricing?.currency ?? 'USD'
    return {
      transferable: d.transferable, reasons: (d.reasons ?? []).map((r) => r.code), currency,
      transferMinor: d.pricing ? decimalToMinor(d.pricing.transfer_cost, currency) : undefined,
      renewalMinor: d.pricing ? decimalToMinor(d.pricing.renewal_cost, currency) : undefined,
    }
  }

  async transferIn(input: { fqdn: string; authCodeBase64: string; contact: RegistrantContact }) {
    if (this.simulate) { console.info(JSON.stringify({ level: 'info', event: 'domain_transfer_simulated', fqdn: input.fqdn })); return }
    await cf('POST', `/accounts/${accountId()}/registrar/registrations/${encodeURIComponent(input.fqdn)}/transfer-in`, {
      auth_code: input.authCodeBase64, auto_renew: false, privacy_mode: 'redaction', contacts: { registrant: cfContact(input.contact) },
    }, { Prefer: 'respond-async' })
  }
}

export function activeRegistrar(): DomainRegistrarAdapter {
  if (process.env.DOMAIN_REGISTRAR === 'cloudflare') return new CloudflareRegistrar()
  return new SandboxRegistrar()
}
