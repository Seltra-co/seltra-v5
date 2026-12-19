// //seltra/backend/src/payment/payment.service.ts
// import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
// import { JwtService } from '@nestjs/jwt'
// import { Prisma } from '@prisma/client'
// import { createHmac, randomBytes } from 'crypto'
// import { prisma } from '../db'
// import { PaystackService } from './paystack.service'

// type CheckoutItem = {
//   productId?: string
//   product?: { id?: string; name?: string; price?: string | number }
//   name?: string
//   quantity: number
//   price?: string | number
// }

// type CustomerDetails = {
//   customerPhone?: string
//   shippingAddress?: string
//   shippingCity?: string
//   shippingCountry?: string
//   marketingOptIn?: boolean
// }

// type WebhookPayload = {
//   event?: string
//   data?: {
//     reference?: string
//     status?: string
//     amount?: number
//     currency?: string
//     customer?: { email?: string; first_name?: string; last_name?: string }
//     metadata?: {
//       tenantId?: string
//       tenantSlug?: string
//       customerName?: string
//       customerPhone?: string
//       shippingAddress?: string
//       shippingCity?: string
//       shippingCountry?: string
//       marketingOptIn?: boolean
//       items?: CheckoutItem[]
//       cart?: CheckoutItem[]
//     }
//   }
// }

// type WebhookMetadata = NonNullable<NonNullable<WebhookPayload['data']>['metadata']>

// export type { WebhookPayload }

// @Injectable()
// export class PaymentService {
//   constructor(
//     private readonly paystackService: PaystackService,
//     private readonly jwtService: JwtService,
//   ) {}

//   generateReference(tenantSlug: string) {
//     const random = randomBytes(4).toString('hex')
//     return `seltra_${tenantSlug}_${Date.now()}_${random}`
//   }

//   parseReference(ref: string): { tenantSlug: string } | null {
//     const parts = ref.split('_')
//     if (parts.length < 4 || parts[0] !== 'seltra' || !parts[1] || !parts[2]) return null
//     return { tenantSlug: parts[1] }
//   }

//   async initializePayment(
//     tenantId: string,
//     items: CheckoutItem[],
//     customerEmail: string,
//     customerName?: string,
//     customerDetails: CustomerDetails = {},
//     callbackUrl?: string,
//   ) {
//     const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
//     if (!tenant) throw new NotFoundException('Store not found')

//     const normalizedItems = this.normalizeItems(items)
//     const totalAmount = normalizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
//     const reference = this.generateReference(tenant.slug)
//     const currency = 'GHS'
//     const authorization = await this.paystackService.initializeTransaction({
//       email: customerEmail,
//       amount: Math.round(totalAmount * 100),
//       currency,
//       reference,
//       callback_url: callbackUrl,
//       metadata: {
//         tenantId,
//         tenantSlug: tenant.slug,
//         customerName,
//         ...customerDetails,
//         items: normalizedItems,
//       },
//     })

//     const customer = await this.upsertCustomer(tenantId, customerEmail, customerName, customerDetails)

//     const order = await prisma.order.create({
//       data: {
//         tenantId,
//         customerId: customer.id,
//         customerEmail,
//         customerName: customerName || '',
//         customerPhone: customerDetails.customerPhone,
//         shippingAddress: customerDetails.shippingAddress,
//         shippingCity: customerDetails.shippingCity,
//         shippingCountry: customerDetails.shippingCountry,
//         marketingOptIn: Boolean(customerDetails.marketingOptIn),
//         totalAmount,
//         currency,
//         status: 'pending',
//         paystackRef: reference,
//         items: normalizedItems as unknown as Prisma.InputJsonValue,
//       },
//     })

//     return {
//       authorization_url: authorization.authorization_url,
//       authorizationUrl: authorization.authorization_url,
//       reference,
//       orderId: order.id,
//     }
//   }

//   async handleWebhook(payload: WebhookPayload, paystackSignature?: string) {
//     this.verifyWebhookSignature(payload, paystackSignature)

//     const event = payload.event || ''
//     const reference = payload.data?.reference
//     if (!reference) return { received: true }

//     const parsed = this.parseReference(reference)
//     const grossAmount = new Prisma.Decimal((payload.data?.amount || 0) / 100)
//     const existing = await prisma.paystackEvent.upsert({
//       where: { reference },
//       update: { rawPayload: payload as Prisma.InputJsonValue },
//       create: {
//         reference,
//         event,
//         tenantSlug: parsed?.tenantSlug || payload.data?.metadata?.tenantSlug,
//         tenantId: payload.data?.metadata?.tenantId,
//         amount: grossAmount,
//         currency: payload.data?.currency || 'GHS',
//         customerEmail: payload.data?.customer?.email,
//         customerName: payload.data?.metadata?.customerName || this.customerNameFromPayload(payload),
//         rawPayload: payload as Prisma.InputJsonValue,
//       },
//     })

//     if (existing.processed) return { received: true }

//     if (event === 'charge.success' && payload.data?.status === 'success') {
//       const tenant = await prisma.tenant.findFirst({
//         where: {
//           OR: [
//             { slug: parsed?.tenantSlug || '' },
//             { id: payload.data.metadata?.tenantId || '' },
//           ],
//         },
//       })
//       if (!tenant) throw new NotFoundException('Tenant for Paystack reference not found')

//       const items = this.normalizeItems(payload.data.metadata?.items || payload.data.metadata?.cart || [])
//       const existingOrder = await prisma.order.findFirst({ where: { paymentRef: reference } })
//       const customerEmail = payload.data.customer?.email || existingOrder?.customerEmail || ''
//       const customerName = payload.data.metadata?.customerName || this.customerNameFromPayload(payload)
//       const customerDetails = this.customerDetailsFromMetadata(payload.data.metadata)
//       const customer = customerEmail
//         ? await this.upsertCustomer(tenant.id, customerEmail, customerName, customerDetails)
//         : null
//       const order = existingOrder
//         ? await prisma.order.update({
//             where: { id: existingOrder.id },
//             data: {
//               customerId: customer?.id ?? existingOrder.customerId,
//               status: existingOrder.merchantAmount ? existingOrder.status : 'pending',
//               totalAmount: grossAmount,
//               currency: payload.data.currency || 'GHS',
//               customerEmail,
//               customerName,
//               customerPhone: customerDetails.customerPhone,
//               shippingAddress: customerDetails.shippingAddress,
//               shippingCity: customerDetails.shippingCity,
//               shippingCountry: customerDetails.shippingCountry,
//               marketingOptIn: Boolean(customerDetails.marketingOptIn),
//               items: items as unknown as Prisma.InputJsonValue,
//             },
//           })
//         : await prisma.order.create({
//             data: {
//               tenantId: tenant.id,
//               customerId: customer?.id,
//               customerEmail,
//               customerName,
//               customerPhone: customerDetails.customerPhone,
//               shippingAddress: customerDetails.shippingAddress,
//               shippingCity: customerDetails.shippingCity,
//               shippingCountry: customerDetails.shippingCountry,
//               marketingOptIn: Boolean(customerDetails.marketingOptIn),
//               totalAmount: grossAmount,
//               currency: payload.data.currency || 'GHS',
//               status: 'pending',
//               paystackRef: reference,
//               items: items as unknown as Prisma.InputJsonValue,
//             },
//           })

//       await this.creditMerchantLedger(tenant.id, order.id, grossAmount, reference)
//     }

//     return { received: true }
//   }

//   async verifyPayment(reference: string) {
//     if (!reference) throw new BadRequestException('Missing payment reference')

//     const verification = await this.paystackService.verifyTransaction(reference)
//     if (!verification.status || verification.data?.status !== 'success') {
//       return {
//         success: false,
//         status: verification.data?.status || 'unknown',
//         message: verification.message || 'Payment has not been confirmed by Paystack',
//       }
//     }

//     const existingOrder = await prisma.order.findFirst({ where: { paymentRef: reference } })
//     const parsed = this.parseReference(reference)
//     const tenant = existingOrder
//       ? await prisma.tenant.findUnique({ where: { id: existingOrder.tenantId } })
//       : await prisma.tenant.findFirst({ where: { slug: parsed?.tenantSlug || '' } })
//     if (!tenant) throw new NotFoundException('Tenant for Paystack reference not found')

//     const metadata = verification.data.metadata || {}
//     const customerEmail = verification.data.customer?.email || existingOrder?.customerEmail || ''
//     if (!customerEmail) throw new BadRequestException('Paystack verification did not include a customer email')

//     const customerName =
//       this.stringFromMeta(metadata, 'customerName') ||
//       existingOrder?.customerName ||
//       [verification.data.customer?.first_name, verification.data.customer?.last_name].filter(Boolean).join(' ')
//     const customerDetails = this.customerDetailsFromRecord(metadata)
//     const customer = await this.upsertCustomer(tenant.id, customerEmail, customerName, customerDetails)
//     const grossAmount = new Prisma.Decimal((verification.data.amount || 0) / 100)
//     const currency = verification.data.currency || existingOrder?.currency || 'GHS'
//     const items = this.checkoutItemsFromMetadata(metadata, existingOrder?.items)

//     const order = existingOrder
//       ? await prisma.order.update({
//           where: { id: existingOrder.id },
//           data: {
//             customerId: customer.id,
//             customerEmail,
//             customerName,
//             customerPhone: customerDetails.customerPhone,
//             shippingAddress: customerDetails.shippingAddress,
//             shippingCity: customerDetails.shippingCity,
//             shippingCountry: customerDetails.shippingCountry,
//             marketingOptIn: Boolean(customerDetails.marketingOptIn),
//             totalAmount: grossAmount,
//             currency,
//             status: existingOrder.merchantAmount ? existingOrder.status : 'pending',
//             items: items as unknown as Prisma.InputJsonValue,
//           },
//         })
//       : await prisma.order.create({
//           data: {
//             tenantId: tenant.id,
//             customerId: customer.id,
//             customerEmail,
//             customerName,
//             customerPhone: customerDetails.customerPhone,
//             shippingAddress: customerDetails.shippingAddress,
//             shippingCity: customerDetails.shippingCity,
//             shippingCountry: customerDetails.shippingCountry,
//             marketingOptIn: Boolean(customerDetails.marketingOptIn),
//             totalAmount: grossAmount,
//             currency,
//             status: 'pending',
//             paystackRef: reference,
//             items: items as unknown as Prisma.InputJsonValue,
//           },
//         })

