// Customer- and merchant-facing transactional emails: invoice, payment receipt, new paid order, payout receipt.
// One quiet, light layout (system font, a big amount, hairline rows, one green action) in the spirit of a modern
// receipt. Table layout and inline styles only, so it renders the same in Gmail, Outlook and Apple Mail.

export type EmailContent = { subject: string; html: string; text: string }

export type LineItem = { name: string; quantity: number; unitPrice?: string | number | null; total?: string | number | null }

const FONT = `-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif`
const INK = '#1d1d1f'
const MUTED = '#6e6e73'
const FAINT = '#86868b'
const LINE = '#e8e8ed'
const BRAND = '#16a34a'
const SELTRA_MARK = 'https://res.cloudinary.com/dfmsaarli/image/upload/ICON_large_ngiv41.png'

export function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** "GHS 1,250.00" */
export function money(currency: string, value: string | number | null | undefined) {
  const amount = Number(value ?? 0)
  const formatted = (Number.isFinite(amount) ? amount : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${currency || 'GHS'} ${formatted}`
}

/** "24 Dec 2026" */
export function shortDate(value: Date | string | null | undefined) {
  if (!value) return ''
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

// ── Building blocks ──────────────────────────────────────────────────────────

function layout(input: { preheader: string; cards: string[]; footerNote: string }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title></title>
</head>
<body style="margin:0;padding:0;background:#f5f5f7;-webkit-font-smoothing:antialiased">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f7">
  <tr><td align="center" style="padding:40px 16px 48px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
      <tr><td align="center" style="padding:0 0 24px">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="vertical-align:middle"><img src="${SELTRA_MARK}" width="26" height="19" alt="" style="display:block;border:0"></td>
          <td style="vertical-align:middle;padding-left:8px;font:600 17px/1 ${FONT};color:${INK};letter-spacing:-0.3px">seltra</td>
        </tr></table>
      </td></tr>
      ${input.cards.map((card) => `<tr><td style="padding:0 0 14px">${card}</td></tr>`).join('')}
      <tr><td align="center" style="padding:18px 12px 0;font:400 12px/1.6 ${FONT};color:${FAINT}">
        ${input.footerNote}
        <p style="margin:14px 0 0">Seltra Company Limited &middot; Accra, Ghana</p>
        <p style="margin:4px 0 0"><a href="https://seltra.co" style="color:${FAINT};text-decoration:underline">seltra.co</a></p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`
}

function card(inner: string) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid ${LINE};border-radius:18px">
    <tr><td style="padding:30px 30px 28px">${inner}</td></tr>
  </table>`
}

function summary(input: { eyebrow: string; amount: string; detail?: string; pill?: { label: string; tone: 'paid' | 'due' | 'info' } }) {
  const tones = { paid: ['#e9f8ef', '#15803d'], due: ['#fff4e5', '#b45309'], info: ['#eef2ff', '#4338ca'] } as const
  const pill = input.pill
    ? `<span style="display:inline-block;margin-top:14px;padding:4px 10px;border-radius:999px;background:${tones[input.pill.tone][0]};color:${tones[input.pill.tone][1]};font:600 12px/1.4 ${FONT}">${escapeHtml(input.pill.label)}</span>`
    : ''
  return `<p style="margin:0;font:400 14px/1.5 ${FONT};color:${MUTED}">${escapeHtml(input.eyebrow)}</p>
    <p style="margin:6px 0 0;font:600 34px/1.15 ${FONT};color:${INK};letter-spacing:-0.8px">${escapeHtml(input.amount)}</p>
    ${input.detail ? `<p style="margin:8px 0 0;font:400 14px/1.5 ${FONT};color:${MUTED}">${input.detail}</p>` : ''}
    ${pill}`
}

function actions(primary?: { label: string; url: string }, secondary?: { label: string; url: string }) {
  if (!primary && !secondary) return ''
  const main = primary
    ? `<td style="border-radius:999px;background:${BRAND}"><a href="${escapeHtml(primary.url)}" style="display:inline-block;padding:12px 22px;font:600 15px/1 ${FONT};color:#ffffff;text-decoration:none;border-radius:999px">${escapeHtml(primary.label)}</a></td>`
    : ''
  const second = secondary
    ? `<td style="padding-left:${primary ? 18 : 0}px"><a href="${escapeHtml(secondary.url)}" style="font:500 15px/1 ${FONT};color:${BRAND};text-decoration:none">${escapeHtml(secondary.label)}</a></td>`
    : ''
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:24px"><tr>${main}${second}</tr></table>`
}

