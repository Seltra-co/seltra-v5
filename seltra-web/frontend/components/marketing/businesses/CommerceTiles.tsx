import type { CSSProperties, ReactNode } from 'react'
import {
  BadgeCheck,
  BarChart3,
  Bell,
  CalendarCheck,
  Boxes,
  CreditCard,
  Globe,
  Megaphone,
  Package,
  Receipt,
  ShoppingBag,
  Truck,
  Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'

/** The commerce tools every Seltra store comes with, shown as a mosaic of small tiles around a live orders card. */

function Tile({ icon, title, tone = 'light', delay = 0, className, children }: {
  icon: ReactNode
  title: string
  tone?: 'light' | 'dark'
  delay?: number
  className?: string
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        'biz-tile flex flex-col rounded-2xl p-3.5 sm:p-4',
        tone === 'dark' ? 'site-dark-card text-white' : 'border border-white/80 bg-white/90 text-neutral-900 shadow-[0_18px_40px_-28px_rgba(6,40,22,0.55)] backdrop-blur',
        className,
      )}
      style={{ '--biz-delay': `${delay}ms` } as CSSProperties}
    >
      <span className={cn('flex h-8 w-8 items-center justify-center rounded-lg', tone === 'dark' ? 'bg-[#4ade80]/15 text-[#4ade80]' : 'bg-[#16a34a]/10 text-[#15803d]')}>{icon}</span>
      <p className="mt-2.5 text-[13px] font-semibold tracking-[-0.01em] sm:text-[14px]">{title}</p>
      <div className="mt-2.5 flex-1">{children}</div>
    </div>
  )
}

function Bar({ w, className }: { w: string; className?: string }) {
  return <span className={cn('block h-2 rounded-full bg-neutral-200', className)} style={{ width: w }} />
}

function Pill({ children, tone }: { children: ReactNode; tone: 'green' | 'amber' | 'dark' }) {
  return (
    <span className={cn(
      'rounded-full px-2 py-0.5 text-[10px] font-semibold',
      tone === 'green' && 'bg-[#16a34a]/12 text-[#15803d]',
      tone === 'amber' && 'bg-amber-100 text-amber-700',
      tone === 'dark' && 'bg-white/10 text-white/80',
    )}>{children}</span>
  )
}

