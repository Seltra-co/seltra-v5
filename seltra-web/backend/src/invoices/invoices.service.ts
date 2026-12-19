import { BadGatewayException, BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { publicDocumentOrigin } from '../common/public-urls'
import { JwtService } from '@nestjs/jwt'
import { randomUUID } from 'crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { createWithFreeNumber } from './invoice-number'
import { ResendService } from '../resend/resend.service'
import { TenantEventsService } from '../internal-ops/events/tenant-events.service'
import { AgentEventsService } from '../agent/agent-events.service'

type InvoiceItemInput = { description: string; quantity: number; unitPrice: string | number }

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatMoney(value: Prisma.Decimal | string | number, currency: string) {
  return `${currency} ${Number(value).toFixed(2)}`
}

/** A customer opens their invoice without signing in, so the address carries the unguessable id, never the number. */
export const invoiceDocumentPath = (id: string) => `/api/v5/invoices/${id}/pdf`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

function percent(value: string | number | undefined, label: string) {
  const rate = Number(value ?? 0)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new BadRequestException(`${label} must be a percentage between 0 and 100`)
  return rate
}

/**
 * Tax and discount are percentages. The discount comes off the subtotal first and tax is charged on what remains,
 * as on a till receipt. The invoice stores the resulting amounts, so every document shows money, not rates.
 */
export function invoiceTotals(items: InvoiceItemInput[], taxRate?: string | number, discountRate?: string | number) {
  const subtotal = round2(items.reduce((sum, item) => sum + Number(item.unitPrice) * Number(item.quantity), 0))
  const discount = round2(subtotal * percent(discountRate, 'Discount') / 100)
  const tax = round2((subtotal - discount) * percent(taxRate, 'Tax') / 100)
  return { subtotal, discount, tax, total: round2(Math.max(0, subtotal - discount + tax)) }
}

const SELTRA_LOGO = 'https://res.cloudinary.com/dfmsaarli/image/upload/e_trim/seltra_logo_1_wdtlfv.png'

@Injectable()
export class InvoicesService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly resend: ResendService,
    private readonly tenantEvents: TenantEventsService,
    private readonly agentEvents: AgentEventsService,
  ) {}

  async list(authorization?: string, tenantId?: string, pageInput = 1, perPageInput = 10) {
    const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
    const page = Math.max(1, pageInput)
    const perPage = Math.min(50, Math.max(1, perPageInput))
    const where = { tenantId: resolvedTenantId }
    const [rows, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: { items: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      prisma.invoice.count({ where }),
    ])
    return { data: rows, total, page, perPage }
  }

  async create(authorization: string | undefined, body: {
    tenantId?: string
    customerName: string
    customerEmail: string
    dueDate?: string
    tax?: string | number
    discount?: string | number
    items: InvoiceItemInput[]
  }, options?: { id?: string }) {
    const tenantId = await this.resolveTenantId(authorization, body.tenantId)
    // Only the server passes an id (the confirm step of an assistant request), so confirming twice finds the first invoice.
    if (options?.id) {
      const existing = await prisma.invoice.findUnique({ where: { id: options.id }, include: { items: true } })
      if (existing) {
        if (existing.tenantId !== tenantId) throw new NotFoundException('Invoice not found')
        return existing
      }
    }
    if (!body.customerName?.trim()) throw new BadRequestException('Customer name is required')
    if (!body.customerEmail?.trim()) throw new BadRequestException('Customer email is required')
    const items = (body.items || []).filter((item) => item.description && Number(item.quantity) > 0)
    if (items.length === 0) throw new BadRequestException('At least one invoice item is required')
    const { subtotal, tax, discount, total } = invoiceTotals(items, body.tax, body.discount)

    const id = options?.id ?? randomUUID()
    const data = (number: string): Prisma.InvoiceUncheckedCreateInput => ({
        id,
        tenantId,
        number,
        customerName: body.customerName,
        customerEmail: body.customerEmail,
        subtotal: new Prisma.Decimal(subtotal),
        tax: new Prisma.Decimal(tax),
        discount: new Prisma.Decimal(discount),
        total: new Prisma.Decimal(total),
        dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
        pdfUrl: invoiceDocumentPath(id),
        items: {
          create: items.map((item) => ({
            description: item.description,
            quantity: Number(item.quantity),
            unitPrice: new Prisma.Decimal(item.unitPrice),
            total: new Prisma.Decimal(Number(item.unitPrice) * Number(item.quantity)),
          })),
        },
    })

    let number = ''
    const invoice = await createWithFreeNumber(
      tenantId,
      (free) => { number = free; return prisma.invoice.create({ data: data(free), include: { items: true } }) },
      async () => {
        const first = await prisma.invoice.findUnique({ where: { id }, include: { items: true } })
        if (first && first.tenantId !== tenantId) throw new NotFoundException('Invoice not found')
        return first
      },
    )

    void this.tenantEvents.recordForTenant(tenantId, 'invoice_created', { invoiceId: invoice.id, number, total: total.toFixed(2), customerEmail: body.customerEmail })
    void this.agentEvents.emit({ tenantId, agent: 'InvoiceAgent', type: 'invoice.created', action: 'CREATE_INVOICE', payload: { invoiceId: invoice.id, number } as object }).catch(() => null)
    return invoice
  }

  /**
   * Emails an invoice once. The send is claimed in the database before the email goes out, so a double click, a
   * second tab or a retried request finds it already claimed and answers `alreadySent` instead of emailing the
   * customer again. If the email is not accepted the claim is released, so the merchant can try again.
   */
  async send(authorization: string | undefined, invoiceId: string, tenantId?: string) {
    const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
    const invoice = await prisma.invoice.findFirst({
      where: { OR: [{ id: invoiceId }, { number: invoiceId }], tenantId: resolvedTenantId },
      include: { items: true, tenant: { select: { name: true, owner: { select: { email: true } } } } },
    })
    if (!invoice) throw new NotFoundException('Invoice not found')
    const { tenant, ...record } = invoice
    if (invoice.sentAt) return { ...record, alreadySent: true }

    const claimedAt = new Date()
    const sentStatus = invoice.status === 'draft' ? 'sent' : invoice.status
    const claim = await prisma.invoice.updateMany({ where: { id: invoice.id, sentAt: null }, data: { sentAt: claimedAt, status: sentStatus } })
    if (claim.count === 0) {
      const current = await prisma.invoice.findUnique({ where: { id: invoice.id }, include: { items: true } })
      return { ...(current ?? record), alreadySent: true }
    }

    const origin = publicDocumentOrigin()
    try {
      await this.resend.sendInvoice({
        to: invoice.customerEmail,
        replyTo: tenant.owner?.email,
        customerName: invoice.customerName,
        storeName: tenant.name,
        invoiceNumber: invoice.number,
        currency: invoice.currency,
        subtotal: invoice.subtotal.toString(),
        tax: invoice.tax.toString(),
        discount: invoice.discount.toString(),
        total: invoice.total.toString(),
        status: sentStatus,
        issuedAt: invoice.createdAt,
        dueDate: invoice.dueDate,
        items: invoice.items.map((item) => ({ name: item.description, quantity: item.quantity, unitPrice: item.unitPrice.toString(), total: item.total.toString() })),
        viewUrl: `${origin}${invoiceDocumentPath(invoice.id)}`,
        downloadUrl: `${origin}${invoiceDocumentPath(invoice.id)}?print=1`,
      })
    } catch (error) {
      // Release only this claim, and put back "draft" only if nothing else changed the status meanwhile.
      await prisma.invoice.updateMany({ where: { id: invoice.id, sentAt: claimedAt, status: sentStatus }, data: { sentAt: null, status: invoice.status } })
      await prisma.invoice.updateMany({ where: { id: invoice.id, sentAt: claimedAt }, data: { sentAt: null } })
      console.error(JSON.stringify({ level: 'error', event: 'invoice_send_failed', invoiceId: invoice.id, error: error instanceof Error ? error.message : String(error) }))
      throw new BadGatewayException('The invoice email could not be sent. Please try again.')
    }

    const updated = await prisma.invoice.findUnique({ where: { id: invoice.id }, include: { items: true } })
    void this.tenantEvents.recordForTenant(resolvedTenantId, 'invoice_sent', { invoiceId: invoice.id, number: invoice.number, customerEmail: invoice.customerEmail })
    return { ...(updated ?? { ...record, sentAt: claimedAt, status: sentStatus }), alreadySent: false }
  }

  /** Removes an invoice whatever its state: unsent, sent or paid. Its number is not handed out again. */
  async remove(authorization: string | undefined, invoiceId: string, tenantId?: string) {
    const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
    const invoice = await prisma.invoice.findFirst({ where: { OR: [{ id: invoiceId }, { number: invoiceId }], tenantId: resolvedTenantId }, select: { id: true, number: true, status: true, total: true, customerEmail: true } })
    // Deleting twice is fine: the second finds nothing to delete and says so the same way.
    if (!invoice) throw new NotFoundException('Invoice not found')
    await prisma.invoice.deleteMany({ where: { id: invoice.id, tenantId: resolvedTenantId } })
    void this.agentEvents.emit({ tenantId: resolvedTenantId, agent: 'InvoiceAgent', type: 'invoice.deleted', action: 'DELETE_INVOICE', payload: { invoiceId: invoice.id, number: invoice.number, status: invoice.status, total: invoice.total.toString() } as object }).catch(() => null)
    return { deleted: true, id: invoice.id, number: invoice.number }
  }

  async markPaid(authorization: string | undefined, invoiceId: string, tenantId?: string) {
    const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
    const invoice = await prisma.invoice.findFirst({ where: { OR: [{ id: invoiceId }, { number: invoiceId }], tenantId: resolvedTenantId } })
    if (!invoice) throw new NotFoundException('Invoice not found')
    const updated = await prisma.invoice.update({ where: { id: invoice.id }, data: { status: 'paid', paidAt: new Date() }, include: { items: true } })
    void this.tenantEvents.recordForTenant(resolvedTenantId, 'invoice_paid', { invoiceId: invoice.id, number: invoice.number, total: invoice.total.toString() })
    return updated
  }

  async renderDocument(invoiceId: string, nonce: string) {
    // Numbers repeat from store to store, so only the id can name one invoice.
    const invoice = UUID.test(invoiceId) ? await prisma.invoice.findUnique({ where: { id: invoiceId }, include: { items: true, tenant: true } }) : null
    if (!invoice) throw new NotFoundException('Invoice not found')
    const paid = invoice.status === 'paid'
    const statusLabel = paid ? 'Paid' : invoice.status === 'draft' ? 'Draft' : 'Due'
    const dateOf = (value: Date) => value.toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
    const rows = invoice.items.map((item) => `
          <tr>
            <td data-label="Item">${escapeHtml(item.description)}</td>
            <td data-label="Qty" class="num">${item.quantity}</td>
            <td data-label="Unit price" class="num">${formatMoney(item.unitPrice, invoice.currency)}</td>
            <td data-label="Amount" class="num">${formatMoney(item.total, invoice.currency)}</td>
          </tr>`).join('')
    const due = invoice.dueDate ? dateOf(invoice.dueDate) : 'On receipt'
    const created = dateOf(invoice.createdAt)
    const store = invoice.tenant
    const contact = [store.contactPhone, [store.city, store.country].filter(Boolean).join(', ')].filter(Boolean).map((line) => escapeHtml(line)).join(' &middot; ')
    const note = paid
      ? `Paid${invoice.paidAt ? ` on ${dateOf(invoice.paidAt)}` : ''}. Thank you for your business.`
      : `Thank you for your business. Please include invoice ${escapeHtml(invoice.number)} with your payment reference.`
    const adjustments = [
      Number(invoice.tax) ? `<div><span>Tax</span><span>${formatMoney(invoice.tax, invoice.currency)}</span></div>` : '',
      Number(invoice.discount) ? `<div><span>Discount</span><span>&minus;${formatMoney(invoice.discount, invoice.currency)}</span></div>` : '',
    ].join('')
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(invoice.number)} &middot; ${escapeHtml(store.name)}</title>
  <style>
    @page { size: A4; margin: 16mm; }
    :root { color-scheme: light; --ink:#1d1d1f; --muted:#6e6e73; --faint:#86868b; --line:#e8e8ed; --bg:#f5f5f7; --brand:#16a34a; }
    * { box-sizing: border-box; }
    body { margin:0; background:var(--bg); color:var(--ink); font: 15px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing:antialiased; }
    .toolbar { position:sticky; top:0; z-index:2; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 20px; background:rgba(245,245,247,.8); backdrop-filter:saturate(180%) blur(20px); -webkit-backdrop-filter:saturate(180%) blur(20px); border-bottom:1px solid rgba(0,0,0,.06); }
    .toolbar span { font-size:13px; color:var(--muted); }
    button { border:0; border-radius:999px; background:var(--ink); color:#fff; padding:9px 18px; font-family:inherit; font-size:14px; font-weight:600; line-height:1; cursor:pointer; transition:transform .15s ease, background .15s ease; }
    button:hover { background:#000; }
    button:active { transform:scale(.97); }
    .sheet { width:min(820px, calc(100vw - 24px)); margin:28px auto 48px; background:#fff; border-radius:24px; box-shadow:0 1px 2px rgba(0,0,0,.04), 0 20px 60px rgba(0,0,0,.06); padding:52px 56px 44px; }
    .top { display:flex; justify-content:space-between; gap:24px; align-items:flex-start; }
    .store { font-size:20px; font-weight:600; letter-spacing:-.3px; }
    .contact { margin-top:4px; color:var(--muted); font-size:13px; }
    .title { text-align:right; }
    .title h1 { margin:0; font-size:34px; font-weight:600; letter-spacing:-.8px; line-height:1.1; }
    .title .number { margin-top:4px; color:var(--muted); font-size:14px; font-variant-numeric:tabular-nums; }
    .pill { display:inline-block; margin-top:12px; padding:4px 11px; border-radius:999px; font-size:12px; font-weight:600; }
    .pill.paid { background:#e9f8ef; color:#15803d; }
    .pill.due { background:#fff4e5; color:#b45309; }
    .pill.draft { background:#f2f2f7; color:var(--muted); }
    .amount { margin:40px 0 0; padding:28px 0; border-top:1px solid var(--line); border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:flex-end; gap:24px; }
    .amount .label { color:var(--muted); font-size:14px; }
    .amount .value { margin-top:4px; font-size:40px; font-weight:600; letter-spacing:-1px; line-height:1.1; font-variant-numeric:tabular-nums; }
    .amount .when { color:var(--muted); font-size:14px; text-align:right; }
    .meta { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:24px; margin:28px 0 36px; }
    .meta .label { color:var(--faint); font-size:12px; font-weight:500; }
    .meta .value { margin-top:4px; font-weight:500; word-break:break-word; }
    .meta .sub { color:var(--muted); font-weight:400; font-size:14px; }
    table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums; }
    th { color:var(--faint); font-size:12px; font-weight:500; text-align:left; padding:0 0 10px; border-bottom:1px solid var(--line); }
    td { padding:16px 0; border-bottom:1px solid var(--line); vertical-align:top; }
    th + th, td + td { padding-left:16px; }
    .num { text-align:right; white-space:nowrap; }
    .totals { margin-left:auto; width:min(340px,100%); padding-top:18px; font-variant-numeric:tabular-nums; }
    .totals div { display:flex; justify-content:space-between; gap:20px; padding:6px 0; color:var(--muted); }
    .totals .grand { margin-top:10px; padding-top:14px; border-top:1px solid var(--ink); color:var(--ink); font-size:18px; font-weight:600; }
    .note { margin-top:36px; border-radius:14px; padding:16px 18px; background:#f2fbf5; color:#166534; font-size:14px; }
    .foot { margin-top:40px; display:flex; align-items:center; justify-content:center; gap:8px; color:var(--faint); font-size:12px; }
    .foot img { height:14px; width:auto; opacity:.9; }
    @media (max-width: 700px) {
      .sheet { padding:28px 22px; border-radius:20px; }
      .top { flex-direction:column; }
      .title { text-align:left; }
      .amount { flex-direction:column; align-items:flex-start; }
      .amount .when { text-align:left; }
      .meta { grid-template-columns:1fr; gap:16px; }
      thead { display:none; }
      tr { display:block; padding:10px 0; border-bottom:1px solid var(--line); }
      td { display:flex; justify-content:space-between; gap:20px; border:0; padding:5px 0; text-align:right; word-break:break-word; }
      th + th, td + td { padding-left:0; }
      td::before { content:attr(data-label); color:var(--faint); text-align:left; }
    }
    @media print {
      body { background:#fff; }
      .toolbar { display:none; }
      .sheet { width:100%; margin:0; padding:0; border-radius:0; box-shadow:none; }
      tr, .totals, .note, .amount { break-inside:avoid; }
      .pill, .note { print-color-adjust:exact; -webkit-print-color-adjust:exact; }
    }
  </style>
</head>
<body>
  <div class="toolbar"><span>Invoice ${escapeHtml(invoice.number)}</span><button type="button" id="print">Download PDF</button></div>
  <main class="sheet">
    <section class="top">
      <div>
        <div class="store">${escapeHtml(store.name)}</div>
        ${contact ? `<div class="contact">${contact}</div>` : ''}
      </div>
      <div class="title">
        <h1>Invoice</h1>
        <div class="number">${escapeHtml(invoice.number)}</div>
        <span class="pill ${paid ? 'paid' : invoice.status === 'draft' ? 'draft' : 'due'}">${statusLabel}</span>
      </div>
    </section>
    <section class="amount">
      <div>
        <div class="label">${paid ? 'Amount paid' : 'Amount due'}</div>
        <div class="value">${formatMoney(invoice.total, invoice.currency)}</div>
      </div>
      <div class="when">${paid ? (invoice.paidAt ? `Paid ${dateOf(invoice.paidAt)}` : 'Paid') : invoice.dueDate ? `Due ${due}` : 'Due on receipt'}</div>
    </section>
    <section class="meta">
      <div><div class="label">Billed to</div><div class="value">${escapeHtml(invoice.customerName)}<br><span class="sub">${escapeHtml(invoice.customerEmail)}</span></div></div>
      <div><div class="label">Issued</div><div class="value">${created}</div></div>
      <div><div class="label">Due</div><div class="value">${due}</div></div>
    </section>
    <table>
      <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="totals">
      <div><span>Subtotal</span><span>${formatMoney(invoice.subtotal, invoice.currency)}</span></div>
      ${adjustments}
      <div class="grand"><span>Total</span><span>${formatMoney(invoice.total, invoice.currency)}</span></div>
    </div>
    <div class="note">${note}</div>
    <div class="foot"><img src="${SELTRA_LOGO}" alt="Seltra"><span>Issued by ${escapeHtml(store.name)} with Seltra</span></div>
  </main>
  <script nonce="${nonce}">
    document.getElementById('print').addEventListener('click', function () { window.print() })
    if (new URLSearchParams(window.location.search).get('print') === '1') window.addEventListener('load', function () { setTimeout(function () { window.print() }, 300) })
  </script>
</body>
</html>`
  }

  private async resolveTenantId(authorization?: string, requestedTenantId?: string) {
    const userId = await this.userIdFromAuth(authorization)
    if (requestedTenantId) {
      const tenant = await prisma.tenant.findFirst({ where: { id: requestedTenantId, ownerId: userId }, select: { id: true } })
      if (!tenant) throw new NotFoundException('Store not found')
      return tenant.id
    }
    const tenant = await prisma.tenant.findFirst({ where: { ownerId: userId }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
    if (!tenant) throw new NotFoundException('No store found for this merchant')
    return tenant.id
  }

  private async userIdFromAuth(authorization?: string) {
    const token = authorization?.replace(/^Bearer\s+/i, '')
    if (!token) throw new UnauthorizedException('Missing bearer token')
    try {
      const payload = await this.jwtService.verifyAsync<{ sub: string }>(token, { secret: process.env.JWT_SECRET || 'change-me' })
      return payload.sub
    } catch {
      throw new UnauthorizedException('Invalid bearer token')
    }
  }
}
