'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUp,
  BadgeCheck,
  Banknote,
  CheckCircle2,
  CreditCard,
  FileText,
  Globe,
  Lock,
  Mail,
  Package,
  Plus,
  Receipt,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Truck,
} from 'lucide-react'
import { cn } from '@/lib/utils'

/** True once the element has been on screen, and while it stays there; motion pauses when it scrolls away. */
function useLive<T extends Element>() {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    setReduced(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    const node = ref.current
    if (!node) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.25 })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { ref, live: visible && !reduced, seen: visible || reduced }
}

function useTicker(live: boolean, every: number) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!live) return
    const id = window.setInterval(() => setTick((value) => value + 1), every)
    return () => window.clearInterval(id)
  }, [live, every])
  return tick
}

type Item = { icon: ReactNode; title: string; detail: string; meta?: string }

/** A short feed of events where the newest slides in on top, the way activity arrives in a dashboard. */
function LiveFeed({ items, live, className }: { items: Item[]; live: boolean; className?: string }) {
  const tick = useTicker(live, 2600)
  const shown = 3
  const order = items.map((_, index) => (index - (tick % items.length) + items.length) % items.length)
  return (
    <div className={cn('relative', className)} style={{ height: shown * 58 - 6 }}>
      {items.map((item, index) => {
        const slot = order[index]
        const hidden = slot >= shown
        return (
          <div
            key={item.title + item.detail}
            className={cn(
              'absolute inset-x-0 flex items-center gap-3 rounded-2xl px-3.5 py-2.5 shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]',
              slot === 0 ? 'bg-white' : 'bg-white/80 backdrop-blur',
            )}
            style={{
              top: (hidden ? -1 : slot) * 58,
              opacity: hidden ? 0 : 1 - slot * 0.18,
              transform: `scale(${hidden ? 0.96 : 1 - slot * 0.02})`,
              zIndex: shown - slot,
            }}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#16a34a]/10 text-[#15803d]">{item.icon}</span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[13px] font-semibold text-neutral-900">{item.title}</span>
              <span className="block truncate text-[11.5px] text-neutral-500">{item.detail}</span>
            </span>
            {item.meta && <span className="shrink-0 text-[12px] font-semibold tabular-nums text-neutral-900">{item.meta}</span>}
          </div>
        )
      })}
    </div>
  )
}

function Panel({ children, className, innerRef }: { children: ReactNode; className?: string; innerRef?: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={innerRef} className={cn('feature-panel relative aspect-[13/10] overflow-hidden rounded-[1.25rem]', className)}>
      {children}
    </div>
  )
}

