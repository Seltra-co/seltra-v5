// Read-only: whose money is in the general payment wallet. Run before operations moves Seltra's share out.
//   node scripts/wallet-report.js
const { PrismaClient } = require('@prisma/client')

const prisma = new PrismaClient()
const ghs = (value) => `GHS ${Number(value ?? 0).toFixed(2)}`

async function main() {
  const [merchants, fees, unrecorded, ledgers] = await Promise.all([
    prisma.merchantLedger.aggregate({ _sum: { balance: true } }),
    prisma.platformFee.groupBy({ by: ['mode', 'status'], _sum: { feeAmount: true }, _count: { _all: true } }),
    prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM "LedgerTransaction" t
      WHERE t.type = 'credit' AND t."orderId" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "PlatformFee" f WHERE f."orderId" = t."orderId")`,
    prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM "MerchantLedger" l
      WHERE l.balance <> (SELECT COALESCE(SUM(CASE WHEN t.type = 'credit' THEN t.amount ELSE -t.amount END), 0)
        FROM "LedgerTransaction" t WHERE t."ledgerId" = l.id)`,
  ])

  console.log(`Held for merchants (all ledger balances): ${ghs(merchants._sum.balance)}`)
  console.log('Seltra fees:')
  for (const row of fees) console.log(`  ${row.status.padEnd(10)} ${row.mode.padEnd(10)} ${row._count._all} orders  ${ghs(row._sum.feeAmount)}`)
  console.log("Only 'collected' fees are real money that may be moved to Seltra's bank.")
  console.log(`Paid orders without a fee record: ${unrecorded[0].count}`)
  console.log(`Merchant balances that do not match their transactions: ${ledgers[0].count}`)
  if (unrecorded[0].count || ledgers[0].count) process.exitCode = 1
}

main().finally(() => prisma.$disconnect())
