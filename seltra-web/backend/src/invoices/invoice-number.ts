import { ConflictException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { prisma } from '../db'

/** The next free invoice number for a store: one more than the highest used, so a deleted invoice never makes a repeat. */
export async function nextInvoiceNumber(tenantId: string, skip = 0) {
  const [latest, count] = await Promise.all([
    prisma.invoice.findMany({ where: { tenantId }, select: { number: true }, orderBy: { createdAt: 'desc' }, take: 25 }),
    prisma.invoice.count({ where: { tenantId } }),
  ])
  const highest = latest.reduce((max, row) => Math.max(max, Number(row.number.match(/(\d+)$/)?.[1] ?? 0)), 0)
  return `INV-${String(Math.max(highest, count) + 1 + skip).padStart(5, '0')}`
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
