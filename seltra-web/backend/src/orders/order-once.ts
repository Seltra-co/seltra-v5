import { Prisma } from '@prisma/client'
import { prisma } from '../db'

/**
 * Makes the order for a payment reference once. The browser coming back from the payment page and the provider's own
 * notice both arrive at about the same time; without the lock each finds "no order yet" and each makes one, so the
 * customer is charged once and the merchant sees two orders and stock goes down twice. The second one waits for the
 * first, then finds its order and returns it with created=false.
 */
export async function createOrderOnce(reference: string, data: Prisma.OrderUncheckedCreateInput) {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'order-ref:' + reference}))`
      const existing = await tx.order.findFirst({ where: { paymentRef: reference } })
      if (existing) return { order: existing, created: false }
      return { order: await tx.order.create({ data }), created: true }
    }, { timeout: 15_000 })
  } catch (error) {
    // The database's own one-order-per-reference rule is the last line: if it trips, the order exists, so return it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.order.findFirst({ where: { paymentRef: reference } })
      if (existing) return { order: existing, created: false }
    }
    throw error
  }
}
