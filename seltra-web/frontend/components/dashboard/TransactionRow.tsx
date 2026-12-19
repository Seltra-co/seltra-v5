'use client'

// One line of the merchant's money: what came in, what was paid out, and what the balance was afterwards.
import { ArrowDownLeft, ArrowUpRight, RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'

export type Transaction = {
  id: string
  type: string
  amount: string | number
  currency: string
  createdAt: string
  balanceAfter?: string | number | null
  order?: { customerName?: string | null; customerEmail?: string | null; paymentRef?: string | null; paystackRef?: string | null } | null
  orderId?: string | null
  meta?: { provider?: string; account?: string; accountName?: string; [key: string]: unknown } | null
}

export const TRANSACTION_COLUMNS = 'md:grid-cols-[2.1fr_.9fr_.9fr_.9fr_.9fr]'

const KINDS = {
  credit: { icon: ArrowDownLeft, tint: 'bg-[#3ddc84]/15 text-[#3ddc84]', label: 'Credit', sign: '+', amount: 'text-[#3ddc84]' },
  debit: { icon: ArrowUpRight, tint: 'bg-amber-400/15 text-amber-300', label: 'Debit', sign: '−', amount: 'text-white' },
  refund: { icon: RotateCcw, tint: 'bg-sky-400/15 text-sky-300', label: 'Refund', sign: '−', amount: 'text-white' },
} as const

export function TransactionRow({ tx, money, orderRef }: { tx: Transaction; money: (value: string | number, currency?: string) => string; orderRef: (ref: string) => string }) {
  const kind = KINDS[tx.type as keyof typeof KINDS] ?? KINDS.debit
  const Icon = kind.icon
  const payout = tx.type === 'debit'
  const who = tx.order?.customerName || tx.order?.customerEmail
  const title = payout ? `Payout to ${tx.meta?.accountName || tx.meta?.provider || 'your account'}` : who ? `Payment from ${who}` : 'Order payment'
  const account = String(tx.meta?.account ?? '')
  const detail = payout
    ? [tx.meta?.provider, account ? `••${account.slice(-4)}` : ''].filter(Boolean).join(' ')
    : tx.orderId ? `Order ${orderRef(tx.order?.paymentRef || tx.order?.paystackRef || tx.orderId)}` : ''
  const at = new Date(tx.createdAt)
  const date = at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const amount = `${kind.sign}${money(tx.amount, tx.currency)}`
  const status = (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#3ddc84]/10 px-2.5 py-1 text-[11px] font-medium text-[#3ddc84]">
      <span className="h-1.5 w-1.5 rounded-full bg-[#3ddc84]" /> Completed
    </span>
  )
  const balance = tx.balanceAfter === null || tx.balanceAfter === undefined ? '—' : money(tx.balanceAfter, tx.currency)

  return (
    <div className={cn('group px-4 py-3.5 text-sm transition-colors hover:bg-white/[0.04] md:grid md:items-center md:gap-3 md:px-5', TRANSACTION_COLUMNS)}>
      <div className="flex min-w-0 items-center gap-3">
        <span className={cn('grid h-10 w-10 flex-shrink-0 place-items-center rounded-full transition-transform duration-200 group-hover:scale-110', kind.tint)}><Icon className="h-[18px] w-[18px]" /></span>
        <div className="min-w-0 flex-1">
          <div className="break-words font-medium md:truncate" title={title}>{title}</div>
          <div className="text-[12px] text-white/50 md:truncate">{[kind.label, detail].filter(Boolean).join(' · ')}</div>
        </div>
        <div className={cn('flex-shrink-0 font-semibold tabular-nums md:hidden', kind.amount)}>{amount}</div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 pl-[52px] text-[12px] text-white/50 md:hidden">
        <span>{date}, {time}</span>
        <span className="tabular-nums">Balance {balance}</span>
      </div>
      <div className={cn('hidden min-w-0 truncate font-semibold tabular-nums md:block', kind.amount)}>{amount}</div>
      <div className="hidden min-w-0 md:block">{status}</div>
      <div className="hidden min-w-0 truncate tabular-nums text-white/80 md:block">{balance}</div>
      <div className="hidden min-w-0 md:block">
        <div className="truncate text-[13px] text-white/80">{date}</div>
        <div className="truncate text-[12px] text-white/45">{time}</div>
      </div>
    </div>
  )
}