//     await prisma.paystackEvent.upsert({
//       where: { reference },
//       update: {
//         event: 'charge.success',
//         tenantId: tenant.id,
//         tenantSlug: tenant.slug,
//         amount: grossAmount,
//         currency,
//         customerEmail,
//         customerName,
//         rawPayload: verification as unknown as Prisma.InputJsonValue,
//       },
//       create: {
//         reference,
//         event: 'charge.success',
//         tenantId: tenant.id,
//         tenantSlug: tenant.slug,
//         amount: grossAmount,
//         currency,
//         customerEmail,
//         customerName,
//         rawPayload: verification as unknown as Prisma.InputJsonValue,
//       },
//     })

//     await this.creditMerchantLedger(tenant.id, order.id, grossAmount, reference)
//     const refreshedOrder = await prisma.order.findUnique({ where: { id: order.id } })

//     return {
//       success: true,
//       order: refreshedOrder ? { ...refreshedOrder, items: this.parseJsonItems(refreshedOrder.items) } : order,
//     }
//   }

//   async creditMerchantLedger(
//     tenantId: string,
//     orderId: string,
//     grossAmountInput: Prisma.Decimal | number,
//     reference?: string,
//   ) {
//     const grossAmount = new Prisma.Decimal(grossAmountInput)
//     const feePercent = new Prisma.Decimal(process.env.SELTRA_FEE_PERCENT || 0)
//     const seltraFee = grossAmount.mul(feePercent).div(100)
//     const merchantAmount = grossAmount.minus(seltraFee)

//     const existingTx = await prisma.ledgerTransaction.findFirst({ where: { orderId, type: 'credit' } })
//     if (existingTx) {
//       await prisma.paystackEvent.updateMany({ where: { reference }, data: { processed: true, tenantId } })
//       return existingTx
//     }

//     const ledger = await prisma.merchantLedger.upsert({
//       where: { tenantId },
//       update: {
//         balance: { increment: merchantAmount },
//       },
//       create: {
//         tenantId,
//         balance: merchantAmount,
//         currency: 'GHS',
//       },
//     })

//     const tx = await prisma.ledgerTransaction.create({
//       data: {
//         ledgerId: ledger.id,
//         orderId,
//         type: 'credit',
//         amount: merchantAmount,
//         currency: 'GHS',
//         description: `Order payment credited${reference ? ` (${reference})` : ''}`,
//         meta: { grossAmount, seltraFee, reference } as unknown as Prisma.InputJsonValue,
//       },
//     })

//     await prisma.order.update({
//       where: { id: orderId },
//       data: {
//         disbursed: false,
//         merchantAmount,
//         seltraFee,
//       },
//     })
//     await prisma.paystackEvent.updateMany({ where: { reference }, data: { processed: true, tenantId } })

//     return tx
//   }

//   async getMerchantLedger(authorization?: string, tenantId?: string) {
//     const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
//     const ledger = await prisma.merchantLedger.upsert({
//       where: { tenantId: resolvedTenantId },
//       update: {},
//       create: { tenantId: resolvedTenantId, balance: 0, currency: 'GHS' },
//       include: {
//         transactions: {
//           orderBy: { createdAt: 'desc' },
//           take: 50,
//         },
//       },
//     })
//     return ledger
//   }

//   async getMerchantSales(authorization: string | undefined, page = 1, perPage = 20, tenantId?: string) {
//     const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
//     const skip = (page - 1) * perPage
//     const where = { tenantId: resolvedTenantId, merchantAmount: { not: null } }
//     const [orders, total] = await Promise.all([
//       prisma.order.findMany({
//         where,
//         orderBy: { createdAt: 'desc' },
//         skip,
//         take: perPage,
//       }),
//       prisma.order.count({ where }),
//     ])
//     return {
//       data: orders.map((order) => ({ ...order, items: order.items })),
//       total,
//       page,
//       perPage,
//     }
//   }

//   async getMerchantCustomers(authorization?: string, tenantId?: string) {
//     const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
//     const customers = await prisma.customer.findMany({
//       where: { tenantId: resolvedTenantId },
//       include: {
//         orders: {
//           where: { merchantAmount: { not: null } },
//           orderBy: { createdAt: 'desc' },
//         },
//       },
//       orderBy: { updatedAt: 'desc' },
//     })

//     return customers.map((customer) => {
//       const totalSpent = customer.orders.reduce(
//         (sum, order) => sum.add(order.totalAmount),
//         new Prisma.Decimal(0),
//       )
//       const lastOrder = customer.orders[0]

//       return {
//         id: customer.id,
//         tenantId: customer.tenantId,
//         name: customer.name,
//         email: customer.email,
//         phone: customer.phone,
//         address: customer.address,
//         city: customer.city,
//         country: customer.country,
//         marketingOptIn: customer.marketingOptIn,
//         orderCount: customer.orders.length,
//         totalSpent,
//         currency: lastOrder?.currency || 'GHS',
//         lastOrderAt: lastOrder?.createdAt,
//         isRecurring: customer.orders.length > 1,
//         createdAt: customer.createdAt,
//         updatedAt: customer.updatedAt,
//       }
//     })
//   }

//   async resolveTenantId(authorization?: string, requestedTenantId?: string) {
//     const userId = await this.userIdFromAuth(authorization)
//     if (requestedTenantId) {
//       const tenant = await prisma.tenant.findFirst({ where: { id: requestedTenantId, ownerId: userId } })
//       if (!tenant) throw new NotFoundException('Store not found')
//       return tenant.id
//     }

//     const tenant = await prisma.tenant.findFirst({
//       where: { ownerId: userId },
//       orderBy: { updatedAt: 'desc' },
//     })
//     if (!tenant) throw new NotFoundException('No store found for this merchant')
//     return tenant.id
//   }

//   private normalizeItems(items: CheckoutItem[]) {
//     return (items || []).map((item) => {
//       const product = item.product || {}
//       const price = Number(item.price ?? product.price ?? 0)
//       const quantity = Number(item.quantity || 1)
//       return {
//         productId: item.productId || product.id,
//         productName: item.name || product.name || 'Product',
//         quantity,
//         price,
//       }
//     })
//   }

//   private verifyWebhookSignature(payload: WebhookPayload, signature?: string) {
//     const secret = process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY
//     if (!secret) return
//     const expected = createHmac('sha512', secret).update(JSON.stringify(payload)).digest('hex')
//     if (!signature || signature !== expected) throw new UnauthorizedException('Invalid Paystack signature')
//   }

//   private async upsertCustomer(
//     tenantId: string,
//     email: string,
//     name?: string,
//     details: CustomerDetails = {},
//   ) {
//     const normalizedEmail = email.trim().toLowerCase()
//     return prisma.customer.upsert({
//       where: {
//         tenantId_email: {
//           tenantId,
//           email: normalizedEmail,
//         },
//       },
//       update: {
//         name: name || undefined,
//         phone: details.customerPhone || undefined,
//         address: details.shippingAddress || undefined,
//         city: details.shippingCity || undefined,
//         country: details.shippingCountry || undefined,
//         marketingOptIn: Boolean(details.marketingOptIn),
//       },
//       create: {
//         tenantId,
//         email: normalizedEmail,
//         name: name || '',
//         phone: details.customerPhone,
//         address: details.shippingAddress,
//         city: details.shippingCity,
//         country: details.shippingCountry,
//         marketingOptIn: Boolean(details.marketingOptIn),
//       },
//     })
//   }

//   private customerDetailsFromMetadata(metadata?: WebhookMetadata): CustomerDetails {
//     return {
//       customerPhone: metadata?.customerPhone,
//       shippingAddress: metadata?.shippingAddress,
//       shippingCity: metadata?.shippingCity,
//       shippingCountry: metadata?.shippingCountry,
//       marketingOptIn: Boolean(metadata?.marketingOptIn),
//     }
//   }

//   private customerDetailsFromRecord(metadata?: Record<string, unknown>): CustomerDetails {
//     return {
//       customerPhone: this.stringFromMeta(metadata, 'customerPhone'),
//       shippingAddress: this.stringFromMeta(metadata, 'shippingAddress'),
//       shippingCity: this.stringFromMeta(metadata, 'shippingCity'),
//       shippingCountry: this.stringFromMeta(metadata, 'shippingCountry'),
//       marketingOptIn: Boolean(metadata?.marketingOptIn),
//     }
//   }

//   private checkoutItemsFromMetadata(metadata?: Record<string, unknown>, fallback?: unknown) {
//     const items = Array.isArray(metadata?.items) ? metadata.items : Array.isArray(metadata?.cart) ? metadata.cart : fallback
//     return this.parseJsonItems(items)
//   }

//   private parseJsonItems(items: unknown) {
//     return Array.isArray(items) ? items : []
//   }

//   private stringFromMeta(metadata: Record<string, unknown> | undefined, key: string) {
//     const value = metadata?.[key]
//     return typeof value === 'string' ? value : undefined
//   }

//   private async userIdFromAuth(authorization?: string) {
//     const token = authorization?.replace(/^Bearer\s+/i, '')
//     if (!token) throw new UnauthorizedException('Missing bearer token')
//     try {
//       const payload = await this.jwtService.verifyAsync<{ sub: string }>(token, {
//         secret: process.env.JWT_SECRET || 'change-me',
//       })
//       return payload.sub
//     } catch {
//       throw new UnauthorizedException('Invalid bearer token')
//     }
//   }

