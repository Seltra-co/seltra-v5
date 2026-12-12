'use client'

// The merchant's notifications: the dropdown under the bell and the full page behind "See all notifications".
import { useState } from 'react'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Bell, CalendarDays, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, FileText, History, Megaphone, Package, ShieldCheck, ShoppingBag, Truck, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export type NotificationItem = {
  id: string
  type: string
  /** The raw activity behind it (order_placed, disbursement_paid, ...). */
  event?: string
  title: string
  body: string
  createdAt: string
  readAt?: string | null
}

export const DASHBOARD_NAVIGATE_EVENT = 'seltra:navigate'
export const openDashboardTab = (tab: string) => window.dispatchEvent(new CustomEvent(DASHBOARD_NAVIGATE_EVENT, { detail: { tab } }))

type Look = { icon: LucideIcon; tint: string; action?: { label: string; tab: string } }

const GREEN = 'bg-[#3ddc84]/15 text-[#3ddc84]'
const LOOKS: Record<string, Look> = {
  order_placed: { icon: ShoppingBag, tint: 'bg-violet-400/15 text-violet-300', action: { label: 'View order', tab: 'orders' } },
  payment_received: { icon: ArrowDownLeft, tint: GREEN, action: { label: 'View sale', tab: 'sales' } },
  invoice_paid: { icon: ArrowDownLeft, tint: GREEN, action: { label: 'View invoice', tab: 'invoices' } },
  order_status_updated: { icon: Truck, tint: 'bg-sky-400/15 text-sky-300', action: { label: 'View order', tab: 'orders' } },
  order_reminder: { icon: Truck, tint: 'bg-amber-400/15 text-amber-300', action: { label: 'View orders', tab: 'orders' } },
  disbursement_requested: { icon: ArrowUpRight, tint: 'bg-amber-400/15 text-amber-300', action: { label: 'View payments', tab: 'payments' } },
  disbursement_paid: { icon: ArrowUpRight, tint: 'bg-amber-400/15 text-amber-300', action: { label: 'View payments', tab: 'payments' } },
  invoice_created: { icon: FileText, tint: 'bg-sky-400/15 text-sky-300', action: { label: 'View invoice', tab: 'invoices' } },
  invoice_sent: { icon: FileText, tint: 'bg-sky-400/15 text-sky-300', action: { label: 'View invoice', tab: 'invoices' } },
  product_added: { icon: Package, tint: 'bg-violet-400/15 text-violet-300', action: { label: 'View products', tab: 'products' } },
  login: { icon: ShieldCheck, tint: 'bg-blue-400/15 text-blue-300', action: { label: 'Review security', tab: 'account' } },
}
const FALLBACK: Look = { icon: Megaphone, tint: 'bg-white/10 text-white/70' }
const lookOf = (item: NotificationItem) => LOOKS[item.event ?? ''] ?? FALLBACK

