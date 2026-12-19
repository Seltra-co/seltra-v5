import { Prisma } from '@prisma/client'
import { prisma } from '../db'

/**
 * Makes the order for a payment reference once. The browser coming back from the payment page and the provider's own
 * notice both arrive at about the same time; without the lock each finds "no order yet" and each makes one, so the
 * customer is charged once and the merchant sees two orders and stock goes down twice. The second one waits for the
 * first, then finds its order and returns it with created=false.
 */
export async function createOrderOnce(reference: string, data: Prisma.OrderUncheckedCreateInput) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'order-ref:' + reference}))`
    const existing = await tx.order.findFirst({ where: { paystackRef: reference } })
    if (existing) return { order: existing, created: false }
    return { order: await tx.order.create({ data }), created: true }
  }, { timeout: 15_000 })
}