/** Photo panel with a live activity feed floating over it. */
export function PhotoFeedVisual({ src, feed }: { src: string | null; feed: FeedName }) {
  const { ref, live } = useLive<HTMLDivElement>()
  return (
    <Panel innerRef={ref}>
      {src ? (
        <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="photo-placeholder absolute inset-0" />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-transparent" />
      <LiveFeed items={FEEDS[feed]} live={live} className="absolute inset-x-4 bottom-4 sm:inset-x-auto sm:left-6 sm:w-[320px]" />
    </Panel>
  )
}

const PAYMENTS: Item[] = [
  { icon: <Smartphone className="h-4 w-4" />, title: 'Mobile Money payment', detail: 'Order #1052 · Ready to fulfil', meta: 'GH₵ 240.00' },
  { icon: <CreditCard className="h-4 w-4" />, title: 'Card payment', detail: 'Order #1051 · Ready to fulfil', meta: 'GH₵ 1,240.00' },
  { icon: <Banknote className="h-4 w-4" />, title: 'Payout sent', detail: 'To your account', meta: 'GH₵ 3,150.00' },
  { icon: <CheckCircle2 className="h-4 w-4" />, title: 'Payment confirmed', detail: 'Order #1050 · Ready to fulfil', meta: 'GH₵ 415.00' },
]

const ORDERS: Item[] = [
  { icon: <BadgeCheck className="h-4 w-4" />, title: 'Order #1048', detail: 'Paid · Ready to ship' },
  { icon: <Mail className="h-4 w-4" />, title: 'Order email sent', detail: 'Confirmation delivered to the customer' },
  { icon: <Truck className="h-4 w-4" />, title: 'Order #1047', detail: 'Out for delivery' },
  { icon: <Package className="h-4 w-4" />, title: 'Low stock', detail: 'Shea body butter · 4 left' },
]

const DOMAIN: Item[] = [
  { icon: <Globe className="h-4 w-4" />, title: 'Domain connected', detail: 'shop.yourbrand.com' },
  { icon: <Lock className="h-4 w-4" />, title: 'SSL certificate active', detail: 'Every page served over HTTPS' },
  { icon: <ShieldCheck className="h-4 w-4" />, title: 'Storefront protected', detail: 'Built-in security, always on' },
]

const FEEDS = { payments: PAYMENTS, orders: ORDERS, domain: DOMAIN }
export type FeedName = keyof typeof FEEDS

/** Live sales dashboard: counters, a weekly chart that keeps moving, and a restock nudge. */
export function InsightsVisual() {
  const { ref, live, seen } = useLive<HTMLDivElement>()
  const tick = useTicker(live, 2400)
  const base = [38, 52, 44, 63, 58, 81, 72, 66, 90, 76, 70, 84]
  const bars = base.map((height, index) => Math.max(22, Math.min(100, height + (((tick + index) * 37) % 17) - 8)))
  const busiest = bars.indexOf(Math.max(...bars))
  const stats = [
    { label: 'Sales', value: 'GH₵ 12,480', delta: '+24.8%' },
    { label: 'Orders', value: '312', delta: '+18%' },
    { label: 'Spent', value: 'GH₵ 2,140', delta: '-6%' },
  ]
  return (
    <Panel innerRef={ref} className="feature-gradient">
      <div className="absolute left-[7%] right-[7%] top-[11%] rounded-[1.1rem] bg-white p-4 shadow-[0_30px_60px_-24px_rgba(0,0,0,0.5)] sm:p-5">
        <div className="flex items-center justify-between">
          <p className="text-[12px] font-semibold text-neutral-900">Overview</p>
          <span className="flex items-center gap-1.5 text-[10.5px] text-neutral-500">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#22c55e] opacity-60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#16a34a]" />
            </span>
            Live
          </span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {stats.map((stat) => (
            <div key={stat.label} className="rounded-xl bg-neutral-50 px-2.5 py-2">
              <p className="text-[10px] text-neutral-500">{stat.label}</p>
              <p className="mt-0.5 text-[13px] font-semibold tabular-nums text-neutral-900 sm:text-[14px]">{stat.value}</p>
              <p className={cn('text-[10px] font-medium', stat.delta.startsWith('-') ? 'text-neutral-500' : 'text-[#15803d]')}>{stat.delta}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 flex h-[92px] items-end gap-1.5 sm:h-[110px]">
          {bars.map((height, index) => (
            <div key={index} className="relative flex-1">
              {index === busiest && (
                <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-neutral-900 px-1.5 py-0.5 text-[8.5px] font-medium text-white">
                  Busiest
                </span>
              )}
              <div
                className={cn('w-full rounded-t-[5px] transition-[height,background-color] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]', index === busiest ? 'bg-[#16a34a]' : 'bg-[#16a34a]/25')}
                style={{ height: seen ? `${(height / 100) * 92}px` : '6px' }}
              />
            </div>
          ))}
        </div>
        <p className="mt-2 text-[10px] text-neutral-400">Weekly sales · last 12 weeks</p>
      </div>
      <div className="absolute bottom-[8%] left-[7%] flex items-center gap-2.5 rounded-2xl bg-white/95 px-3.5 py-2.5 shadow-[0_16px_40px_-18px_rgba(0,0,0,0.55)] backdrop-blur">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600">
          <Package className="h-4 w-4" />
        </span>
        <span className="leading-tight">
          <span className="block text-[12.5px] font-semibold text-neutral-900">Restock suggested</span>
          <span className="block text-[11px] text-neutral-500">Hibiscus serum · sells out in 5 days</span>
        </span>
      </div>
    </Panel>
  )
}

/** The real Seltra invoice, with the sale moving from sent to paid to receipt. */
export function InvoiceVisual() {
  const { ref, live } = useLive<HTMLDivElement>()
  const tick = useTicker(live, 2400)
  const steps = [
    { icon: <FileText className="h-4 w-4" />, title: 'Invoice INV-02031 sent', detail: 'To Kofi Mensah' },
    { icon: <CheckCircle2 className="h-4 w-4" />, title: 'Paid · GH₵ 590.00', detail: 'Mobile Money' },
    { icon: <Receipt className="h-4 w-4" />, title: 'Receipt sent', detail: 'Saved to your records' },
  ]
  const step = tick % steps.length
  return (
    <Panel innerRef={ref} className="feature-gradient">
      <img
        src="/seltra/features/invoice-document.webp"
        alt="A paid Seltra invoice for an online store"
        className="absolute left-[9%] top-[10%] w-[88%] max-w-none rounded-[1rem] shadow-[0_30px_70px_-24px_rgba(0,0,0,0.55)]"
      />
      <div className="absolute bottom-[8%] left-[6%] h-[52px] w-[250px]">
        {steps.map((item, index) => (
          <div
            key={item.title}
            className={cn(
              'absolute inset-0 flex items-center gap-2.5 rounded-2xl bg-white px-3.5 shadow-[0_16px_40px_-18px_rgba(0,0,0,0.55)] transition-all duration-500',
              index === step ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0',
            )}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#16a34a]/10 text-[#15803d]">{item.icon}</span>
            <span className="leading-tight">
              <span className="block text-[12.5px] font-semibold text-neutral-900">{item.title}</span>
              <span className="block text-[11px] text-neutral-500">{item.detail}</span>
            </span>
          </div>
        ))}
      </div>
    </Panel>
  )
}

const ASKS = [
  'Add a Black Friday banner with 20% off everything',
  'Make the homepage feel warmer and more premium',
  'Write product descriptions for my new shea range',
]

/** A prompt that types a request, then shows Seltra's reply. */
export function PromptVisual() {
  const { ref, live } = useLive<HTMLDivElement>()
  const [index, setIndex] = useState(0)
  const [typed, setTyped] = useState(0)
  const [done, setDone] = useState(false)
  const text = ASKS[index]

  useEffect(() => {
    if (!live) {
      setTyped(text.length)
      return
    }
    if (typed < text.length) {
      const id = window.setTimeout(() => setTyped((value) => value + 1), 38)
      return () => window.clearTimeout(id)
    }
    const reply = window.setTimeout(() => setDone(true), 500)
    const next = window.setTimeout(() => {
      setDone(false)
      setTyped(0)
      setIndex((value) => (value + 1) % ASKS.length)
    }, 3200)
    return () => {
      window.clearTimeout(reply)
      window.clearTimeout(next)
    }
  }, [live, typed, text])

  return (
    <div ref={ref} className="feature-glow relative flex aspect-[13/10] flex-col items-center justify-center gap-3 overflow-hidden rounded-[1.25rem] px-6">
      <img src="/assets/brand/mark.png" alt="" className="page-mark page-mark-light absolute bottom-0 left-0 w-[28%]" />
      <img src="/assets/brand/mark.png" alt="" className="page-mark page-mark-light absolute right-0 top-0 w-[24%] rotate-180" />
      <div className="relative w-full max-w-[360px] rounded-2xl border border-[#4ade80]/40 bg-[#0b1f16]/80 p-3.5 shadow-[0_0_40px_-8px_rgba(74,222,128,0.55)] backdrop-blur">
        <p className="min-h-[38px] text-[12.5px] leading-snug text-white/85">
          {text.slice(0, typed)}
          {typed < text.length && <span className="ml-px inline-block h-3.5 w-px translate-y-0.5 animate-pulse bg-[#4ade80]" />}
        </p>
        <div className="mt-3 flex items-center gap-2 text-white/50">
          <Plus className="h-3.5 w-3.5" />
          <span className="ml-auto" />
          <span className={cn('flex h-6 w-6 items-center justify-center rounded-full text-white transition-colors', typed >= text.length ? 'bg-[#22c55e]' : 'bg-white/15')}>
            <ArrowUp className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>
      <div
        className={cn(
          'relative flex w-full max-w-[360px] items-center gap-2.5 rounded-2xl bg-white px-3.5 py-2.5 shadow-[0_16px_40px_-18px_rgba(0,0,0,0.55)] transition-all duration-500',
          done ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
        )}
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#16a34a]/10 text-[#15803d]">
          <Sparkles className="h-4 w-4" />
        </span>
        <span className="leading-tight">
          <span className="block text-[12.5px] font-semibold text-neutral-900">Done. Your store is updated.</span>
          <span className="block text-[11px] text-neutral-500">Preview it, then publish when you are happy.</span>
        </span>
      </div>
    </div>
  )
}