function heading(text: string) {
  return `<p style="margin:0 0 6px;font:600 16px/1.4 ${FONT};color:${INK};letter-spacing:-0.2px">${escapeHtml(text)}</p>`
}

type Row = { label: string; value: string; hint?: string; strong?: boolean; html?: boolean }

/** Label left, value right, hairline between rows; a strong row (the total) gets a heavier rule above it. */
function rows(items: Row[]) {
  const body = items.map((row) => {
    const border = row.strong ? `border-top:1px solid ${INK}` : `border-top:1px solid ${LINE}`
    const weight = row.strong ? 600 : 400
    const value = row.html ? row.value : escapeHtml(row.value)
    return `<tr>
      <td style="${border};padding:12px 12px 12px 0;font:${weight} 14px/1.45 ${FONT};color:${row.strong ? INK : '#3a3a3c'};vertical-align:top">${escapeHtml(row.label)}${row.hint ? `<br><span style="font:400 13px/1.45 ${FONT};color:${FAINT}">${escapeHtml(row.hint)}</span>` : ''}</td>
      <td align="right" style="${border};padding:12px 0;font:${weight} 14px/1.45 ${FONT};color:${INK};white-space:nowrap;vertical-align:top">${value}</td>
    </tr>`
  }).join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px">${body}</table>`
}

function itemRows(items: LineItem[], currency: string): Row[] {
  return items.slice(0, 40).map((item) => {
    const quantity = Number(item.quantity) || 1
    const unit = item.unitPrice != null && item.unitPrice !== '' ? Number(item.unitPrice) : null
    const total = item.total != null && item.total !== '' ? Number(item.total) : unit != null ? unit * quantity : null
    return {
      label: item.name,
      hint: quantity > 1 && unit != null ? `${quantity} × ${money(currency, unit)}` : quantity > 1 ? `Qty ${quantity}` : undefined,
      value: total != null && Number.isFinite(total) ? money(currency, total) : '—',
    }
  })
}

function textBlock(lines: Array<string | false | null | undefined>) {
  return lines.filter((line) => line !== false && line != null).join('\n')
}

// ── Invoice (merchant → customer) ────────────────────────────────────────────

export type InvoiceEmailInput = {
  customerName: string
  storeName: string
  invoiceNumber: string
  currency: string
  subtotal: string | number
  tax: string | number
  discount: string | number
  total: string | number
  status: string
  issuedAt: Date
  dueDate?: Date | null
  items: LineItem[]
  viewUrl: string
  downloadUrl: string
}

export function invoiceEmail(input: InvoiceEmailInput): EmailContent {
  const store = input.storeName || 'your seller'
  const paid = input.status === 'paid'
  const due = input.dueDate ? `Due ${shortDate(input.dueDate)}` : 'Due on receipt'
  const total = money(input.currency, input.total)
  const totals: Row[] = [
    ...itemRows(input.items, input.currency),
    ...(Number(input.tax) ? [{ label: 'Tax', value: money(input.currency, input.tax) }] : []),
    ...(Number(input.discount) ? [{ label: 'Discount', value: `−${money(input.currency, input.discount)}` }] : []),
    { label: paid ? 'Total paid' : 'Total due', value: total, strong: true },
  ]
  const html = layout({
    preheader: `${store} sent you invoice ${input.invoiceNumber} for ${total}.`,
    cards: [
      card(`${summary({
        eyebrow: `Invoice from ${store}`,
        amount: total,
        detail: `${escapeHtml(paid ? 'Paid' : due)} &middot; ${escapeHtml(input.invoiceNumber)}`,
        pill: paid ? { label: 'Paid', tone: 'paid' } : undefined,
      })}${actions({ label: 'View invoice', url: input.viewUrl }, { label: 'Download PDF', url: input.downloadUrl })}`),
      card(`${heading(`Invoice ${input.invoiceNumber}`)}
        <p style="margin:0;font:400 13px/1.5 ${FONT};color:${FAINT}">Billed to ${escapeHtml(input.customerName || 'you')} &middot; Issued ${escapeHtml(shortDate(input.issuedAt))}</p>
        ${rows(totals)}`),
    ],
    footerNote: `Questions about this invoice? Reply to this email to reach ${escapeHtml(store)}.<br>Sent by Seltra on behalf of ${escapeHtml(store)}.`,
  })
  const text = textBlock([
    `Invoice ${input.invoiceNumber} from ${store}`,
    `${paid ? 'Total paid' : 'Total due'}: ${total}`,
    paid ? 'Status: Paid' : due,
    '',
    ...input.items.map((item) => `${item.quantity} x ${item.name}`),
    '',
    `View invoice: ${input.viewUrl}`,
    `Download PDF: ${input.downloadUrl}`,
    '',
    `Reply to this email to reach ${store}.`,
  ])
  return { subject: `Invoice ${input.invoiceNumber} from ${store}: ${total}`, html, text }
}