function age(value: string) {
  const at = new Date(value)
  const minutes = Math.floor((Date.now() - at.getTime()) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function Row({ item, index, compact, onOpen }: { item: NotificationItem; index: number; compact?: boolean; onOpen?: () => void }) {
  const look = lookOf(item)
  const Icon = look.icon
  const unread = !item.readAt
  return (
    <button
      type="button"
      onClick={() => { if (look.action) { onOpen?.(); openDashboardTab(look.action.tab) } }}
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
      className={cn('group relative flex w-full gap-3 rounded-xl text-left transition-colors duration-200 animate-in fade-in slide-in-from-bottom-1 fill-mode-backwards hover:bg-white/[0.05]', compact ? 'px-4 py-3' : 'px-4 py-3.5 sm:px-5', !look.action && 'cursor-default')}
    >
      {unread && <span aria-label="Unread" className="absolute left-1.5 top-7 h-1.5 w-1.5 rounded-full bg-[#3ddc84]" />}
      <span className={cn('grid h-10 w-10 flex-shrink-0 place-items-center rounded-full transition-transform duration-200 group-hover:scale-110', look.tint)}><Icon className="h-[18px] w-[18px]" /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className={cn('truncate text-[13.5px]', unread ? 'font-semibold text-white' : 'font-medium text-white/85')}>{item.title}</span>
          <span className="flex-shrink-0 text-[11px] tabular-nums text-white/40">{age(item.createdAt)}</span>
        </span>
        <span className={cn('mt-0.5 block text-[12.5px] leading-relaxed text-white/55', compact && 'line-clamp-2')}>{item.body}</span>
        {look.action && (
          <span className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-[#3ddc84]">{look.action.label} <ArrowRight className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-1" /></span>
        )}
      </span>
    </button>
  )
}

const Empty = ({ text }: { text: string }) => (
  <div className="grid justify-items-center gap-3 px-6 py-10 text-center">
    <span className="grid h-12 w-12 place-items-center rounded-full bg-white/5 text-white/40"><Bell className="h-5 w-5" /></span>
    <p className="max-w-[16rem] text-[13px] leading-relaxed text-white/55">{text}</p>
  </div>
)

const Group = ({ label }: { label: string }) => <div className="px-4 pb-1 pt-3 text-[11px] font-medium text-white/40 sm:px-5">{label}</div>

export function NotificationPanel({ items, loading, onMarkAllRead, onClose }: { items: NotificationItem[]; loading: boolean; onMarkAllRead: () => void; onClose: () => void }) {
  const unread = items.filter((item) => !item.readAt)
  const earlier = items.filter((item) => item.readAt)
  const shown = 12
  return (
    <div className="notification-popover fixed left-3 right-3 top-16 z-50 flex max-h-[min(70dvh,560px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1b1d1c] text-left text-white shadow-[0_28px_70px_-20px_rgba(0,0,0,0.75)] animate-in fade-in zoom-in-95 slide-in-from-top-2 duration-200 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px]">
      <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-3.5">
        <div className="flex items-center gap-2">
          <h2 className="text-[16px] font-semibold">Notifications</h2>
          {unread.length > 0 && <span className="rounded-full bg-[#3ddc84] px-2 py-0.5 text-[11px] font-semibold text-[#0d2416]">{unread.length} new</span>}
        </div>
        <button type="button" onClick={onMarkAllRead} disabled={!unread.length} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] text-white/65 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent">
          <CheckCheck className="h-3.5 w-3.5" /> Mark all read
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1">
        {items.length === 0 ? (
          <Empty text={loading ? 'Loading your notifications…' : 'Orders, payments, payouts and security alerts will appear here.'} />
        ) : (
          <>
            {unread.length > 0 && <Group label="New" />}
            {unread.slice(0, shown).map((item, index) => <Row key={item.id} item={item} index={index} compact onOpen={onClose} />)}
            {earlier.length > 0 && unread.length < shown && <Group label="Earlier" />}
            {earlier.slice(0, Math.max(0, shown - unread.length)).map((item, index) => <Row key={item.id} item={item} index={unread.length + index} compact onOpen={onClose} />)}
          </>
        )}
      </div>
      <button type="button" onClick={() => { onClose(); openDashboardTab('notifications') }} className="group flex items-center justify-center gap-1.5 border-t border-white/10 py-3 text-[13px] font-semibold text-white/85 transition-colors hover:bg-white/5 hover:text-[#3ddc84]">
        See all notifications <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-1" />
      </button>
    </div>
  )
}

type GroupBy = 'time' | 'event'
type Section = { key: string; label: string; icon: LucideIcon; tint: string; rows: NotificationItem[] }

const PAGE_SIZE = 5
const DAY = 86_400_000

const TIME_SECTIONS = [
  { key: 'today', label: 'Today', icon: CalendarDays, tint: GREEN },
  { key: 'yesterday', label: 'Yesterday', icon: CalendarDays, tint: 'bg-sky-400/15 text-sky-300' },
  { key: 'week', label: 'Earlier this week', icon: History, tint: 'bg-violet-400/15 text-violet-300' },
  { key: 'month', label: 'Earlier this month', icon: History, tint: 'bg-amber-400/15 text-amber-300' },
  { key: 'older', label: 'Older', icon: History, tint: 'bg-white/10 text-white/70' },
]

// Keyed by the notification's `type`; anything unknown lands in the last one.
const EVENT_SECTIONS = [
  { key: 'order', label: 'Orders', icon: ShoppingBag, tint: 'bg-violet-400/15 text-violet-300' },
  { key: 'payment', label: 'Payments', icon: ArrowDownLeft, tint: GREEN },
  { key: 'payout', label: 'Payouts', icon: ArrowUpRight, tint: 'bg-amber-400/15 text-amber-300' },
  { key: 'invoice', label: 'Invoices', icon: FileText, tint: 'bg-sky-400/15 text-sky-300' },
  { key: 'product', label: 'Products', icon: Package, tint: 'bg-violet-400/15 text-violet-300' },
  { key: 'security', label: 'Sign-ins and security', icon: ShieldCheck, tint: 'bg-blue-400/15 text-blue-300' },
  { key: 'announcement', label: 'Store and Seltra updates', icon: Megaphone, tint: 'bg-white/10 text-white/70' },
]

function timeKey(value: string) {
  const startOfToday = new Date().setHours(0, 0, 0, 0)
  const at = new Date(value).getTime()
  if (at >= startOfToday) return 'today'
  if (at >= startOfToday - DAY) return 'yesterday'
  if (at >= startOfToday - 6 * DAY) return 'week'
  if (at >= startOfToday - 29 * DAY) return 'month'
  return 'older'
}

const eventKey = (type: string) => (EVENT_SECTIONS.some((section) => section.key === type) ? type : 'announcement')

function sectionsOf(items: NotificationItem[], by: GroupBy): Section[] {
  return (by === 'time' ? TIME_SECTIONS : EVENT_SECTIONS)
    .map((section) => ({ ...section, rows: items.filter((item) => (by === 'time' ? timeKey(item.createdAt) : eventKey(item.type)) === section.key) }))
    .filter((section) => section.rows.length > 0)
}

/** One collapsible group, a few rows at a time so the page never becomes an endless scroll. */
function SectionCard({ section, open, onToggle }: { section: Section; open: boolean; onToggle: () => void }) {
  const [page, setPage] = useState(0)
  const pages = Math.ceil(section.rows.length / PAGE_SIZE)
  const current = Math.min(page, pages - 1)
  const start = current * PAGE_SIZE
  const rows = section.rows.slice(start, start + PAGE_SIZE)
  const unread = section.rows.filter((item) => !item.readAt).length
  const Icon = section.icon
  const arrow = 'grid h-8 w-8 place-items-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent'
  return (
    <section className={cn('overflow-hidden rounded-2xl border bg-[#1f211f] transition-colors duration-200', open ? 'border-[#3ddc84]/30' : 'border-white/10 hover:border-white/20')}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="group flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.04] sm:px-5">
        <span className={cn('grid h-9 w-9 flex-shrink-0 place-items-center rounded-full transition-transform duration-200 group-hover:scale-110', section.tint)}><Icon className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-white">{section.label}</span>
          <span className="block text-[12px] text-white/45">{section.rows.length} {section.rows.length === 1 ? 'notification' : 'notifications'}</span>
        </span>
        {unread > 0 && <span className="rounded-full bg-[#3ddc84] px-2 py-0.5 text-[11px] font-semibold text-[#0d2416]">{unread} new</span>}
        <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-white/45 transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="border-t border-white/10 px-1 py-1 animate-in fade-in slide-in-from-top-1 duration-200">
          {rows.map((item, index) => <Row key={item.id} item={item} index={index} />)}
          {pages > 1 && (
            <div className="flex items-center justify-between px-4 pb-1 pt-2 text-[12px] text-white/45">
              <span className="tabular-nums">{start + 1}–{start + rows.length} of {section.rows.length}</span>
              <span className="flex gap-1">
                <button type="button" aria-label="Newer" disabled={current === 0} onClick={() => setPage(current - 1)} className={arrow}><ChevronLeft className="h-4 w-4" /></button>
                <button type="button" aria-label="Older" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className={arrow}><ChevronRight className="h-4 w-4" /></button>
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function Switch<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string, number?]>; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-full bg-white/5 p-1">
      {options.map(([id, text, count]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)} className={cn('inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors', value === id ? 'bg-[#1f8f4a] text-white' : 'text-white/60 hover:text-white')}>
          {text}
          {!!count && <span className="grid min-w-5 place-items-center rounded-full bg-white/15 px-1 text-[11px]">{count}</span>}
        </button>
      ))}
    </div>
  )
}

export function NotificationsPage({ items, loading, onMarkAllRead }: { items: NotificationItem[]; loading: boolean; onMarkAllRead: () => void }) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [groupBy, setGroupBy] = useState<GroupBy>('time')
  // undefined: nothing chosen yet, so the first group is open. null: the merchant closed them all.
  const [openKey, setOpenKey] = useState<string | null | undefined>(undefined)
  const unreadCount = items.filter((item) => !item.readAt).length
  const shown = filter === 'unread' ? items.filter((item) => !item.readAt) : items
  const sections = sectionsOf(shown, groupBy)
  const open = openKey === null ? null : sections.find((section) => section.key === openKey)?.key ?? sections[0]?.key
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-4 py-5 sm:px-5">
        <h1 className="text-[1.7rem] font-semibold leading-tight tracking-[-0.03em] text-[#3ddc84] lg:text-[1.25rem]">Notifications</h1>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Switch label="Show" value={filter} onChange={(value) => { setFilter(value); setOpenKey(undefined) }} options={[['all', 'All'], ['unread', 'Unread', unreadCount]]} />
          <Switch label="Group" value={groupBy} onChange={(value) => { setGroupBy(value); setOpenKey(undefined) }} options={[['time', 'By time'], ['event', 'By event']]} />
          <button type="button" onClick={onMarkAllRead} disabled={!unreadCount} className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-[#3ddc84]/10 px-4 py-2 text-[13px] font-medium text-[#3ddc84] transition-colors hover:bg-[#3ddc84]/20 disabled:opacity-40">
            <CheckCheck className="h-4 w-4" /> Mark all as read
          </button>
        </div>
        <div className="mt-4 space-y-2.5">
          {sections.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#1f211f]">
              <Empty text={loading ? 'Loading your notifications…' : filter === 'unread' ? 'You have read everything.' : 'Orders, payments, payouts and security alerts will appear here.'} />
            </div>
          ) : sections.map((section) => (
            <SectionCard key={groupBy + filter + section.key} section={section} open={open === section.key} onToggle={() => setOpenKey(open === section.key ? null : section.key)} />
          ))}
        </div>
      </div>
    </div>
  )
}