//   private customerNameFromPayload(payload: WebhookPayload) {
//     return [payload.data?.customer?.first_name, payload.data?.customer?.last_name].filter(Boolean).join(' ')
//   }
// }
// seltra/backend/src/payment/payment.service.ts
import { BadGatewayException, BadRequestException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit, UnauthorizedException } from '@nestjs/common'
import { rangeBounds, type Range } from '../insights/insights-calc'
import { platformFeeRecord, splitPayment } from './platform-fee'
import { JwtService } from '@nestjs/jwt'
import { Prisma } from '@prisma/client'
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'crypto'
import { prisma } from '../db'
import { PaystackService } from './paystack.service'
import { MoolreService, verifyMoolreSignature, type MoolreWebhookBody } from './moolre.service'
import { decrementStock } from '../store/products.service'
import { createOrderOnce } from '../orders/order-once'
import { TenantEventsService } from '../internal-ops/events/tenant-events.service'
import { OrderAgentService } from '../orders/order-agent.service'
import { ResendService } from '../resend/resend.service'
import { seltraApiOrigin, seltraFrontendUrl } from '../common/public-urls'

type CheckoutItem = {
  productId?: string
  product?: { id?: string; name?: string; price?: string | number }
  name?: string
  quantity: number
  price?: string | number
  selectedVariants?: Record<string, string>
  type?: string
  deliveryTier?: DeliveryTierSelection
}

type DeliveryTierSelection = {
  id: string
  label: string
  priceFrom: number
  currency: string
}

type NormalizedCheckoutItem = {
  type?: string
  productId?: string
  productName: string
  quantity: number
  price: number
  selectedVariants?: Record<string, string>
  deliveryTier?: DeliveryTierSelection
}

type CustomerDetails = {
  customerPhone?: string
  shippingAddress?: string
  shippingCity?: string
  shippingCountry?: string
  marketingOptIn?: boolean
  deliveryTier?: DeliveryTierSelection
}

type WebhookPayload = {
  event?: string
  data?: {
    reference?: string
    status?: string
    amount?: number
    currency?: string
    customer?: { email?: string; first_name?: string; last_name?: string }
    metadata?: {
      tenantId?: string
      tenantSlug?: string
      customerName?: string
      customerPhone?: string
      shippingAddress?: string
      shippingCity?: string
      shippingCountry?: string
      marketingOptIn?: boolean
      items?: CheckoutItem[]
      cart?: CheckoutItem[]
    }
  }
}

type WebhookMetadata = NonNullable<NonNullable<WebhookPayload['data']>['metadata']>

export type { WebhookPayload }

type PayoutMethod = 'mobile_money' | 'bank'

const GHANA_TELCOS = new Map([
  ['mtn', { label: 'MTN Mobile Money', code: '1' }],
  ['telecel', { label: 'Telecel Cash', code: '6' }],
  ['at', { label: 'AT Money', code: '7' }],
])

// Used only if Moolre's bank list cannot be reached. Codes are the ones Moolre's docs publish.
const GHANA_BANKS = new Map([
  ['030100', { label: 'ABSA BANK GHANA', code: '030100' }],
  ['030402', { label: 'ACCESS BANK GHANA', code: '030402' }],
  ['030301', { label: 'ADB BANK GHANA', code: '030301' }],
])

/** Payment references of checkouts started by generated apps (POST /storefront/:slug/checkout). */
export const STOREFRONT_REFERENCE_PREFIX = 'sf_'
export const isStorefrontReference = (reference: string) => reference.startsWith(STOREFRONT_REFERENCE_PREFIX)

/**
 * Seltra's own payment confirmation page (frontend /store/:slug/order/success), on the Seltra domain: a published
 * app owns every path on its own hostname, so the page cannot live there. It verifies the payment and offers a way
 * back to the app (`return`, which carries the reference so the app can clear its cart).
 */
export function confirmationPageUrl(storeSlug: string, reference: string, returnUrl?: string) {
  const url = new URL(`${seltraFrontendUrl()}/store/${encodeURIComponent(storeSlug)}/order/success`)
  url.searchParams.set('reference', reference)
  if (returnUrl) {
    const back = withReturnParams(returnUrl, reference)
    url.searchParams.set('return', back)
    const signature = returnUrlSignature(reference, back)
    if (signature) url.searchParams.set(RETURN_SIGNATURE_PARAM, signature)
  }
  return url.toString()
}

/**
 * The confirmation page only links back to a return address this backend issued for this reference: an edited link
 * cannot turn Seltra's page into a "Continue shopping" button that leads somewhere else.
 */
export const RETURN_SIGNATURE_PARAM = 'rsig'

function returnUrlSignature(reference: string, returnUrl: string): string | null {
  const secret = process.env.JWT_SECRET
  if (!secret) return null
  return createHmac('sha256', `seltra-return-url:v1:${secret}`).update(`${reference}\n${returnUrl}`).digest('base64url')
}

export function verifiedReturnUrl(reference: string, returnUrl?: string, signature?: string): string | null {
  if (!returnUrl || !signature || returnUrl.length > 2048 || signature.length > 100) return null
  const expected = returnUrlSignature(reference, returnUrl)
  if (!expected) return null
  const given = Buffer.from(signature)
  const wanted = Buffer.from(expected)
  return given.length === wanted.length && timingSafeEqual(given, wanted) ? returnUrl : null
}

/**
 * What the public confirmation endpoint may say about a payment. Anyone holding the link can call it, so it carries
 * no customer details: only the outcome, the amount and currency the page shows, and a verified way back.
 */
export type PublicPaymentStatus = {
  success: boolean
  status: 'paid' | 'pending' | 'failed' | string
  message?: string
  reference: string
  amount?: string
  currency?: string
  /** Same two fields under the shape the confirmation pages already read. */
  order?: { totalAmount: string; currency: string }
  returnUrl: string | null
}

function paidStatus(reference: string, order: { totalAmount: Prisma.Decimal | number | string; currency: string | null }, returnUrl: string | null): PublicPaymentStatus {
  const amount = new Prisma.Decimal(order.totalAmount).toFixed(2)
  const currency = order.currency || 'GHS'
  return { success: true, status: 'paid', reference, amount, currency, order: { totalAmount: amount, currency }, returnUrl }
}

/** Send the customer back to the app with the reference under both names apps read (reference, trxref). */
export function withReturnParams(returnUrl: string, reference: string) {
  const url = new URL(returnUrl)
  url.searchParams.set('reference', reference)
  url.searchParams.set('trxref', reference)
  return url.toString()
}

// ── Determines which provider is active ──────────────────────────────────────
export function activeProvider(): 'moolre' | 'paystack' {
  return (process.env.PAYMENT_PROVIDER || 'moolre') === 'paystack' ? 'paystack' : 'moolre'
}

// POST callback and GET redirect (the backend bounces the customer to the frontend) share one address.
const moolreWebhookUrl = () => `${seltraApiOrigin()}/api/v5/webhooks/moolre`
// Crediting a payment runs ~7 sequential queries in one transaction. Prisma's 5 s default is too short when the
// database is far away (each round trip can take 200-500 ms), and a timeout rolls the whole credit back.
// Same budget as the credits transactions.
const LEDGER_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 }

@Injectable()
export class PaymentService implements OnModuleInit, OnModuleDestroy {
  private reconcileTimer?: NodeJS.Timeout
  private readonly verifyInFlight = new Map<string, Promise<PublicPaymentStatus>>()

  constructor(
    private readonly paystackService: PaystackService,
    private readonly moolreService: MoolreService,
    private readonly jwtService: JwtService,
    private readonly tenantEvents: TenantEventsService,
    private readonly orderAgent: OrderAgentService,
    private readonly resendService: ResendService,
  ) {}

  generateReference(tenantSlug: string) {
    const random = randomBytes(4).toString('hex')
    return `seltra_${tenantSlug}_${Date.now()}_${random}`
  }

  parseReference(ref: string): { tenantSlug: string } | null {
    const parts = ref.split('_')
    if (parts.length < 4 || parts[0] !== 'seltra' || !parts[1] || !parts[2]) return null
    return { tenantSlug: parts[1] }
  }

  // ── PUBLIC: called by the storefront checkout ─────────────────────────────
  async initializePayment(
    tenantId: string,
    items: CheckoutItem[],
    customerEmail: string,
    customerName?: string,
    customerDetails: CustomerDetails = {},
    callbackUrl?: string,
  ) {
    if (activeProvider() === 'moolre') {
      return this.initializePaymentMoolre(tenantId, items, customerEmail, customerName, customerDetails, callbackUrl)
    }
    return this.initializePaymentPaystack(tenantId, items, customerEmail, customerName, customerDetails, callbackUrl)
  }

  // ── MOOLRE: initialize checkout ───────────────────────────────────────────
  private async initializePaymentMoolre(
    tenantId: string,
    items: CheckoutItem[],
    customerEmail: string,
    customerName?: string,
    customerDetails: CustomerDetails = {},
    callbackUrl?: string,
  ) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    const normalizedItems = this.withDeliveryTier(this.normalizeItems(items), customerDetails.deliveryTier)
    const totalAmount = normalizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
    const reference = this.generateReference(tenant.slug)

    // Build our callback URL for Moolre to POST to when payment completes

    // Store metadata in the reference lookup — we can't pass arbitrary metadata
    // to Moolre's payment link, so we persist the order as pending immediately
    const customer = await this.upsertCustomer(tenantId, customerEmail, customerName, customerDetails)

    const order = await prisma.order.create({
      data: {
        tenantId,
        customerId: customer.id,
        customerEmail,
        customerName: customerName || '',
        customerPhone: customerDetails.customerPhone,
        shippingAddress: customerDetails.shippingAddress,
        shippingCity: customerDetails.shippingCity,
        shippingCountry: customerDetails.shippingCountry,
        marketingOptIn: Boolean(customerDetails.marketingOptIn),
        totalAmount,
        currency: 'GHS',
        status: 'pending',
        paymentRef: reference,
        provider: 'moolre',
        items: normalizedItems as unknown as Prisma.InputJsonValue,
      },
    })
    void this.orderAgent.onOrderCreated(order, 'moolre').catch(() => null)

    // const result = await this.moolreService.generatePaymentLink({
    //   amount: totalAmount,
    //   reference,
    //   callbackUrl: moolreCallbackUrl,
    // })
    // inside initializePaymentMoolre(), replace the generatePaymentLink call:

