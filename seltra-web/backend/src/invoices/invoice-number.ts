import { ConflictException, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { prisma } from '../db'

/**
 * The next invoice number for a store. The store's counter only goes up, so deleting an invoice never hands its number
 * to the next one, and the single UPDATE takes the store's row lock, so two invoices made at once get different numbers.
 * The counter starts from whatever the store already has, in case invoices exist from before the counter did.
 */
export async function nextInvoiceNumber(tenantId: string, skip = 0) {
  const [latest, count] = await Promise.all([
    prisma.invoice.findMany({ where: { tenantId }, select: { number: true }, orderBy: { createdAt: 'desc' }, take: 25 }),
    prisma.invoice.count({ where: { tenantId } }),
  ])
  const floor = latest.reduce((max, row) => Math.max(max, Number(row.number.match(/(\d+)$/)?.[1] ?? 0)), Math.max(0, count))
  const rows = await prisma.$queryRaw<Array<{ invoiceCounter: number }>>`UPDATE "Tenant" SET "invoiceCounter" = GREATEST("invoiceCounter", ${floor}) + 1 + ${skip} WHERE "id" = ${tenantId} RETURNING "invoiceCounter"`
  if (!rows[0]) throw new NotFoundException('Store not found')
  return `INV-${String(rows[0].invoiceCounter).padStart(5, '0')}`
}

/**
 * Makes an invoice with a number nobody else holds. Two invoices made at the same moment read the same "last number";
 * the unique (store, number) rule stops the second, which takes the next free number and tries again.
 * `alreadyMade` answers a clash on the invoice's own id (the same request arriving twice): it returns the first one.
 */
export async function createWithFreeNumber<T>(
  tenantId: string,
  create: (number: string) => Promise<T>,
  alreadyMade?: () => Promise<T | null>,
): Promise<T> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await create(await nextInvoiceNumber(tenantId, attempt))
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error
      const first = await alreadyMade?.()
      if (first) return first
    }
  }
  throw new ConflictException('Could not number this invoice just now. Please try again.')
}