// ── Orders ───────────────────────────────────────────────────────────────────

export type OrderEmailInput = {
  to: string
  storeName: string
  customerName?: string | null
  amount: string
  currency: string
  reference?: string | null
  items: Array<{ name: string; quantity: number; price?: string }>
  deliveryFee?: string | null
  paidAt?: Date | null
  storeUrl?: string | null
}

function orderTotals(input: OrderEmailInput, totalLabel: string): Row[] {
  return [
    ...itemRows(input.items.map((item) => ({ name: item.name, quantity: item.quantity, unitPrice: item.price })), input.currency),
    ...(input.deliveryFee && Number(input.deliveryFee) > 0 ? [{ label: 'Delivery', value: money(input.currency, input.deliveryFee) }] : []),
    { label: totalLabel, value: money(input.currency, input.amount), strong: true },
  ]
}

/** The customer's receipt once their payment is confirmed. */
export function orderReceiptEmail(input: OrderEmailInput): EmailContent {
  const total = money(input.currency, input.amount)
  const paidOn = shortDate(input.paidAt ?? new Date())
  const html = layout({
    preheader: `Your payment of ${total} to ${input.storeName} was received.`,
    cards: [
      card(`${summary({
        eyebrow: `Receipt from ${input.storeName}`,
        amount: total,
        detail: `Paid ${escapeHtml(paidOn)}`,
        pill: { label: 'Payment received', tone: 'paid' },
      })}
      <p style="margin:18px 0 0;font:400 14px/1.6 ${FONT};color:#3a3a3c">Hi ${escapeHtml(input.customerName || 'there')}, thank you for your order. ${escapeHtml(input.storeName)} is preparing it and will contact you about delivery.</p>
      ${input.storeUrl ? actions({ label: `Visit ${input.storeName}`, url: input.storeUrl }) : ''}`),
      card(`${heading('Order summary')}
        ${input.reference ? `<p style="margin:0;font:400 13px/1.5 ${FONT};color:${FAINT}">Reference ${escapeHtml(input.reference)}</p>` : ''}
        ${rows(orderTotals(input, 'Amount paid'))}`),
    ],
    footerNote: `Keep this email as your receipt. Questions about your order? Reply to reach ${escapeHtml(input.storeName)}.<br>Checkout and receipt by Seltra.`,
  })
  const text = textBlock([
    `Receipt from ${input.storeName}`,
    `Amount paid: ${total} on ${paidOn}`,
    input.reference && `Reference: ${input.reference}`,
    '',
    ...input.items.map((item) => `${item.quantity} x ${item.name}${item.price ? ` (${money(input.currency, item.price)})` : ''}`),
    input.deliveryFee && Number(input.deliveryFee) > 0 && `Delivery: ${money(input.currency, input.deliveryFee)}`,
    '',
    `${input.storeName} will contact you about delivery.`,
    input.storeUrl && `Visit the store: ${input.storeUrl}`,
  ])
  return { subject: `Your receipt from ${input.storeName}: ${total}`, html, text }
}

export type NewOrderEmailInput = OrderEmailInput & {
  dashboardUrl: string
  customerEmail?: string | null
  customerPhone?: string | null
  deliveryAddress?: string | null
}