    const result = await this.moolreService.generatePaymentLink({
      amount: totalAmount,
      reference,
      callbackUrl: moolreWebhookUrl(),
      redirectUrl: moolreWebhookUrl(),   // same host, but handled by the controller's @Get()
    })

    if (!result.success || !result.paymentUrl) {
      // Clean up the pending order if Moolre fails to give us a link
      await prisma.order.delete({ where: { id: order.id } }).catch(() => null)
      throw new BadRequestException(result.error || 'Could not generate Moolre payment link')
    }

    console.log(`[Moolre] Payment link generated for order ${order.id}: ${result.paymentUrl}`)

    return {
      authorization_url: result.paymentUrl,
      authorizationUrl: result.paymentUrl,
      reference,
      orderId: order.id,
      provider: 'moolre',
    }
  }

  // ── PAYSTACK: initialize checkout (legacy) ────────────────────────────────
private async initializePaymentPaystack(
  tenantId: string,
  items: CheckoutItem[],
  customerEmail: string,
  customerName?: string,
  customerDetails: CustomerDetails = {},
  callbackUrl?: string,
) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
  if (!tenant) throw new NotFoundException('Store not found')

  const normalizedItems = this.withDeliveryTier(this.normalizeItems(items), customerDetails.deliveryTier)
  const totalAmount = normalizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const reference = this.generateReference(tenant.slug)
  const currency = 'GHS'

  const authorization = await this.paystackService.initializeTransaction({
    email: customerEmail,
    amount: Math.round(totalAmount * 100),
    currency,
    reference,
    callback_url: callbackUrl,
    metadata: {
      tenantId,
      tenantSlug: tenant.slug,
      customerName,
      ...customerDetails,
      items: normalizedItems,
    },
  })

  const customer = await this.upsertCustomer(tenantId, customerEmail, customerName, customerDetails)

  const order = await prisma.order.create({
    data: {
      tenantId,
      customerId: customer.id,
      customerEmail,
      customerName: customerName || '',
      customerPhone: customerDetails.customerPhone,
      shippingAddress: customerDetails.shippingAddress,
      shippingCity: customerDetails.shippingCity,
      shippingCountry: customerDetails.shippingCountry,
      marketingOptIn: Boolean(customerDetails.marketingOptIn),
      totalAmount,
      currency,
      status: 'pending',
      paymentRef: reference,
      provider: 'paystack',
      items: normalizedItems as unknown as Prisma.InputJsonValue,
    },
  })
  void this.orderAgent.onOrderCreated(order, 'paystack').catch(() => null)

  return {
    authorization_url: authorization.authorization_url,
    authorizationUrl: authorization.authorization_url,
    reference,
    orderId: order.id,
    provider: 'paystack',
  }
}

  // ── MOOLRE: callback handler ──────────────────────────────────────────────
  // A callback is only a hint that something changed. Nothing is credited from its body: every payment is
  // confirmed with Moolre's Payment Status API and must match the order's server-side total.
  async handleMoolreWebhook(body: MoolreWebhookBody, delivery: { rawBody?: Buffer; signature?: string; eventId?: string } = {}) {
    const secret = process.env.MOOLRE_WEBHOOK_SECRET || ''
    if (delivery.signature && secret) {
      if (!delivery.rawBody || !verifyMoolreSignature(delivery.rawBody, delivery.signature, secret)) {
        console.warn(JSON.stringify({ level: 'warn', event: 'moolre_callback_rejected', reason: 'bad_signature', eventId: delivery.eventId }))
        throw new UnauthorizedException('Invalid Moolre signature')
      }
    }
    const reference = body?.data?.externalref || body?.data?.reference
    if (!reference || typeof reference !== 'string' || reference.length > 200) return { received: true }
    const result = await this.settleMoolreOrder(reference, 'webhook')
    console.log(JSON.stringify({ level: 'info', event: 'moolre_callback', eventId: delivery.eventId, code: body?.code, state: result.state, signed: Boolean(delivery.signature) }))
    return { received: true }
  }

  /**
   * Settle one Moolre order: ask Moolre whether it was paid, check the amount against the order, and credit the
   * merchant exactly once. Safe to call from the callback, the customer's return, and the reconciler at once.
   */
  async settleMoolreOrder(reference: string, source: 'webhook' | 'confirm' | 'verify' | 'reconcile'): Promise<{
    state: 'paid' | 'pending' | 'failed' | 'mismatch' | 'unknown'
    order?: Prisma.OrderGetPayload<object>
    reason?: string
  }> {
    const order = await prisma.order.findFirst({ where: { paymentRef: reference } })
    if (!order) return { state: 'unknown' }
    if (order.merchantAmount !== null) return { state: 'paid', order }
    const status = await this.moolreService.checkPaymentStatus(reference)
    if (!status.success || status.status === 'pending') return { state: 'pending', order }
    if (status.status === 'failed') return { state: 'failed', order, reason: status.reason }
    const expected = new Prisma.Decimal(order.totalAmount)
    const paid = status.amount ? Number(status.amount) : Number.NaN
    if (!Number.isFinite(paid) || Math.abs(paid - expected.toNumber()) >= 0.01) {
      console.error(JSON.stringify({ level: 'error', event: 'moolre_amount_mismatch', orderId: order.id, reference, expected: expected.toFixed(2), paid: status.amount ?? null, source }))
      return { state: 'mismatch', order }
    }
    const settled = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'order-settle:' + order.id}))`
      const fresh = await tx.order.findUnique({ where: { id: order.id } })
      if (!fresh || fresh.merchantAmount !== null) return null
      await this.creditMerchantLedger(fresh.tenantId, fresh.id, expected, reference, tx)
      const timeline = Array.isArray(fresh.timeline) ? fresh.timeline : []
      return tx.order.update({
        where: { id: fresh.id },
        data: {
          // An unpaid checkout is "pending"; once the money is in, the merchant sees it as "paid" (ready to fulfil).
          ...(fresh.status === 'pending' ? { status: 'paid' } : {}),
          timeline: [...timeline, { status: 'paid', at: new Date().toISOString(), by: 'moolre' }] as Prisma.InputJsonValue,
        },
      })
    }, LEDGER_TRANSACTION_OPTIONS)
    if (!settled) {
      const current = await prisma.order.findUnique({ where: { id: order.id } })
      return { state: 'paid', order: current ?? order }
    }
    let result = settled
    if (isStorefrontReference(reference)) {
      // Generated-app checkouts: stock and the customer record change only once the money has arrived.
      const lines = this.parseJsonItems(settled.items) as Array<{ productId?: unknown; quantity?: unknown }>
      await decrementStock(settled.tenantId, lines
        .filter((line) => typeof line.productId === 'string' && !line.productId.startsWith('delivery:'))
        .map((line) => ({ productId: String(line.productId), quantity: Number(line.quantity) })))
      const customer = await this.upsertCustomer(settled.tenantId, settled.customerEmail, settled.customerName || undefined, { customerPhone: settled.customerPhone || undefined }).catch(() => null)
      if (customer && !settled.customerId) result = await prisma.order.update({ where: { id: settled.id }, data: { customerId: customer.id } }).catch(() => settled)
    }
    void this.tenantEvents.recordForTenant(result.tenantId, 'payment_received', {
      orderId: result.id,
      reference,
      amount: expected.toFixed(2),
      currency: result.currency || 'GHS',
      customerName: result.customerName,
      customerEmail: result.customerEmail,
      provider: 'moolre',
    })
    void this.orderAgent.onPaymentConfirmed(result, 'moolre').catch(() => null)
    console.log(JSON.stringify({ level: 'info', event: 'moolre_order_settled', orderId: result.id, reference, amount: expected.toFixed(2), source }))
    return { state: 'paid', order: result }
  }

  // ── MOOLRE: checkout for generated apps (POST /storefront/:slug/checkout) ──
  async startStorefrontMoolreCheckout(input: {
    tenantId: string
    storeSlug: string
    cart: Array<{ productId: string; productName: string; quantity: number; price: string }>
    totalAmount: number
    shippingFee?: number
    shippingTown?: string
    shippingAddress?: string
    currency: 'GHS' | 'NGN'
    customerEmail: string
    customerName?: string
    customerPhone?: string
    returnUrl?: string
  }) {
    const reference = `${STOREFRONT_REFERENCE_PREFIX}${randomUUID().replace(/-/g, '')}`
    const order = await prisma.order.create({
      data: {
        tenantId: input.tenantId,
        customerEmail: input.customerEmail,
        customerName: input.customerName || '',
        customerPhone: input.customerPhone,
        totalAmount: input.totalAmount,
        shippingFee: input.shippingFee ?? null,
        shippingCity: input.shippingTown?.slice(0, 120),
        shippingAddress: input.shippingAddress?.slice(0, 500),
        currency: input.currency,
        status: 'pending',
        paymentRef: reference,
        provider: 'moolre',
        items: input.cart as unknown as Prisma.InputJsonValue,
        timeline: [{ status: 'checkout_started', at: new Date().toISOString(), by: 'storefront' }] as Prisma.InputJsonValue,
      },
    })
    const confirmationPage = confirmationPageUrl(input.storeSlug, reference, input.returnUrl)
    console.log(JSON.stringify({ level: 'info', event: 'moolre_checkout_started', tenantId: input.tenantId, reference, confirmationOrigin: new URL(confirmationPage).origin, callbackOrigin: seltraApiOrigin(), hasReturn: Boolean(input.returnUrl) }))
    const link = await this.moolreService.generatePaymentLink({
      amount: input.totalAmount,
      reference,
      callbackUrl: moolreWebhookUrl(),
      redirectUrl: confirmationPage,
      currency: input.currency,
      expirationMinutes: 60,
      metadata: { tenantId: input.tenantId, orderId: order.id },
    })
    if (!link.success || !link.paymentUrl) {
      await prisma.order.delete({ where: { id: order.id } }).catch(() => null)
      console.error(JSON.stringify({ level: 'error', event: 'moolre_checkout_failed', tenantId: input.tenantId, reference, error: link.error }))
      throw new BadGatewayException('Payment is unavailable right now. Please try again in a moment.')
    }
    return { reference, orderId: order.id, url: link.paymentUrl }
  }

  async confirmStorefrontMoolre(reference: string, tenantId: string) {
    const order = await prisma.order.findFirst({ where: { paymentRef: reference, tenantId }, select: { id: true } })
    if (!order) return { success: false, status: 'unknown', message: 'Order not found for this store', reference }
    const result = await this.settleMoolreOrder(reference, 'confirm')
    if (result.state === 'paid') return { success: true, status: 'paid', message: 'Order confirmed', orderId: order.id, reference }
    if (result.state === 'pending') return { success: false, pending: true, status: 'pending', message: 'Your payment is being confirmed. This can take a minute.', orderId: order.id, reference }
    if (result.state === 'mismatch') return { success: false, status: 'review', message: 'The payment does not match this order. The store will contact you.', orderId: order.id, reference }
    return { success: false, status: 'failed', message: 'The payment did not go through. You can try again.', orderId: order.id, reference }
  }

  // Callbacks can be lost (or cannot reach a local backend): re-check recent unpaid storefront checkouts.
  onModuleInit() {
    if (activeProvider() !== 'moolre' || process.env.MOOLRE_RECONCILE === 'false' || process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return
    const everyMs = Math.max(30_000, Number(process.env.MOOLRE_RECONCILE_MS) || 120_000)
    this.reconcileTimer = setInterval(() => { void this.reconcileMoolreOrders().catch(() => null) }, everyMs)
    this.reconcileTimer.unref?.()
  }

  onModuleDestroy() {
    if (this.reconcileTimer) clearInterval(this.reconcileTimer)
  }

  async reconcileMoolreOrders(now = Date.now()) {
    const due = await prisma.order.findMany({
      where: {
        paymentRef: { startsWith: STOREFRONT_REFERENCE_PREFIX },
        merchantAmount: null,
        createdAt: { gte: new Date(now - 48 * 3_600_000), lte: new Date(now - 60_000) },
      },
      orderBy: { createdAt: 'asc' },
      take: 25,
      select: { paymentRef: true },
    })
    let paid = 0
    for (const row of due) {
      if (!row.paymentRef) continue
      const result = await this.settleMoolreOrder(row.paymentRef, 'reconcile').catch(() => null)
      if (result?.state === 'paid') paid += 1
    }
    return { checked: due.length, paid }
  }

  // ── MOOLRE: verify a payment by reference (called by success page) ────────
  // Settling an already-paid order is one indexed lookup (settleMoolreOrder returns before asking Moolre).
  async verifyMoolrePayment(reference: string): Promise<PublicPaymentStatus> {
    if (!reference) throw new BadRequestException('Missing payment reference')
    const result = await this.settleMoolreOrder(reference, 'verify')
    if (result.state === 'paid' && result.order) return paidStatus(reference, result.order, null)
    return {
      success: false,
      status: result.state === 'pending' ? 'pending' : 'failed',
      message:
        result.state === 'pending'
          ? 'Payment is being confirmed. Receipt details will follow by email.'
          : 'Payment verification failed.',
      reference,
      returnUrl: null,
    }
  }

  // ── PAYSTACK: legacy — kept intact, only active when PAYMENT_PROVIDER=paystack ──

  async handleWebhook(payload: WebhookPayload, paystackSignature?: string) {
    this.verifyWebhookSignature(payload, paystackSignature)

    const event = payload.event || ''
    const reference = payload.data?.reference
    if (!reference) return { received: true }

    const parsed = this.parseReference(reference)
    const grossAmount = new Prisma.Decimal((payload.data?.amount || 0) / 100)
    const existing = await prisma.paystackEvent.upsert({
      where: { reference },
      update: { rawPayload: payload as Prisma.InputJsonValue },
      create: {
        reference,
        event,
        tenantSlug: parsed?.tenantSlug || payload.data?.metadata?.tenantSlug,
        tenantId: payload.data?.metadata?.tenantId,
        amount: grossAmount,
        currency: payload.data?.currency || 'GHS',
        customerEmail: payload.data?.customer?.email,
        customerName: payload.data?.metadata?.customerName || this.customerNameFromPayload(payload),
        rawPayload: payload as Prisma.InputJsonValue,
      },
    })

    if (existing.processed) return { received: true }

    if (event === 'charge.success' && payload.data?.status === 'success') {
      const tenant = await prisma.tenant.findFirst({
        where: {
          OR: [
            { slug: parsed?.tenantSlug || '' },
            { id: payload.data.metadata?.tenantId || '' },
          ],
        },
      })
      if (!tenant) throw new NotFoundException('Tenant for Paystack reference not found')

      const metadata = payload.data.metadata
      const items = this.normalizeItems(metadata?.items || metadata?.cart || [])
      const existingOrder = await prisma.order.findFirst({ where: { paymentRef: reference } })
      const customerEmail = payload.data.customer?.email || existingOrder?.customerEmail || ''
      const customerName = metadata?.customerName || this.customerNameFromPayload(payload)
      const customerDetails = this.customerDetailsFromMetadata(metadata)
      const customer = customerEmail
        ? await this.upsertCustomer(tenant.id, customerEmail, customerName, customerDetails)
        : null
      const order = existingOrder
        ? await prisma.order.update({
            where: { id: existingOrder.id },
            data: {
              customerId: customer?.id ?? existingOrder.customerId,
              status: existingOrder.merchantAmount ? existingOrder.status : 'pending',
              totalAmount: grossAmount,
              currency: payload.data.currency || 'GHS',
              customerEmail,
              customerName,
              customerPhone: customerDetails.customerPhone,
              shippingAddress: customerDetails.shippingAddress,
              shippingCity: customerDetails.shippingCity,
              shippingCountry: customerDetails.shippingCountry,
              marketingOptIn: Boolean(customerDetails.marketingOptIn),
              items: items as unknown as Prisma.InputJsonValue,
            },
          })
        : (await createOrderOnce(reference, {
              tenantId: tenant.id,
              customerId: customer?.id,
              customerEmail,
              customerName,
              customerPhone: customerDetails.customerPhone,
              shippingAddress: customerDetails.shippingAddress,
              shippingCity: customerDetails.shippingCity,
              shippingCountry: customerDetails.shippingCountry,
              marketingOptIn: Boolean(customerDetails.marketingOptIn),
              totalAmount: grossAmount,
              currency: payload.data.currency || 'GHS',
              status: 'pending',
              paymentRef: reference,
              provider: 'paystack',
              items: items as unknown as Prisma.InputJsonValue,
          })).order

      await prisma.$transaction((db) => this.creditMerchantLedger(tenant.id, order.id, grossAmount, reference, db), LEDGER_TRANSACTION_OPTIONS)
      void this.tenantEvents.recordForTenant(tenant.id, 'payment_received', {
        orderId: order.id,
        reference,
        amount: Number(grossAmount).toFixed(2),
        currency: 'GHS',
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        provider: 'paystack',
      })
      void this.orderAgent.onPaymentConfirmed(order, 'paystack').catch(() => null)
    }

    return { received: true }
  }

  /**
   * Public: the confirmation pages call this with only the reference. Calls for the same reference that arrive
   * together (two tabs, a page and its retry) share one check instead of each asking the provider.
   */
  async verifyPayment(reference: string, returnUrl?: string, returnSignature?: string): Promise<PublicPaymentStatus> {
    if (!reference) throw new BadRequestException('Missing payment reference')
    const back = verifiedReturnUrl(reference, returnUrl, returnSignature)

    let check = this.verifyInFlight.get(reference)
    if (!check) {
      check = (activeProvider() === 'moolre' ? this.verifyMoolrePayment(reference) : this.verifyPaystackPayment(reference))
        .finally(() => this.verifyInFlight.delete(reference))
      this.verifyInFlight.set(reference, check)
    }
    return { ...(await check), returnUrl: back }
  }

  private async verifyPaystackPayment(reference: string): Promise<PublicPaymentStatus> {
    const existingOrder = await prisma.order.findFirst({ where: { paymentRef: reference } })
    // Already credited: nothing left to confirm, so answer without another round trip to Paystack.
    if (existingOrder && existingOrder.merchantAmount !== null) return paidStatus(reference, existingOrder, null)

    const verification = await this.paystackService.verifyTransaction(reference)
    if (!verification.status || verification.data?.status !== 'success') {
      return {
        success: false,
        status: verification.data?.status || 'unknown',
        message: verification.message || 'Payment has not been confirmed by Paystack',
        reference,
        returnUrl: null,
      }
    }

    const parsed = this.parseReference(reference)
    const tenant = existingOrder
      ? await prisma.tenant.findUnique({ where: { id: existingOrder.tenantId } })
      : await prisma.tenant.findFirst({ where: { slug: parsed?.tenantSlug || '' } })
    if (!tenant) throw new NotFoundException('Tenant for Paystack reference not found')

    const metadata = verification.data.metadata || {}
    const customerEmail = verification.data.customer?.email || existingOrder?.customerEmail || ''
    if (!customerEmail) throw new BadRequestException('Paystack verification did not include a customer email')

    const customerName =
      this.stringFromMeta(metadata, 'customerName') ||
      existingOrder?.customerName ||
      [verification.data.customer?.first_name, verification.data.customer?.last_name].filter(Boolean).join(' ')
    const customerDetails = this.customerDetailsFromRecord(metadata)
    const customer = await this.upsertCustomer(tenant.id, customerEmail, customerName, customerDetails)
    const grossAmount = new Prisma.Decimal((verification.data.amount || 0) / 100)
    const currency = verification.data.currency || existingOrder?.currency || 'GHS'
    const items = this.checkoutItemsFromMetadata(metadata, existingOrder?.items)
    const wasAlreadyCredited = existingOrder?.merchantAmount !== null && existingOrder?.merchantAmount !== undefined

    const order = existingOrder
      ? await prisma.order.update({
          where: { id: existingOrder.id },
          data: {
            customerId: customer.id,
            customerEmail,
            customerName,
            customerPhone: customerDetails.customerPhone,
            shippingAddress: customerDetails.shippingAddress,
            shippingCity: customerDetails.shippingCity,
            shippingCountry: customerDetails.shippingCountry,
            marketingOptIn: Boolean(customerDetails.marketingOptIn),
            totalAmount: grossAmount,
            currency,
            status: existingOrder.merchantAmount ? existingOrder.status : 'pending',
            items: items as unknown as Prisma.InputJsonValue,
          },
        })
      : (await createOrderOnce(reference, {
            tenantId: tenant.id,
            customerId: customer.id,
            customerEmail,
            customerName,
            customerPhone: customerDetails.customerPhone,
            shippingAddress: customerDetails.shippingAddress,
            shippingCity: customerDetails.shippingCity,
            shippingCountry: customerDetails.shippingCountry,
            marketingOptIn: Boolean(customerDetails.marketingOptIn),
            totalAmount: grossAmount,
            currency,
            status: 'pending',
            paymentRef: reference,
            provider: 'paystack',
            items: items as unknown as Prisma.InputJsonValue,
        })).order

    await prisma.paystackEvent.upsert({
      where: { reference },
      update: {
        event: 'charge.success',
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        amount: grossAmount,
        currency,
        customerEmail,
        customerName,
        rawPayload: verification as unknown as Prisma.InputJsonValue,
      },
      create: {
        reference,
        event: 'charge.success',
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        amount: grossAmount,
        currency,
        customerEmail,
        customerName,
        rawPayload: verification as unknown as Prisma.InputJsonValue,
      },
    })

    await prisma.$transaction((db) => this.creditMerchantLedger(tenant.id, order.id, grossAmount, reference, db), LEDGER_TRANSACTION_OPTIONS)
    if (!wasAlreadyCredited) {
      void this.tenantEvents.recordForTenant(tenant.id, 'payment_received', {
        orderId: order.id,
        reference,
        amount: Number(grossAmount).toFixed(2),
        currency: 'GHS',
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        provider: 'paystack',
      })
      void this.orderAgent.onPaymentConfirmed(order, 'paystack').catch(() => null)
    }
    return paidStatus(reference, order, null)
  }

  // ── Shared: ledger credit — unchanged ────────────────────────────────────
  async creditMerchantLedger(
    tenantId: string,
    orderId: string,
    grossAmountInput: Prisma.Decimal | number,
    reference?: string,
    db: Prisma.TransactionClient = prisma,
  ) {
    const split = splitPayment(grossAmountInput, process.env.SELTRA_FEE_PERCENT)
    const { gross: grossAmount, fee: seltraFee, merchantAmount } = split

    const existingTx = await db.ledgerTransaction.findFirst({ where: { orderId, type: 'credit' } })
    if (existingTx) {
      await db.paystackEvent.updateMany({ where: { reference }, data: { processed: true, tenantId } }).catch(() => null)
      return existingTx
    }

    const ledger = await db.merchantLedger.upsert({
      where: { tenantId },
      update: { balance: { increment: merchantAmount } },
      create: { tenantId, balance: merchantAmount, currency: 'GHS' },
    })

    const tx = await db.ledgerTransaction.create({
      data: {
        ledgerId: ledger.id,
        orderId,
        type: 'credit',
        amount: merchantAmount,
        currency: 'GHS',
        description: 'Order payment credited',
        meta: { grossAmount, seltraFee, reference } as unknown as Prisma.InputJsonValue,
      },
    })

    await db.order.update({
      where: { id: orderId },
      data: { disbursed: false, merchantAmount, seltraFee },
    })

    // Seltra's share of the wallet, recorded in the same transaction as the merchant's.
    await db.platformFee.upsert({ where: { orderId }, update: {}, create: platformFeeRecord({ orderId, tenantId, split, reference }) })

    // Only update paystackEvent if using Paystack (avoids error on Moolre payments with no event row)
    if (reference) {
      await db.paystackEvent.updateMany({ where: { reference }, data: { processed: true, tenantId } }).catch(() => null)
    }

    return tx
  }

  // ── Unchanged methods below ───────────────────────────────────────────────

  async getMerchantLedger(authorization?: string, tenantId?: string, pageInput = 1, perPageInput = 10) {
    const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
    const page = Math.max(1, pageInput)
    const perPage = Math.min(50, Math.max(1, perPageInput))
    const ledger = await prisma.merchantLedger.upsert({
      where: { tenantId: resolvedTenantId },
      update: {},
      create: { tenantId: resolvedTenantId, balance: 0, currency: 'GHS' },
    })
    const [transactions, total] = await Promise.all([
      prisma.ledgerTransaction.findMany({
        where: { ledgerId: ledger.id },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * perPage,
        take: perPage,
        include: { order: { select: { customerName: true, customerEmail: true, paymentRef: true } } },
      }),
      prisma.ledgerTransaction.count({ where: { ledgerId: ledger.id } }),
    ])
    // The balance after each transaction: today's balance, minus everything that happened after it.
    const everything = await prisma.ledgerTransaction.findMany({ where: { ledgerId: ledger.id }, orderBy: { createdAt: 'desc' }, select: { id: true, type: true, amount: true } })
    const after = new Map<string, string>()
    let running = new Prisma.Decimal(ledger.balance)
    for (const tx of everything) {
      after.set(tx.id, running.toString())
      running = tx.type === 'credit' ? running.minus(tx.amount) : running.plus(tx.amount)
    }
    return { ...ledger, transactions: transactions.map((tx) => ({ ...tx, balanceAfter: after.get(tx.id) ?? null })), total, page, perPage }
  }

  async getPayoutOptions() {
    // Banks come from Moolre itself so every code is one Moolre will accept as the payout's sublistid.
    const live = await this.moolreService.listBanks()
    return {
      country: 'Ghana',
      mobileMoney: Array.from(GHANA_TELCOS.values()),
      banks: live.length ? live : Array.from(GHANA_BANKS.values()),
    }
  }

  async validatePayoutAccount(
    authorization: string | undefined,
    body: { tenantId?: string; method?: string; providerCode?: string; account?: string },
  ) {
    const tenantId = await this.resolveTenantId(authorization, body.tenantId)
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    const method = this.normalizePayoutMethod(body.method)
    const provider = await this.resolvePayoutProvider(method, body.providerCode)
    const account = this.normalizeAccount(body.account)
    const result = await this.moolreService.validateReceiverName({ method, providerCode: provider.code, account })
    if (!result.success || !result.accountName) {
      throw new BadRequestException(result.error || 'Could not validate payout account')
    }

    const updated = await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        payoutMethod: method,
        payoutProvider: provider.label,
        payoutProviderCode: provider.code,
        payoutAccount: account,
        payoutAccountName: result.accountName,
        payoutValidatedAt: new Date(),
      },
    })

    return {
      success: true,
      accountName: result.accountName,
      payout: this.payoutFromTenant(updated),
    }
  }

  async requestDisbursement(authorization: string | undefined, tenantId?: string, amountInput?: string | number) {
    const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
    const tenant = await prisma.tenant.findUnique({
      where: { id: resolvedTenantId },
      include: { owner: { include: { application: true } } },
    })
    if (!tenant) throw new NotFoundException('Store not found')
    if (!tenant.payoutMethod || !tenant.payoutProviderCode || !tenant.payoutAccount) {
      throw new BadRequestException('Add and validate payout details before requesting disbursement')
    }
    const merchantPhone = this.merchantPhoneFromTenant(tenant)
    if (!merchantPhone) {
      throw new BadRequestException('Add a merchant phone number before requesting disbursement OTP')
    }

    const ledger = await prisma.merchantLedger.upsert({
      where: { tenantId: resolvedTenantId },
      update: {},
      create: { tenantId: resolvedTenantId, balance: 0, currency: 'GHS' },
    })
    const balance = new Prisma.Decimal(ledger.balance)
    const requestedAmount = new Prisma.Decimal(amountInput ?? 0)
    const minimumReserve = new Prisma.Decimal(50)
    if (balance.lte(0)) {
      throw new BadRequestException('No balance available for disbursement')
    }
    if (requestedAmount.lte(0)) {
      throw new BadRequestException('Enter the amount you want to disburse')
    }
    if (requestedAmount.gt(balance)) {
      throw new BadRequestException('Disbursement amount is higher than your available balance')
    }
    if (balance.minus(requestedAmount).lt(minimumReserve)) {
      throw new BadRequestException('At least GHS 50.00 must remain in your Seltra balance')
    }

    const otp = String(randomInt(100000, 999999))
    const externalRef = `seltra_disb_${resolvedTenantId.slice(0, 8)}_${Date.now()}`
    const disbursement = await prisma.disbursement.create({
      data: {
        tenantId: resolvedTenantId,
        ledgerId: ledger.id,
        amount: requestedAmount,
        currency: ledger.currency,
        status: 'pending_otp',
        provider: tenant.payoutProvider,
        providerCode: tenant.payoutProviderCode,
        account: tenant.payoutAccount,
        accountName: tenant.payoutAccountName,
        externalRef,
        otpHash: this.hashOtp(otp),
        otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    })

    const smsBalance = await this.moolreService.checkSmsBalance()
    if (!smsBalance.success) {
      await prisma.disbursement.delete({ where: { id: disbursement.id } }).catch(() => null)
      throw new BadRequestException(`Could not verify SMS bundle balance: ${smsBalance.error}`)
    }
    if ((smsBalance.balance ?? 0) <= 0) {
      await prisma.disbursement.delete({ where: { id: disbursement.id } }).catch(() => null)
      throw new BadRequestException('SMS bundle balance is insufficient to send disbursement OTP. Top up SMS credits in the Moolre dashboard SMS section.')
    }

    const otpSms = await this.moolreService.sendSms({
      to: merchantPhone,
      message: `Seltra payout OTP: ${otp}. Confirm ${ledger.currency} ${requestedAmount.toFixed(2)} to ${tenant.payoutAccountName || tenant.payoutProvider || 'your payout account'}. Expires in 10 minutes.`,
    })
    if (!otpSms.success) {
      await prisma.disbursement.delete({ where: { id: disbursement.id } }).catch(() => null)
      throw new BadRequestException(
        otpSms.error
          ? `Could not send disbursement OTP: ${otpSms.error}`
          : 'Could not send disbursement OTP to merchant phone',
      )
    }
    void this.tenantEvents.recordForTenant(resolvedTenantId, 'disbursement_requested', {
      disbursementId: disbursement.id,
      amount: requestedAmount.toString(),
      currency: ledger.currency,
    })

    return {
      success: true,
      disbursementId: disbursement.id,
      expiresAt: disbursement.otpExpiresAt,
    }
  }

  // async confirmDisbursement(
  //   authorization: string | undefined,
  //   body: { tenantId?: string; disbursementId?: string; otp?: string },
  // ) {
  //   const tenantId = await this.resolveTenantId(authorization, body.tenantId)
  //   if (!body.disbursementId || !body.otp) throw new BadRequestException('Missing disbursement OTP details')

  //   const disbursement = await prisma.disbursement.findFirst({
  //     where: { id: body.disbursementId, tenantId },
  //     include: { tenant: { include: { owner: { include: { application: true } } } }, ledger: true },
  //   })
  //   if (!disbursement) throw new NotFoundException('Disbursement request not found')
  //   if (disbursement.status !== 'pending_otp') throw new BadRequestException('Disbursement is not awaiting OTP')
  //   if (!disbursement.otpExpiresAt || disbursement.otpExpiresAt.getTime() < Date.now()) {
  //     throw new BadRequestException('Disbursement OTP has expired')
  //   }
  //   if (disbursement.otpHash !== this.hashOtp(body.otp)) throw new BadRequestException('Invalid disbursement OTP')

  //   const amount = new Prisma.Decimal(disbursement.amount)
  //   const ledger = await prisma.merchantLedger.findUnique({ where: { id: disbursement.ledgerId } })
  //   if (!ledger || new Prisma.Decimal(ledger.balance).lt(amount)) {
  //     throw new BadRequestException('Ledger balance is no longer enough for this disbursement')
  //   }

  //   const method = this.normalizePayoutMethod(disbursement.tenant.payoutMethod || disbursement.status)
  //   const transfer = await this.moolreService.initiateTransfer({
  //     method,
  //     providerCode: disbursement.providerCode || '',
  //     amount: amount.toFixed(2),
  //     account: disbursement.account,
  //     externalRef: disbursement.externalRef,
  //     reference: `Seltra payout ${disbursement.tenant.name}`,
  //     receiverName: disbursement.accountName || undefined,
  //   })
  //   if (!transfer.success) throw new BadRequestException(transfer.error || 'Disbursement transfer failed')

  //   const [, tx] = await prisma.$transaction([
  //     prisma.merchantLedger.update({
  //       where: { id: disbursement.ledgerId },
  //       data: { balance: { decrement: amount } },
  //     }),
  //     prisma.ledgerTransaction.create({
  //       data: {
  //         ledgerId: disbursement.ledgerId,
  //         type: 'debit',
  //         amount,
  //         currency: disbursement.currency,
  //         description: 'Payout sent',
  //         meta: {
  //           disbursementId: disbursement.id,
  //           provider: disbursement.provider,
  //           account: disbursement.account,
  //           accountName: disbursement.accountName,
  //           transactionid: transfer.transactionid,
  //           testMode: transfer.testMode,
  //         } as unknown as Prisma.InputJsonValue,
  //       },
  //     }),
  //     prisma.disbursement.update({
  //       where: { id: disbursement.id },
  //       data: {
  //         status: 'paid',
  //         transactionId: transfer.transactionid,
  //         rawResponse: transfer.raw as Prisma.InputJsonValue,
  //         confirmedAt: new Date(),
  //         otpHash: null,
  //       },
  //     }),
  //   ])

  //   await this.markOrdersDisbursed(tenantId)
  //   void this.tenantEvents.recordForTenant(tenantId, 'disbursement_paid', {
  //     disbursementId: disbursement.id,
  //     amount: amount.toString(),
  //     currency: disbursement.currency,
  //     transactionid: transfer.transactionid,
  //     testMode: transfer.testMode,
  //   })
  //   void this.resendService.sendMerchantReceipt({
  //     to: disbursement.tenant.owner?.email || '',
  //     merchantName: disbursement.tenant.owner?.name,
  //     storeName: disbursement.tenant.name,
  //     amount: amount.toFixed(2),
  //     currency: disbursement.currency,
  //     account: disbursement.account,
  //     provider: disbursement.provider,
  //     reference: disbursement.externalRef,
  //   }).catch(() => null)
  //   void this.moolreService.sendSms({
  //     to: this.merchantPhoneFromTenant(disbursement.tenant),
  //     message: `Seltra payout sent: ${disbursement.currency} ${amount.toFixed(2)} to ${disbursement.provider || 'your payout account'}.`,
  //   })

  //   return { success: true, transaction: tx, disbursementId: disbursement.id, testMode: transfer.testMode }
  // }
  async confirmDisbursement(
    authorization: string | undefined,
    body: { tenantId?: string; disbursementId?: string; otp?: string },
  ) {
    const tenantId = await this.resolveTenantId(authorization, body.tenantId)
    if (!body.disbursementId || !body.otp) throw new BadRequestException('Missing disbursement OTP details')

    const disbursement = await prisma.disbursement.findFirst({
      where: { id: body.disbursementId, tenantId },
      include: { tenant: { include: { owner: { include: { application: true } } } }, ledger: true },
    })
    if (!disbursement) throw new NotFoundException('Disbursement request not found')

    // Idempotency guard #1: already fully completed — just tell the client it's done.
    if (disbursement.status === 'paid') {
      return { success: true, disbursementId: disbursement.id, alreadyProcessed: true }
    }

    if (disbursement.status !== 'pending_otp' && disbursement.status !== 'transfer_sent') {
      throw new BadRequestException('Disbursement is not awaiting OTP')
    }

    // Only check OTP/expiry if we haven't already sent the transfer to Moolre.
    // If status is 'transfer_sent', money already moved — we just need to finish
    // the ledger write below, regardless of OTP expiry.
    if (disbursement.status === 'pending_otp') {
      if (!disbursement.otpExpiresAt || disbursement.otpExpiresAt.getTime() < Date.now()) {
        throw new BadRequestException('Disbursement OTP has expired')
      }
      if (disbursement.otpHash !== this.hashOtp(body.otp)) throw new BadRequestException('Invalid disbursement OTP')
    }

    const amount = new Prisma.Decimal(disbursement.amount)
    const ledger = await prisma.merchantLedger.findUnique({ where: { id: disbursement.ledgerId } })
    if (!ledger) throw new BadRequestException('Ledger not found for this disbursement')

    let transactionId = disbursement.transactionId
    let transferRaw: unknown = disbursement.rawResponse
    let testMode = false

    // Idempotency guard #2: only call Moolre if we haven't already sent this transfer.
    if (disbursement.status === 'pending_otp') {
      if (new Prisma.Decimal(ledger.balance).lt(amount)) {
        throw new BadRequestException('Ledger balance is no longer enough for this disbursement')
      }

      // Claim the request first: of two confirms arriving together, only one may send money.
      const claimed = await prisma.disbursement.updateMany({
        where: { id: disbursement.id, status: 'pending_otp' },
        data: { status: 'sending' },
      })
      if (!claimed.count) throw new BadRequestException('This disbursement is already being processed')

      const method = this.normalizePayoutMethod(disbursement.tenant.payoutMethod || undefined)
      const transfer = await this.moolreService.initiateTransfer({
        method,
        providerCode: disbursement.providerCode || '',
        amount: amount.toFixed(2),
        account: disbursement.account,
        externalRef: disbursement.externalRef,
        reference: `Seltra payout ${disbursement.tenant.name}`,
        receiverName: disbursement.accountName || undefined,
      })
      if (!transfer.success) {
        await prisma.disbursement.update({ where: { id: disbursement.id }, data: { status: 'pending_otp' } })
        throw new BadRequestException(transfer.error || 'Disbursement transfer failed')
      }

      transactionId = transfer.transactionid ?? null
      transferRaw = transfer.raw as Prisma.InputJsonValue
      testMode = Boolean(transfer.testMode)

      // Persist immediately — money has now moved. Even if the ledger
      // transaction below throws, we will never call initiateTransfer
      // again for this disbursement (status is no longer 'pending_otp').
      await prisma.disbursement.update({
        where: { id: disbursement.id },
        data: {
          status: 'transfer_sent',
          transactionId,
          rawResponse: transferRaw as Prisma.InputJsonValue,
          otpHash: null,
        },
      })
    }

    const [, tx] = await prisma.$transaction([
      prisma.merchantLedger.update({
        where: { id: disbursement.ledgerId },
        data: { balance: { decrement: amount } },
      }),
      prisma.ledgerTransaction.create({
        data: {
          ledgerId: disbursement.ledgerId,
          type: 'debit',
          amount,
          currency: disbursement.currency,
          description: 'Payout sent',
          meta: {
            disbursementId: disbursement.id,
            provider: disbursement.provider,
            account: disbursement.account,
            accountName: disbursement.accountName,
            transactionid: transactionId,
            testMode,
          } as unknown as Prisma.InputJsonValue,
        },
      }),
      prisma.disbursement.update({
        where: { id: disbursement.id },
        data: {
          status: 'paid',
          confirmedAt: new Date(),
        },
      }),
    ])

    await this.markOrdersDisbursed(tenantId)
    void this.tenantEvents.recordForTenant(tenantId, 'disbursement_paid', {
      disbursementId: disbursement.id,
      amount: amount.toString(),
      currency: disbursement.currency,
      transactionid: transactionId,
      testMode,
    })
    void this.resendService.sendMerchantReceipt({
      to: disbursement.tenant.owner?.email || '',
      merchantName: disbursement.tenant.owner?.name,
      storeName: disbursement.tenant.name,
      amount: amount.toFixed(2),
      currency: disbursement.currency,
      account: disbursement.account,
      provider: disbursement.provider,
      reference: disbursement.externalRef,
    }).catch(() => null)
    void this.moolreService.sendSms({
      to: this.merchantPhoneFromTenant(disbursement.tenant),
      message: `Seltra payout sent: ${disbursement.currency} ${amount.toFixed(2)} to ${disbursement.provider || 'your payout account'}.`,
    }).then((sms) => {
      if (!sms.success) {
        console.error('[Payment] payout confirmation SMS failed:', sms.error, sms.raw)
      }
    }).catch((err) => {
      console.error('[Payment] payout confirmation SMS error:', err)
    })

    return { success: true, transaction: tx, disbursementId: disbursement.id, testMode }
  }
  

  async getMerchantSales(authorization: string | undefined, page = 1, perPage = 20, tenantId?: string, range?: string) {
    const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
    const skip = (page - 1) * perPage
    // The same window the Dashboard and Analytics totals use, so the list and the numbers above it always agree.
    const bounds = range && range !== 'all' ? rangeBounds(range as Range, new Date()) : null
    const where = { tenantId: resolvedTenantId, merchantAmount: { not: null }, ...(bounds ? { createdAt: { gte: bounds.start, lt: bounds.end } } : {}) }
    const [orders, total] = await Promise.all([
      prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: perPage }),
      prisma.order.count({ where }),
    ])
    return {
      data: orders.map((order) => ({ ...order, items: order.items })),
      total, page, perPage,
    }
  }

  async getMerchantCustomers(authorization?: string, tenantId?: string, pageInput = 1, perPageInput = 10) {
    const resolvedTenantId = await this.resolveTenantId(authorization, tenantId)
    const page = Math.max(1, pageInput)
    const perPage = Math.min(50, Math.max(1, perPageInput))
    const where = { tenantId: resolvedTenantId }
    const customers = await prisma.customer.findMany({
      where,
      include: {
        orders: { where: { merchantAmount: { not: null } }, orderBy: { createdAt: 'desc' } },
      },
      orderBy: { updatedAt: 'desc' },
      skip: (page - 1) * perPage,
      take: perPage,
    })
    const total = await prisma.customer.count({ where })

    const data = customers.map((customer) => {
      const totalSpent = customer.orders.reduce((sum, order) => sum.add(order.totalAmount), new Prisma.Decimal(0))
      const lastOrder = customer.orders[0]
      return {
        id: customer.id, tenantId: customer.tenantId, name: customer.name, email: customer.email,
        phone: customer.phone, address: customer.address, city: customer.city, country: customer.country,
        marketingOptIn: customer.marketingOptIn, orderCount: customer.orders.length, totalSpent,
        currency: lastOrder?.currency || 'GHS', lastOrderAt: lastOrder?.createdAt,
        isRecurring: customer.orders.length > 1, createdAt: customer.createdAt, updatedAt: customer.updatedAt,
      }
    })
    return { data, total, page, perPage }
  }

  async resolveTenantId(authorization?: string, requestedTenantId?: string) {
    const userId = await this.userIdFromAuth(authorization)
    if (requestedTenantId) {
      const tenant = await prisma.tenant.findFirst({ where: { id: requestedTenantId, ownerId: userId } })
      if (!tenant) throw new NotFoundException('Store not found')
      return tenant.id
    }
    const tenant = await prisma.tenant.findFirst({ where: { ownerId: userId }, orderBy: { updatedAt: 'desc' } })
    if (!tenant) throw new NotFoundException('No store found for this merchant')
    return tenant.id
  }

  private normalizeItems(items: CheckoutItem[]): NormalizedCheckoutItem[] {
    return (items || []).map((item) => {
      const product = item.product || {}
      const price = Number(item.price ?? product.price ?? 0)
      const quantity = Number(item.quantity || 1)
      return {
        ...(item.type ? { type: item.type } : {}),
        productId: item.productId || product.id,
        productName: item.name || product.name || 'Product',
        quantity, price,
        ...(item.selectedVariants ? { selectedVariants: item.selectedVariants } : {}),
        ...(item.deliveryTier ? { deliveryTier: item.deliveryTier } : {}),
      }
    })
  }

  private withDeliveryTier(items: NormalizedCheckoutItem[], deliveryTier?: DeliveryTierSelection): NormalizedCheckoutItem[] {
    if (!deliveryTier?.id) return items
    const price = Number(deliveryTier.priceFrom || 0)
    return [
      ...items,
      {
        type: 'delivery_tier',
        productId: `delivery:${deliveryTier.id}`,
        productName: deliveryTier.label,
        quantity: 1,
        price,
        deliveryTier,
      },
    ]
  }

  private verifyWebhookSignature(payload: WebhookPayload, signature?: string) {
    const secret = process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY
    if (!secret) return
    const expected = createHmac('sha512', secret).update(JSON.stringify(payload)).digest('hex')
    if (!signature || signature !== expected) throw new UnauthorizedException('Invalid Paystack signature')
  }

  private async upsertCustomer(tenantId: string, email: string, name?: string, details: CustomerDetails = {}) {
    const normalizedEmail = email.trim().toLowerCase()
    return prisma.customer.upsert({
      where: { tenantId_email: { tenantId, email: normalizedEmail } },
      update: {
        name: name || undefined, phone: details.customerPhone || undefined,
        address: details.shippingAddress || undefined, city: details.shippingCity || undefined,
        country: details.shippingCountry || undefined, marketingOptIn: Boolean(details.marketingOptIn),
      },
      create: {
        tenantId, email: normalizedEmail, name: name || '',
        phone: details.customerPhone, address: details.shippingAddress,
        city: details.shippingCity, country: details.shippingCountry,
        marketingOptIn: Boolean(details.marketingOptIn),
      },
    })
  }

  private customerDetailsFromMetadata(metadata?: WebhookMetadata): CustomerDetails {
    return {
      customerPhone: metadata?.customerPhone, shippingAddress: metadata?.shippingAddress,
      shippingCity: metadata?.shippingCity, shippingCountry: metadata?.shippingCountry,
      marketingOptIn: Boolean(metadata?.marketingOptIn),
    }
  }

  private customerDetailsFromRecord(metadata?: Record<string, unknown>): CustomerDetails {
    return {
      customerPhone: this.stringFromMeta(metadata, 'customerPhone'),
      shippingAddress: this.stringFromMeta(metadata, 'shippingAddress'),
      shippingCity: this.stringFromMeta(metadata, 'shippingCity'),
      shippingCountry: this.stringFromMeta(metadata, 'shippingCountry'),
      marketingOptIn: Boolean(metadata?.marketingOptIn),
    }
  }

  private checkoutItemsFromMetadata(metadata?: Record<string, unknown>, fallback?: unknown) {
    const items = Array.isArray(metadata?.items) ? metadata.items : Array.isArray(metadata?.cart) ? metadata.cart : fallback
    return this.parseJsonItems(items)
  }

  private parseJsonItems(items: unknown) { return Array.isArray(items) ? items : [] }

  private stringFromMeta(metadata: Record<string, unknown> | undefined, key: string) {
    const value = metadata?.[key]
    return typeof value === 'string' ? value : undefined
  }

  private async userIdFromAuth(authorization?: string) {
    const token = authorization?.replace(/^Bearer\s+/i, '')
    if (!token) throw new UnauthorizedException('Missing bearer token')
    try {
      const payload = await this.jwtService.verifyAsync<{ sub: string }>(token, {
        secret: process.env.JWT_SECRET || 'change-me',
      })
      return payload.sub
    } catch {
      throw new UnauthorizedException('Invalid bearer token')
    }
  }

  private normalizePayoutMethod(method?: string): PayoutMethod {
    const value = (method || '').toLowerCase().replace(/[\s-]+/g, '_')
    if (value === 'bank' || value === 'bank_transfer') return 'bank'
    if (value === 'mobile_money' || value === 'momo') return 'mobile_money'
    throw new BadRequestException('Unsupported payout method')
  }

  private async resolvePayoutProvider(method: PayoutMethod, providerCode?: string) {
    const key = (providerCode || '').toLowerCase()
    if (method === 'bank') {
      const live = (await this.moolreService.listBanks()).find((bank) => bank.code.toLowerCase() === key)
      if (live) return live
    }
    const direct = method === 'bank' ? GHANA_BANKS.get(key) : GHANA_TELCOS.get(key)
    const byCode = Array.from(method === 'bank' ? GHANA_BANKS.values() : GHANA_TELCOS.values())
      .find((provider) => provider.code.toLowerCase() === key)
    const provider = direct || byCode
    if (!provider) throw new BadRequestException('Unsupported payout provider for Ghana')
    return provider
  }

  private normalizeAccount(account?: string) {
    const cleaned = (account || '').replace(/[^\d]/g, '')
    if (cleaned.length < 8) throw new BadRequestException('Enter a valid payout account number')
    return cleaned
  }

  private payoutFromTenant(tenant: {
    payoutMethod?: string | null
    payoutProvider?: string | null
    payoutProviderCode?: string | null
    payoutAccount?: string | null
    payoutAccountName?: string | null
    payoutValidatedAt?: Date | null
  }) {
    return {
      method: tenant.payoutMethod,
      provider: tenant.payoutProvider,
      providerCode: tenant.payoutProviderCode,
      account: tenant.payoutAccount,
      accountName: tenant.payoutAccountName,
      validatedAt: tenant.payoutValidatedAt,
    }
  }

  private hashOtp(otp: string) {
    return createHash('sha256').update(`${process.env.JWT_SECRET || 'change-me'}:${otp}`).digest('hex')
  }

  private merchantPhoneFromTenant(tenant: { owner?: { application?: { phone?: string | null } | null } | null }) {
    return tenant.owner?.application?.phone
  }

  private async markOrdersDisbursed(tenantId: string) {
    await prisma.order.updateMany({
      where: { tenantId, merchantAmount: { not: null }, disbursed: false },
      data: { disbursed: true, disbursedAt: new Date() },
    })
  }

  private customerNameFromPayload(payload: WebhookPayload) {
    return [payload.data?.customer?.first_name, payload.data?.customer?.last_name].filter(Boolean).join(' ')
  }
}
