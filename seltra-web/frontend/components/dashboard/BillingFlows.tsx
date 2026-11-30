'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Skel, SkelGroup } from '@/components/ui/skeleton'
import { Loader2, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

export type BillingApi = <T>(path: string, opts?: RequestInit) => Promise<{ data: T | null; error: string | null; status?: number }>

export interface BillingSummary {
  plan: 'free' | 'pro'
  billingExempt: boolean
  status: string
  period: 'monthly' | 'yearly' | null
  recurring: boolean
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  pendingCheckout: { id: string; checkoutUrl: string | null } | null
  checkoutAvailable: boolean
  plans: Array<{ id: string; name: string; prices: Array<{ period: 'monthly' | 'yearly'; amount: string; currency: string }> }>
  payments: Array<{ id: string; purpose: string; amount: string; currency: string; paidAt: string | null }>
}

const POLL_MS = 2500
const POLL_MAX = 24

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : ''
}

/** Starts a Pro checkout. Returns an error message, or null after redirecting to the provider's hosted page. */
export async function startProCheckout(api: BillingApi, period: 'monthly' | 'yearly'): Promise<string | null> {
  const result = await api<{ checkoutUrl: string }>('/api/v5/billing/checkout', { method: 'POST', body: JSON.stringify({ period }) })
  if (result.error || !result.data?.checkoutUrl) return result.error ?? 'We could not start checkout. You have not been charged.'
  window.location.assign(result.data.checkoutUrl)
  return null
}

/**
 * Handles the browser coming back from hosted checkout. The redirect alone never grants anything: the Backend
 * asks the payment provider and only then reports "paid".
 */