function OrdersBoard() {
  const rows = [
    { name: 'Ama K.', face: '/seltra/community-1.webp', item: 'Shea butter · 500g', amount: 'GH₵ 80', status: 'Paid' },
    { name: 'Akosua O.', face: '/seltra/community-3.webp', item: 'Black soap · 3 bars', amount: 'GH₵ 90', status: 'Packing' },
    { name: 'Efua M.', face: '/seltra/community-4.webp', item: 'Gift bundle', amount: 'GH₵ 130', status: 'Delivered' },
  ]
  return (
    <div className="biz-tile feature-glow relative flex h-full flex-col overflow-hidden rounded-[1.5rem] p-4 pb-20 text-white sm:p-5 sm:pb-20" style={{ '--biz-delay': '120ms' } as CSSProperties}>
      <div className="flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full bg-white/30" />
        <span className="h-2 w-2 rounded-full bg-white/30" />
        <span className="h-2 w-2 rounded-full bg-white/30" />
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        <div>
          <p className="text-[18px] font-semibold tracking-[-0.02em] sm:text-[20px]">Orders</p>
          <p className="text-[12px] text-white/55">Today</p>
        </div>
        <div className="text-right">
          <p className="text-[11px] text-white/55">Sales today</p>
          <p className="text-[18px] font-semibold text-[#4ade80] sm:text-[20px]">GH₵ 1,240</p>
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-2">
        {rows.map((row) => (
          <div key={row.name} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2.5">
            {/* AI-generated portraits (no real people), the same faces as the dashboard's community card. */}
            <img src={row.face} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[#4ade80]/30" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{row.name}</span>
              <span className="block truncate text-[11px] text-white/50">{row.item}</span>
            </span>
            <span className="text-[13px] font-semibold">{row.amount}</span>
            <span className={cn('hidden rounded-full px-2 py-0.5 text-[10px] font-semibold sm:inline', row.status === 'Paid' ? 'bg-[#4ade80]/20 text-[#86efac]' : row.status === 'Packing' ? 'bg-amber-300/15 text-amber-200' : 'bg-white/10 text-white/70')}>{row.status}</span>
          </div>
        ))}
      </div>
      <div className="site-chip absolute bottom-4 right-4 flex items-center gap-2.5 rounded-xl px-3 py-2 text-left sm:bottom-5 sm:right-5">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#16a34a]/10 text-[#15803d]"><BadgeCheck className="h-4 w-4" /></span>
        <span className="leading-tight">
          <span className="block text-[12px] font-semibold text-neutral-900">New order paid</span>
          <span className="block text-[11px] text-neutral-500">GH₵ 130 · MTN MoMo</span>
        </span>
      </div>
    </div>
  )
}

export function CommerceTiles() {
  return (
    <div className="relative mx-auto w-full max-w-[1240px]" aria-label="Seltra commerce tools">
      {/* Desktop: tiles on both sides of the orders board. */}
      <div className="hidden grid-cols-[repeat(2,minmax(0,1fr))_minmax(0,2.9fr)_repeat(2,minmax(0,1fr))] gap-3 lg:grid">
        <div className="flex flex-col gap-3 pt-6">
          <Tile icon={<CreditCard className="h-4 w-4" />} title="Payments" delay={0}>
            <div className="flex flex-wrap gap-1"><Pill tone="green">MoMo</Pill><Pill tone="green">Card</Pill></div>
            <p className="mt-2 text-[12px] text-neutral-500">Paid out to you</p>
          </Tile>
          <Tile icon={<Users className="h-4 w-4" />} title="Customers" delay={180}>
            <div className="flex -space-x-2">{[2, 5, 1, 3].map((n) => <img key={n} src={`/seltra/community-${n}.webp`} alt="" className="h-7 w-7 rounded-full border-2 border-white object-cover" />)}<span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-[#16a34a] text-[9px] font-semibold text-white">+99</span></div>
          </Tile>
        </div>
        <div className="flex flex-col gap-3 pt-14">
          <Tile icon={<Receipt className="h-4 w-4" />} title="Invoices" delay={60}>
            <div className="flex items-center justify-between"><Bar w="55%" /><Pill tone="green">Paid</Pill></div>
            <div className="mt-2 flex items-center justify-between"><Bar w="45%" /><Pill tone="amber">Due</Pill></div>
          </Tile>
          <Tile icon={<CalendarCheck className="h-4 w-4" />} title="Bookings" tone="dark" delay={240}>
            <p className="text-[11px] text-white/60">Sat 10:00 · tyre change</p>
            <div className="mt-1.5"><Pill tone="dark">Deposit paid</Pill></div>
          </Tile>
        </div>
        <OrdersBoard />
        <div className="flex flex-col gap-3 pt-14">
          <Tile icon={<Megaphone className="h-4 w-4" />} title="Marketing" delay={90}>
            <p className="rounded-lg bg-[#16a34a]/8 px-2 py-1.5 text-[11px] font-medium text-[#15803d]">20% off · sent to 240</p>
          </Tile>
          <Tile icon={<Bell className="h-4 w-4" />} title="SMS & email" delay={270}>
            <Bar w="80%" /><Bar w="60%" className="mt-1.5" />
          </Tile>
        </div>
        <div className="flex flex-col gap-3 pt-6">
          <Tile icon={<BarChart3 className="h-4 w-4" />} title="Insights" delay={30}>
            <div className="flex h-12 items-end gap-1">{[40, 62, 48, 75, 58, 92].map((h, i) => <span key={i} className={cn('flex-1 rounded-sm', i === 5 ? 'bg-[#16a34a]' : 'bg-[#16a34a]/25')} style={{ height: `${h}%` }} />)}</div>
          </Tile>
          <Tile icon={<Boxes className="h-4 w-4" />} title="Stock" tone="dark" delay={210}>
            <p className="text-[11px] text-white/60">3 items running low</p>
          </Tile>
        </div>
      </div>

      {/* Phones and tablets: the board first, then a grid of tools. */}
      <div className="flex flex-col gap-3 lg:hidden">
        <OrdersBoard />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Tile icon={<CreditCard className="h-4 w-4" />} title="Payments"><div className="flex flex-wrap gap-1"><Pill tone="green">MoMo</Pill><Pill tone="green">Card</Pill></div></Tile>
          <Tile icon={<Receipt className="h-4 w-4" />} title="Invoices"><div className="flex items-center justify-between"><Bar w="50%" /><Pill tone="green">Paid</Pill></div></Tile>
          <Tile icon={<Megaphone className="h-4 w-4" />} title="Marketing"><p className="text-[11px] font-medium text-[#15803d]">20% off · sent to 240</p></Tile>
          <Tile icon={<CalendarCheck className="h-4 w-4" />} title="Bookings"><p className="text-[11px] font-medium text-[#15803d]">Fitting · Thu 13:00</p></Tile>
          <Tile icon={<BarChart3 className="h-4 w-4" />} title="Insights"><div className="flex h-8 items-end gap-1">{[40, 62, 48, 75, 92].map((h, i) => <span key={i} className="flex-1 rounded-sm bg-[#16a34a]/40" style={{ height: `${h}%` }} />)}</div></Tile>
          <Tile icon={<Boxes className="h-4 w-4" />} title="Stock" tone="dark"><p className="text-[11px] text-white/60">3 items running low</p></Tile>
        </div>
      </div>
    </div>
  )
}

/** The tools as a simple list, for the strip under the hero. */
export const commerceTools = [
  { icon: CreditCard, label: 'Payments' },
  { icon: Package, label: 'Orders' },
  { icon: CalendarCheck, label: 'Bookings' },
  { icon: Receipt, label: 'Invoices' },
  { icon: ShoppingBag, label: 'Products' },
  { icon: Users, label: 'Customers' },
  { icon: Megaphone, label: 'Marketing' },
  { icon: Truck, label: 'Delivery' },
  { icon: Globe, label: 'Your domain' },
] as const