/** The merchant's alert for a newly paid order. */
export function newOrderEmail(input: NewOrderEmailInput): EmailContent {
  const total = money(input.currency, input.amount)
  const customer = input.customerName || input.customerEmail || 'A customer'
  const contact: Row[] = [
    { label: 'Name', value: input.customerName || '—' },
    ...(input.customerEmail ? [{ label: 'Email', value: `<a href="mailto:${escapeHtml(input.customerEmail)}" style="color:${BRAND};text-decoration:none">${escapeHtml(input.customerEmail)}</a>`, html: true }] : []),
    ...(input.customerPhone ? [{ label: 'Phone', value: `<a href="tel:${escapeHtml(input.customerPhone.replace(/\s+/g, ''))}" style="color:${BRAND};text-decoration:none">${escapeHtml(input.customerPhone)}</a>`, html: true }] : []),
    ...(input.deliveryAddress ? [{ label: 'Deliver to', value: input.deliveryAddress }] : []),
  ]
  const html = layout({
    preheader: `${customer} paid ${total}. Open the order to fulfil it.`,
    cards: [
      card(`${summary({
        eyebrow: `New paid order · ${input.storeName}`,
        amount: total,
        detail: `${escapeHtml(customer)} paid ${escapeHtml(shortDate(input.paidAt ?? new Date()))}`,
        pill: { label: 'Ready to fulfil', tone: 'info' },
      })}${actions({ label: 'Open order', url: input.dashboardUrl })}`),
      card(`${heading('Items')}
        ${input.reference ? `<p style="margin:0;font:400 13px/1.5 ${FONT};color:${FAINT}">Reference ${escapeHtml(input.reference)}</p>` : ''}
        ${rows(orderTotals(input, 'Total'))}`),
      card(`${heading('Customer')}${rows(contact)}`),
    ],
    footerNote: 'You are receiving this because you own this store on Seltra.',
  })
  const text = textBlock([
    `New paid order on ${input.storeName}: ${total}`,
    `Customer: ${customer}`,
    input.customerEmail && `Email: ${input.customerEmail}`,
    input.customerPhone && `Phone: ${input.customerPhone}`,
    input.deliveryAddress && `Deliver to: ${input.deliveryAddress}`,
    input.reference && `Reference: ${input.reference}`,
    '',
    ...input.items.map((item) => `${item.quantity} x ${item.name}`),
    '',
    `Open the order: ${input.dashboardUrl}`,
  ])
  return { subject: `New paid order on ${input.storeName}: ${total}`, html, text }
}

// ── Payout (Seltra → merchant) ───────────────────────────────────────────────

export type PayoutEmailInput = {
  merchantName?: string | null
  storeName: string
  amount: string
  currency: string
  account: string
  provider?: string | null
  reference: string
  sentAt?: Date | null
}

export function payoutReceiptEmail(input: PayoutEmailInput): EmailContent {
  const total = money(input.currency, input.amount)
  const sentOn = shortDate(input.sentAt ?? new Date())
  const destination = [input.provider, input.account].filter(Boolean).join(' · ')
  const html = layout({
    preheader: `${total} is on its way to ${destination || 'your account'}.`,
    cards: [
      card(`${summary({
        eyebrow: `Payout from Seltra · ${input.storeName}`,
        amount: total,
        detail: `Sent ${escapeHtml(sentOn)}${destination ? ` to ${escapeHtml(destination)}` : ''}`,
        pill: { label: 'Sent', tone: 'paid' },
      })}
      <p style="margin:18px 0 0;font:400 14px/1.6 ${FONT};color:#3a3a3c">Hi ${escapeHtml(input.merchantName || 'there')}, your payout has been sent. It usually arrives within minutes.</p>`),
      card(`${heading('Payout details')}${rows([
        { label: 'Amount', value: total },
        ...(input.provider ? [{ label: 'Provider', value: input.provider }] : []),
        { label: 'Account', value: input.account },
        { label: 'Reference', value: input.reference },
      ])}`),
    ],
    footerNote: 'Keep this email for your records. Questions? Reply to reach Seltra support.',
  })
  const text = textBlock([
    `Payout from Seltra (${input.storeName}): ${total}`,
    `Sent ${sentOn}${destination ? ` to ${destination}` : ''}`,
    `Reference: ${input.reference}`,
  ])
  return { subject: `Payout sent: ${total}`, html, text }
}