export function useCheckoutReturn(api: BillingApi, handlers: { onPlanChanged: () => void; onOpenDomains: () => void }) {
  const handled = useRef(false)
  const latest = useRef(handlers)
  latest.current = handlers
  useEffect(() => {
    if (handled.current || typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const isBilling = params.get('billing') === 'return'
    const isDomain = params.get('domain') === 'return'
    if (!isBilling && !isDomain) return
    handled.current = true
    const attempt = params.get('attempt')
    const order = params.get('order')
    const canceled = params.get('canceled') === '1'
    for (const key of ['billing', 'domain', 'attempt', 'order', 'canceled']) params.delete(key)
    const rest = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`)
    if (canceled) { toast.message('Checkout canceled. You have not been charged.'); return }

    const toastId = toast.loading(isDomain ? 'Confirming your domain payment…' : 'Confirming your payment…')
    let stopped = false
    const poll = async (n: number): Promise<void> => {
      if (stopped) return
      if (isBilling && attempt) {
        const res = await api<{ status?: string }>(`/api/v5/billing/payments/${attempt}`)
        if (res.data?.status === 'paid') { toast.success('Payment confirmed. Welcome to Seltra Pro.', { id: toastId }); latest.current.onPlanChanged(); return }
        if (res.data?.status && res.data.status !== 'pending') { toast.error('That payment did not go through. You have not been charged.', { id: toastId }); return }
      } else if (isDomain && order) {
        const res = await api<{ status?: string; message?: string; domain?: string }>(`/api/v5/billing/domains/orders/${order}`)
        const status = res.data?.status
        if (status && !['quoted', 'payment_pending', 'registration_pending', 'paid'].includes(status)) {
          latest.current.onOpenDomains()
          window.dispatchEvent(new CustomEvent('seltra:domains-changed'))
          if (status === 'registered' || status === 'dns_pending' || status === 'connected') toast.success(`${res.data?.domain ?? 'Your domain'} is ready.`, { id: toastId })
          else if (status === 'transfer_pending') toast.success('Transfer started. Watch your email for approval requests from your current provider.', { id: toastId })
          else toast.error(res.data?.message ?? 'There was a problem with your domain order.', { id: toastId })
          return
        }
      }
      if (n >= POLL_MAX) { toast.message('Still confirming. This can take a minute. Check Settings for the latest status.', { id: toastId }); if (isDomain) latest.current.onOpenDomains(); return }
      setTimeout(() => { void poll(n + 1) }, POLL_MS)
    }
    void poll(0)
    return () => { stopped = true }
  }, [api])
}

/** Review step shown before redirecting to payment: plan, price, period, total. */
export function ProCheckoutReview({ api, period, onBack }: { api: BillingApi; period: 'monthly' | 'yearly'; onBack: () => void }) {
  const [summary, setSummary] = useState<BillingSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void api<BillingSummary>('/api/v5/billing/summary').then((r) => setSummary(r.data)) }, [api])
  const price = summary?.plans.find((p) => p.id === 'pro')?.prices.find((p) => p.period === period)
  const label = period === 'yearly' ? 'year' : 'month'
  const go = async () => {
    setBusy(true); setError('')
    const failure = await startProCheckout(api, period)
    if (failure) { setError(failure); setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-[110] grid place-items-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Review your upgrade">
      <div className="w-full max-w-[400px] rounded-2xl border border-white/10 bg-[#1b1c1b] p-5 text-white shadow-2xl">
        <div className="flex items-start justify-between">
          <h3 className="text-[17px] font-semibold">Review your upgrade</h3>
          <button type="button" onClick={onBack} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
        {summary?.billingExempt || summary?.plan === 'pro' && summary.status === 'active' ? (
          <p className="mt-4 text-sm text-white/70">{summary?.billingExempt ? 'Your account already includes Pro. No payment is needed.' : 'You are already on Pro.'}</p>
        ) : (
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-white/60">Plan</dt><dd>Seltra Pro</dd></div>
            <div className="flex justify-between"><dt className="text-white/60">Billing period</dt><dd>{period === 'yearly' ? 'Yearly' : 'Monthly'}</dd></div>
            <div className="flex justify-between border-t border-white/10 pt-2 text-[15px] font-semibold"><dt>Total due today</dt><dd>{price ? `${price.currency === 'USD' ? '$' : ''}${price.amount} / ${label}` : '…'}</dd></div>
          </dl>
        )}
        <p className="mt-3 text-xs leading-5 text-white/45">Any applicable taxes are shown on the payment page. You can cancel any time from Settings, and Pro stays active until the end of the period you paid for.</p>
        {summary && !summary.checkoutAvailable && <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">Payments are not available yet. Please check back soon.</p>}
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" className="h-9 rounded-lg text-white/70 hover:bg-white/10 hover:text-white" onClick={onBack}>Back</Button>
          <Button disabled={busy || !summary?.checkoutAvailable || summary?.billingExempt || summary?.plan === 'pro' && summary.status === 'active'} className="h-9 rounded-lg bg-[#1f8f4a] text-white hover:bg-[#187a3e]" onClick={() => void go()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Continue to payment'}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** Settings > Billing: plan status, renewal or exemption, cancel, recent payments. */
export function BillingStatusCard({ api, onUpgrade, refreshKey }: { api: BillingApi; onUpgrade: () => void; refreshKey?: string }) {
  const [summary, setSummary] = useState<BillingSummary | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => { const r = await api<BillingSummary>('/api/v5/billing/summary'); setSummary(r.data); setLoaded(true) }, [api])
  useEffect(() => { void load() }, [load, refreshKey])
  if (!loaded) {
    return (
      <SkelGroup label="Loading your subscription" className="mt-4 rounded-xl border border-white/10 bg-[#181918] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-2.5"><Skel className="h-4 w-28" /><Skel className="h-3 w-56 max-w-full" /></div>
          <Skel className="h-8 w-28 rounded-lg" />
        </div>
        <div className="mt-5 space-y-3 border-t border-white/10 pt-4">{[0, 1, 2].map((row) => <div key={row} className="flex justify-between"><Skel className="h-3 w-40" /><Skel className="h-3 w-12" /></div>)}</div>
      </SkelGroup>
    )
  }
  if (!summary) return null
  const cancel = async () => {
    setBusy(true)
    const r = await api('/api/v5/billing/subscription/cancel', { method: 'POST' })
    if (r.error) toast.error(r.error); else toast.success('Your plan will end at the close of the current period.')
    await load(); setBusy(false)
  }
  let line: string
  if (summary.billingExempt) line = 'Pro through an admin entitlement. No recurring billing.'
  else if (summary.plan === 'pro' && summary.cancelAtPeriodEnd) line = `Pro until ${formatDate(summary.currentPeriodEnd)}. It will not renew.`
  else if (summary.plan === 'pro' && summary.status === 'past_due') line = 'Your last payment did not go through. Pro stays active for a few days while we retry.'
  else if (summary.plan === 'pro') line = summary.recurring ? `Renews on ${formatDate(summary.currentPeriodEnd)}.` : `Pro until ${formatDate(summary.currentPeriodEnd)}. Renew before then to keep Pro.`
  else if (summary.status === 'expired' || summary.status === 'canceled') line = 'Your Pro plan has ended. Upgrade any time to come back.'
  else line = 'You are on the Free plan.'
  return (
    <section className="mt-4 rounded-xl border border-white/10 bg-[#181918] p-4 sm:p-5" aria-label="Subscription">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-semibold text-white">{summary.plan === 'pro' ? 'Seltra Pro' : 'Free'}{summary.billingExempt && <span className="ml-2 rounded-full border border-white/15 px-2 py-0.5 text-[11px] font-normal text-white/60">Billing exempt</span>}</h3>
          <p className="mt-1 text-[13px] text-white/55">{line}</p>
        </div>
        {summary.plan === 'pro' && !summary.billingExempt && !summary.cancelAtPeriodEnd && <Button variant="outline" disabled={busy} className="h-8 rounded-lg border-white/15 bg-transparent text-white hover:bg-white/5" onClick={() => void cancel()}>Cancel plan</Button>}
        {(summary.plan === 'free' || summary.cancelAtPeriodEnd) && !summary.billingExempt && <Button className="h-8 rounded-lg bg-[#1f8f4a] text-white hover:bg-[#187a3e]" onClick={onUpgrade}>{summary.cancelAtPeriodEnd ? 'Keep Pro' : 'Upgrade to Pro'}</Button>}
      </div>
      {summary.payments.length > 0 && (
        <ul className="mt-4 divide-y divide-white/10 border-t border-white/10 text-[13px]">
          {summary.payments.slice(0, 5).map((p) => (
            <li key={p.id} className="flex justify-between py-2"><span className="text-white/70">{p.purpose === 'domain_order' ? 'Domain' : 'Seltra Pro'} · {formatDate(p.paidAt)}</span><span>{p.currency === 'USD' ? '$' : ''}{p.amount}</span></li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface DomainResult { domain: string; status: 'available' | 'unavailable' | 'premium' | 'unsupported' | 'unknown'; currency: string; basePrice: string | null; seltraFee: string | null; total: string | null; renewalPrice: string | null }
interface OwnedDomain { id: string; hostname: string; tenantId: string | null; connection: 'not_connected' | 'setting_up' | 'connected' | 'action_required'; connectionDetail: string | null; expiresAt: string | null; autoRenew: boolean; cardRenew: boolean; renewalPaid: boolean; canRenew: boolean; renewalPrice: string | null; currency: string | null }
interface PendingOrder { id: string; domain: string; status: string; message: string }
interface DomainList { available: boolean; canTransfer: boolean; domains: OwnedDomain[]; pendingOrders: PendingOrder[] }
interface SavedCard { id: string; brand: string | null; last4: string | null; expMonth: number | null; expYear: number | null; isDefault: boolean }
type StoreRef = { id: string; name?: string; slug: string }
const emptyContact = { firstName: '', lastName: '', email: '', phone: '', address1: '', city: '', state: '', country: '', postalCode: '' }
const CONTACT_FIELDS = [['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Email'], ['phone', 'Phone (+233...)'], ['address1', 'Address'], ['city', 'City'], ['state', 'State / region'], ['country', 'Country (2 letters)'], ['postalCode', 'Postal code']] as const
const inputClass = 'h-9 rounded-lg border border-white/10 bg-[#101111] px-3 text-sm text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[#1f8f4a]/50'
type ContactForm = typeof emptyContact
const contactOk = (c: ContactForm) => Object.values(c).every((v) => v.trim()) && /^[A-Za-z]{2}$/.test(c.country.trim()) && /\S+@\S+\.\S+/.test(c.email)

interface TransferQuote { domain: string; transferable: boolean; problems: string[]; currency: string; transferPrice: string | null; seltraFee: string; renewalPrice: string | null; note: string }

/** Transfer-in: check eligibility and price first, then pay only the registrar's charge (Pro has no Seltra fee). */
function TransferDialog({ api, stores, activeStoreId, userEmail, onClose }: { api: BillingApi; stores: StoreRef[]; activeStoreId?: string; userEmail?: string; onClose: () => void }) {
  const [domain, setDomain] = useState('')
  const [authCode, setAuthCode] = useState('')
  const [quote, setQuote] = useState<TransferQuote | null>(null)
  const [contact, setContact] = useState<ContactForm>({ ...emptyContact, email: userEmail ?? '' })
  const [tenantId, setTenantId] = useState(activeStoreId ?? '')
  const [ack, setAck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const check = async () => {
    setBusy(true); setError(''); setQuote(null)
    const r = await api<TransferQuote>('/api/v5/billing/domains/transfer/quote', { method: 'POST', body: JSON.stringify({ domain, authCode }) })
    if (r.error) setError(r.error); else setQuote(r.data)
    setBusy(false)
  }
  const start = async () => {
    setBusy(true); setError('')
    const r = await api<{ checkoutUrl: string | null; orderId: string }>('/api/v5/billing/domains/transfer', { method: 'POST', body: JSON.stringify({ domain, authCode, tenantId: tenantId || undefined, contact, acknowledgeDns: ack }) })
    if (r.error || !r.data) { setError(r.error ?? 'We could not start the transfer.'); setBusy(false); return }
    if (r.data.checkoutUrl) { window.location.assign(r.data.checkoutUrl); return }
    toast.success('Transfer started. Watch your email for approval requests from your current provider.')
    window.dispatchEvent(new CustomEvent('seltra:domains-changed'))
    onClose()
  }
  const price = (v: string | null) => (v === null || !quote ? '' : money(quote.currency, v))

  return (
    <div className="fixed inset-0 z-[110] grid place-items-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Transfer a domain in">
      <div className="w-full max-w-[460px] rounded-2xl border border-white/10 bg-[#1b1c1b] p-5 text-white shadow-2xl">
        <div className="flex items-start justify-between"><h3 className="text-[17px] font-semibold">Transfer a domain in</h3><button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10"><X className="h-4 w-4" /></button></div>
        <p className="mt-1 text-xs text-white/55">Move a domain you already own to Seltra. No Seltra transfer fee on Pro.</p>
        <div className="mt-3 space-y-2">
          <input aria-label="Domain to transfer" placeholder="yourdomain.com" value={domain} onChange={(e) => { setDomain(e.target.value); setQuote(null) }} className={`${inputClass} w-full`} />
          <input aria-label="Transfer code" type="password" autoComplete="off" placeholder="Transfer (authorization) code from your current provider" value={authCode} onChange={(e) => { setAuthCode(e.target.value); setQuote(null) }} className={`${inputClass} w-full`} />
          <p className="text-[11px] text-white/45">Unlock the domain and switch off DNSSEC at your current provider first. We keep the code encrypted and delete it once the transfer is submitted.</p>
        </div>
        {!quote && <div className="mt-3 flex justify-end"><Button disabled={busy || !domain.trim() || !authCode.trim()} className="h-9 rounded-lg bg-[#1f8f4a] text-white hover:bg-[#187a3e]" onClick={() => void check()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Check eligibility'}</Button></div>}
        {quote && !quote.transferable && (
          <ul role="alert" className="mt-3 space-y-1 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-200">{(quote.problems.length ? quote.problems : ['This domain cannot be transferred right now.']).map((m) => <li key={m}>{m}</li>)}</ul>
        )}
        {quote?.transferable && (
          <>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-white/60">Transfer charge (adds a year)</dt><dd>{price(quote.transferPrice)}</dd></div>
              <div className="flex justify-between"><dt className="text-white/60">Seltra transfer fee</dt><dd>{price(quote.seltraFee)}</dd></div>
              <div className="flex justify-between border-t border-white/10 pt-1.5 font-semibold"><dt>Total due today</dt><dd>{price(quote.transferPrice)}</dd></div>
              <div className="flex justify-between text-xs text-white/50"><dt>Renews at</dt><dd>{price(quote.renewalPrice)} / year</dd></div>
            </dl>
            <p className="mt-2 text-[11px] leading-4 text-white/45">{quote.note}</p>
            <label className="mt-3 block text-xs text-white/60">Connect to
              <select value={tenantId} onChange={(e) => setTenantId(e.target.value)} className={`${inputClass} mt-1 w-full`}><option value="">Decide later</option>{stores.map((s) => <option key={s.id} value={s.id}>{s.name ?? s.slug}</option>)}</select>
            </label>
            <p className="mt-3 text-xs text-white/60">Domain owner details</p>
            <div className="mt-1.5 grid grid-cols-2 gap-2">{CONTACT_FIELDS.map(([key, label]) => <input key={key} aria-label={label} placeholder={label} value={contact[key]} maxLength={key === 'country' ? 2 : 120} onChange={(e) => setContact((c) => ({ ...c, [key]: e.target.value }))} className={inputClass} />)}</div>
            <label className="mt-3 flex items-start gap-2 text-[11px] leading-4 text-white/60"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />I understand my domain will use Seltra DNS after the transfer. I have noted any email or other records I need to keep, because they are not copied automatically.</label>
            <div className="mt-4 flex justify-end"><Button disabled={busy || !ack || !contactOk(contact)} className="h-9 rounded-lg bg-[#1f8f4a] text-white hover:bg-[#187a3e]" onClick={() => void start()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : quote.transferPrice === '0.00' ? 'Start transfer' : 'Continue to payment'}</Button></div>
          </>
        )}
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</p>}
      </div>
    </div>
  )
}
const money = (c: string, v: string | null) => (v === null ? '' : `${c === 'USD' ? '$' : `${c} `}${v}`)
const CONNECTION_LABEL: Record<OwnedDomain['connection'], string> = { not_connected: 'Not connected', setting_up: 'Setting up', connected: 'Connected', action_required: 'Action required' }

/** Settings > Domain: search, buy, and connect a custom domain to a project. No DNS or registrar terminology. */
export function CustomDomainsPanel({ api, isPro, stores, activeStoreId, userEmail, onUpgradePro }: { api: BillingApi; isPro: boolean; stores: StoreRef[]; activeStoreId?: string; userEmail?: string; onUpgradePro: () => void }) {
  const [list, setList] = useState<DomainList | null>(null)
  const [listLoaded, setListLoaded] = useState(false)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<DomainResult[] | null>(null)
  const [searchError, setSearchError] = useState('')
  const [selected, setSelected] = useState<DomainResult | null>(null)
  const [contact, setContact] = useState<ContactForm>({ ...emptyContact, email: userEmail ?? '' })
  const [tenantId, setTenantId] = useState(activeStoreId ?? '')
  const [buying, setBuying] = useState(false)
  const [buyError, setBuyError] = useState('')

  const [cards, setCards] = useState<{ available: boolean; methods: SavedCard[] } | null>(null)
  const load = useCallback(async () => {
    const [r, c] = await Promise.all([api<DomainList>('/api/v5/billing/domains'), api<{ available: boolean; methods: SavedCard[] }>('/api/v5/billing/payment-methods')])
    setList(r.data); setCards(c.data); setListLoaded(true)
  }, [api])
  useEffect(() => { void load() }, [load])
  useEffect(() => { const h = () => { void load() }; window.addEventListener('seltra:domains-changed', h); return () => window.removeEventListener('seltra:domains-changed', h) }, [load])
  useEffect(() => { if (!tenantId && activeStoreId) setTenantId(activeStoreId) }, [activeStoreId, tenantId])
  // Keep status fresh while anything is still happening (setting up a connection, a registration, a transfer).
  const busyStates = Boolean(list && (list.pendingOrders.length > 0 || list.domains.some((d) => d.connection === 'setting_up')))
  useEffect(() => {
    if (!busyStates) return
    const timer = setInterval(() => { void load() }, 6000)
    return () => clearInterval(timer)
  }, [busyStates, load])

  const search = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!query.trim()) return
    setSearching(true); setSearchError(''); setResults(null)
    const r = await api<{ results: DomainResult[] }>('/api/v5/billing/domains/search', { method: 'POST', body: JSON.stringify({ query }) })
    if (r.error) setSearchError(r.status === 503 ? 'Domain purchase is not available yet.' : r.error); else setResults(r.data?.results ?? [])
    setSearching(false)
  }

  const contactValid = contactOk(contact)
  const [transferOpen, setTransferOpen] = useState(false)
  const buy = async () => {
    if (!selected) return
    setBuying(true); setBuyError('')
    const r = await api<{ checkoutUrl: string }>('/api/v5/billing/domains/orders', { method: 'POST', body: JSON.stringify({ domain: selected.domain, tenantId: tenantId || undefined, contact }) })
    if (r.error || !r.data?.checkoutUrl) { setBuyError(r.error ?? 'We could not start checkout. You have not been charged.'); setBuying(false); return }
    window.location.assign(r.data.checkoutUrl)
  }

  const renew = async (domain: OwnedDomain) => {
    const r = await api<{ checkoutUrl: string }>(`/api/v5/billing/domains/${domain.id}/renew`, { method: 'POST' })
    if (r.error || !r.data?.checkoutUrl) { toast.error(r.error ?? 'We could not start renewal.'); return }
    window.location.assign(r.data.checkoutUrl)
  }
  const connect = async (domain: OwnedDomain, target: string, confirmReplace = false) => {
    const r = await api(`/api/v5/billing/domains/${domain.id}/connect`, { method: 'POST', body: JSON.stringify({ tenantId: target, confirmReplace }) })
    if (r.error) toast.error(r.error); else toast.success('We are connecting your domain.')
    await load()
  }
  const disconnect = async (domain: OwnedDomain) => {
    const r = await api(`/api/v5/billing/domains/${domain.id}/connection`, { method: 'DELETE' })
    if (r.error) toast.error(r.error); else toast.success('Domain disconnected. You still own it.')
    await load()
  }

  const saveCard = async () => {
    const r = await api<{ checkoutUrl: string }>('/api/v5/billing/payment-methods/setup', { method: 'POST' })
    if (r.error || !r.data?.checkoutUrl) { toast.error(r.error ?? 'We could not start saving your card.'); return }
    window.location.assign(r.data.checkoutUrl)
  }
  const removeCard = async (id: string) => {
    const r = await api(`/api/v5/billing/payment-methods/${id}`, { method: 'DELETE' })
    if (r.error) toast.error(r.error); else toast.success('Card removed. We will not charge it again.')
    await load()
  }
  const toggleCardRenew = async (domain: OwnedDomain) => {
    const r = await api(`/api/v5/billing/domains/${domain.id}/card-renew`, { method: 'POST', body: JSON.stringify({ enabled: !domain.cardRenew }) })
    if (r.error) toast.error(r.error); else toast.success(domain.cardRenew ? 'Card auto-renew is off.' : 'We will renew this domain with your saved card before it expires.')
    await load()
  }

  const input = inputClass

  return (
    <section className="settings-domain-panel pt-4" aria-label="Custom domains">
      <div className="flex flex-col items-start gap-3 lg:flex-row lg:flex-wrap lg:items-start lg:justify-between">
        <div>
          <h3 className="text-sm font-semibold">Custom domains</h3>
          <p className="mt-1 text-sm text-muted-foreground">Buy a domain here and Seltra connects it to your store.</p>
        </div>
        <Button variant="outline" disabled={!isPro || !list?.canTransfer} title={isPro ? 'Move a domain you already own to Seltra' : 'Transfer-in is included with Pro'} onClick={() => setTransferOpen(true)} className="h-10 rounded-full border border-white/15 bg-transparent px-4 text-white hover:bg-white/5 lg:h-8 lg:rounded-lg">Transfer in</Button>
      </div>

      {!isPro ? (
        <div className="mt-4 rounded-lg border border-dashed border-border bg-[#101111] p-6 text-center">
          <p className="text-sm font-medium">Custom domains require the Pro plan.</p>
          <p className="mt-1 text-xs text-muted-foreground">Your Seltra subdomain keeps working either way.</p>
          <Button className="mt-4 h-9 rounded-lg bg-[#1f8f4a] text-white hover:bg-[#187a3e]" onClick={onUpgradePro}>Upgrade to Pro</Button>
        </div>
      ) : list && !list.available ? (
        <div className="mt-4 rounded-lg border border-dashed border-border bg-[#101111] p-6 text-center text-sm text-muted-foreground">Domain purchase is not available yet. Your Seltra subdomain keeps working.</div>
      ) : (
        <>
          <form onSubmit={(e) => void search(e)} className="mt-4 flex gap-2">
            <label className="sr-only" htmlFor="domain-search">Search for a domain</label>
            <input id="domain-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search for a domain, e.g. glowskincare" maxLength={253} className={`${input} min-w-0 flex-1`} />
            <Button type="submit" disabled={searching || !query.trim()} className="h-9 rounded-lg bg-[#1f8f4a] text-white hover:bg-[#187a3e]">{searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Search className="mr-1.5 h-4 w-4" />Search</>}</Button>
          </form>
          {searchError && <p role="alert" className="mt-2 text-xs text-red-300">{searchError}</p>}
          {results && (
            <ul className="mt-3 divide-y divide-white/10 rounded-lg border border-white/10 bg-[#101111]">
              {results.map((r) => (
                <li key={r.domain} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                  <span className="font-mono">{r.domain}</span>
                  {r.status === 'available' ? (
                    <span className="flex items-center gap-3">
                      <span className="text-right"><span className="block font-medium">{money(r.currency, r.total)}</span><span className="block text-[11px] text-white/45">first year · renews {money(r.currency, r.renewalPrice)}/yr</span></span>
                      <Button className="h-8 rounded-lg bg-[#1f8f4a] px-3 text-white hover:bg-[#187a3e]" onClick={() => { setSelected(r); setBuyError('') }}>Select</Button>
                    </span>
                  ) : <span className="text-xs text-white/50">{r.status === 'unavailable' ? 'Taken' : r.status === 'unsupported' ? 'Not supported' : r.status === 'premium' ? 'Premium (not available yet)' : 'Could not check. Try again.'}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {isPro && !listLoaded && (
        <SkelGroup label="Loading your domains" className="mt-4 divide-y divide-white/10 rounded-lg border border-white/10 bg-[#101111]">
          {[0, 1].map((row) => (
            <div key={row} className="flex items-center justify-between gap-3 px-3 py-3.5">
              <div className="space-y-2"><Skel className="h-3.5 w-40" /><Skel className="h-2.5 w-64 max-w-full" /></div>
              <Skel className="h-8 w-20 rounded-lg" />
            </div>
          ))}
        </SkelGroup>
      )}

      {list && list.pendingOrders.length > 0 && (
        <ul className="mt-4 space-y-2">
          {list.pendingOrders.map((o) => <li key={o.id} className="rounded-lg border border-white/10 bg-[#101111] px-3 py-2 text-sm"><span className="font-mono">{o.domain}</span><span className="ml-2 text-white/55">{o.message}</span></li>)}
        </ul>
      )}

      {list && list.domains.length > 0 && (
        <ul className="mt-4 divide-y divide-white/10 rounded-lg border border-white/10 bg-[#101111]" aria-label="Your domains">
          {list.domains.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-sm">
              <div>
                <p className="font-mono">{d.hostname}</p>
                <p className="text-[11px] text-white/45">{CONNECTION_LABEL[d.connection]}{d.expiresAt ? ` · expires ${formatDate(d.expiresAt)}` : ''}{d.renewalPrice && d.currency ? ` · renews ${money(d.currency, d.renewalPrice)}/yr` : ''}{d.renewalPaid ? '' : d.cardRenew ? ' · renews automatically with your saved card' : ' · will not renew unless you renew'}</p>
                {d.connectionDetail && d.connection !== 'connected' && <p className="mt-0.5 text-[11px] text-white/55">{d.connectionDetail}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
              {d.canRenew && <Button className="h-8 rounded-lg bg-[#1f8f4a] px-3 text-white hover:bg-[#187a3e]" onClick={() => void renew(d)}>Renew{d.renewalPrice && d.currency ? ` · ${money(d.currency, d.renewalPrice)}` : ''}</Button>}
              {d.renewalPaid && <span className="text-[11px] text-emerald-300">Renewal paid</span>}
              {cards?.available && d.currency && !d.renewalPaid && (
                <label className="flex items-center gap-1.5 text-[11px] text-white/70">
                  <input type="checkbox" checked={d.cardRenew} disabled={!d.cardRenew && !cards.methods.length} onChange={() => void toggleCardRenew(d)} className="h-3.5 w-3.5 accent-[#1f8f4a]" />
                  Auto-renew with saved card
                </label>
              )}
              {d.tenantId && d.connection === 'action_required' && /already points a website/.test(d.connectionDetail ?? '') && <Button className="h-8 rounded-lg bg-amber-600 px-3 text-white hover:bg-amber-700" onClick={() => void connect(d, d.tenantId as string, true)}>Replace and connect</Button>}
              {d.tenantId ? (
                <Button variant="outline" className="h-8 rounded-lg border-white/15 bg-transparent text-white hover:bg-white/5" onClick={() => void disconnect(d)}>Disconnect</Button>
              ) : (
                <select aria-label={`Connect ${d.hostname} to a store`} defaultValue="" onChange={(e) => { if (e.target.value) void connect(d, e.target.value) }} className={input}>
                  <option value="" disabled>Connect to store…</option>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name ?? s.slug}</option>)}
                </select>
              )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {isPro && cards?.available && (
        <div className="mt-4 rounded-lg border border-white/10 bg-[#101111] px-3 py-3 text-sm" aria-label="Saved card for domain renewals">
          <p className="font-medium">Saved card for renewals</p>
          {cards.methods.length ? (
            <ul className="mt-2 space-y-1.5">
              {cards.methods.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2">
                  <span><span className="capitalize">{m.brand ?? 'Card'}</span> ending {m.last4 ?? '••••'}{m.expMonth && m.expYear ? <span className="text-white/45"> · expires {String(m.expMonth).padStart(2, '0')}/{m.expYear}</span> : null}</span>
                  <Button variant="outline" className="h-8 rounded-lg border-white/15 bg-transparent text-white hover:bg-white/5" onClick={() => void removeCard(m.id)}>Remove</Button>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-xs text-white/55">Save a card and switch on auto-renew for a domain. We charge it about two weeks before expiry and email you if it fails.</p>}
          <p className="mt-2 text-[11px] leading-4 text-white/40">Your card number is entered on our payment provider's secure page. Seltra never sees or stores it.</p>
          <Button className="mt-2 h-8 rounded-lg bg-[#1f8f4a] px-3 text-white hover:bg-[#187a3e]" onClick={() => void saveCard()}>{cards.methods.length ? 'Replace card' : 'Save a card'}</Button>
        </div>
      )}

      {transferOpen && <TransferDialog api={api} stores={stores} activeStoreId={activeStoreId} userEmail={userEmail} onClose={() => setTransferOpen(false)} />}
      {selected && (
        <div className="fixed inset-0 z-[110] grid place-items-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`Buy ${selected.domain}`}>
          <div className="w-full max-w-[440px] rounded-2xl border border-white/10 bg-[#1b1c1b] p-5 text-white shadow-2xl">
            <div className="flex items-start justify-between"><h3 className="text-[17px] font-semibold">Buy {selected.domain}</h3><button type="button" onClick={() => setSelected(null)} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10"><X className="h-4 w-4" /></button></div>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-white/60">Domain, 1 year</dt><dd>{money(selected.currency, selected.basePrice)}</dd></div>
              <div className="flex justify-between"><dt className="text-white/60">Seltra fee</dt><dd>{money(selected.currency, selected.seltraFee)}</dd></div>
              <div className="flex justify-between border-t border-white/10 pt-1.5 font-semibold"><dt>Total due today</dt><dd>{money(selected.currency, selected.total)}</dd></div>
              <div className="flex justify-between text-xs text-white/50"><dt>Renews at</dt><dd>{money(selected.currency, selected.renewalPrice)} / year</dd></div>
            </dl>
            <p className="mt-2 text-[11px] leading-4 text-white/45">Price and availability are checked again at payment. Auto-renew is off, so we will remind you before it expires. Registered domains are not refundable.</p>
            <label className="mt-3 block text-xs text-white/60">Connect to
              <select value={tenantId} onChange={(e) => setTenantId(e.target.value)} className={`${input} mt-1 w-full`}>
                <option value="">Decide later</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name ?? s.slug}</option>)}
              </select>
            </label>
            <p className="mt-3 text-xs text-white/60">Domain owner details (required by registries)</p>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {CONTACT_FIELDS.map(([key, label]) => (
                <input key={key} aria-label={label} placeholder={label} value={contact[key]} maxLength={key === 'country' ? 2 : 120} onChange={(e) => setContact((c) => ({ ...c, [key]: e.target.value }))} className={input} />
              ))}
            </div>
            {buyError && <p role="alert" className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-200">{buyError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" className="h-9 rounded-lg text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setSelected(null)}>Back</Button>
              <Button disabled={buying || !contactValid} className="h-9 rounded-lg bg-[#1f8f4a] text-white hover:bg-[#187a3e]" onClick={() => void buy()}>{buying ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Continue to payment'}</Button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
