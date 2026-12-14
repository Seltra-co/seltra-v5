'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { savePendingBuild } from '@/lib/builder/pending'
import {
  ArrowUp,
  Bell,
  ChevronDown,
  ChevronRight,
  Mic,
  Package,
  Plus,
  Scissors,
  Receipt,
  ShoppingBag,
  Tag,
  UtensilsCrossed,
  Wrench,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type UseCase = {
  icon: ReactNode
  title: string
  prompt: string
  result: () => ReactNode
}

type Group = { id: string; label: string; intro: string; cases: UseCase[] }

/* ── Result mocks: what Seltra builds for each prompt ─────────────────────────────────────────────── */

function ResultFrame({ badge, label, kind, children }: { badge: string; label: string; kind: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-black/[0.06] bg-white p-4 text-neutral-900 shadow-[0_30px_60px_-40px_rgba(6,40,22,0.6)] sm:p-5">
      <div className="flex items-center gap-2.5 border-b border-black/[0.06] pb-3">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#16a34a] text-[12px] font-semibold text-white">{badge}</span>
        <span className="text-[14px] font-semibold">{label}</span>
        <span className="ml-auto text-[12px] text-neutral-500">{kind}</span>
      </div>
      <div className="pt-3.5">{children}</div>
    </div>
  )
}

function Row({ left, right, sub }: { left: string; right: ReactNode; sub?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-black/[0.05] py-2.5 text-[13.5px] last:border-b-0">
      <span><span className="block">{left}</span>{sub && <span className="block text-[11.5px] text-neutral-500">{sub}</span>}</span>
      <span className="font-semibold">{right}</span>
    </div>
  )
}

function Status({ children, tone }: { children: ReactNode; tone: 'green' | 'amber' | 'grey' }) {
  return <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', tone === 'green' ? 'bg-[#16a34a]/12 text-[#15803d]' : tone === 'amber' ? 'bg-amber-100 text-amber-700' : 'bg-neutral-100 text-neutral-600')}>{children}</span>
}

const StoreResult = () => (
  <ResultFrame badge="A" label="Adwoa Shea Co" kind="Online store">
    <p className="text-[18px] font-semibold tracking-[-0.02em]">Handmade in Kumasi</p>
    <Row left="Raw shea butter · 500g" right="GH₵ 80" />
    <Row left="Black soap · 3 bars" right="GH₵ 90" />
    <Row left="Gift bundle" right="GH₵ 130" />
    <div className="mt-3 flex items-center justify-between rounded-xl bg-[#f3faf5] px-3 py-2.5">
      <span className="text-[13px] text-neutral-600">Cart · 2 items</span>
      <span className="rounded-lg bg-[#16a34a] px-3 py-1.5 text-[12.5px] font-semibold text-white">Pay GH₵ 170 with MoMo</span>
    </div>
  </ResultFrame>
)

const InvoiceResult = () => (
  <ResultFrame badge="K" label="Kente Corner" kind="Invoices">
    <Row left="INV-2031 · Efua Mensah" sub="Sent by email and SMS" right={<Status tone="green">Paid</Status>} />
    <Row left="INV-2032 · Kofi Boateng" sub="Reminder sent today" right={<Status tone="amber">Due Fri</Status>} />
    <Row left="INV-2033 · Ama Owusu" sub="Receipt sent automatically" right={<Status tone="green">Paid</Status>} />
    <div className="mt-3 flex items-center justify-between text-[13px]"><span className="text-neutral-500">Collected this month</span><span className="font-semibold text-[#15803d]">GH₵ 8,420</span></div>
  </ResultFrame>
)

const OrdersResult = () => (
  <ResultFrame badge="V" label="Vespera" kind="Orders">
    <Row left="#1048 · Arc floor lamp" sub="Paid with card" right={<Status tone="green">Paid</Status>} />
    <Row left="#1047 · Linen shade" sub="Rider on the way" right={<Status tone="amber">Out for delivery</Status>} />
    <Row left="#1046 · Brass sconce" sub="Signed for at 14:10" right={<Status tone="grey">Delivered</Status>} />
    <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">Linen shade: 2 left in stock</p>
  </ResultFrame>
)

const SaleResult = () => (
  <ResultFrame badge="L" label="LORAE Beauty" kind="Marketing">
    <div className="rounded-xl bg-[#0f1a14] p-4 text-white">
      <p className="text-[12px] text-[#86efac]">Weekend sale</p>
      <p className="mt-1 text-[20px] font-semibold tracking-[-0.02em]">20% off all wigs</p>
      <p className="mt-1 text-[12px] text-white/60">Code LORAE20 · ends Sunday</p>
    </div>
    <Row left="Banner on your store" right={<Status tone="green">Live</Status>} />
    <Row left="SMS to 240 customers" right={<Status tone="green">Sent</Status>} />
    <Row left="Email to 512 subscribers" right={<Status tone="green">Sent</Status>} />
  </ResultFrame>
)



/** A week of time slots: some taken, one chosen by the customer. */
function SlotGrid({ days, times, chosen }: { days: string[]; times: string[]; chosen: [number, number] }) {
  return (
    <div className="grid gap-1.5 text-center text-[12px]" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
      {days.map((day) => <span key={day} className="pb-1 text-neutral-500">{day}</span>)}
      {times.flatMap((time, row) => days.map((day, col) => {
        const taken = (row + col) % 3 === 0
        const isChosen = row === chosen[0] && col === chosen[1]
        return <span key={`${day}-${time}`} className={cn('rounded-md border py-1.5', isChosen ? 'border-[#16a34a] bg-[#16a34a] font-semibold text-white' : taken ? 'border-transparent bg-neutral-100 text-neutral-400 line-through' : 'border-black/10')}>{time}</span>
      }))}
    </div>
  )
}

const AlterationsResult = () => (
  <ResultFrame badge="S" label="Stitch & Mend Tailoring" kind="Fittings">
    <Row left="Take in a dress" sub="Ready in 3 days" right="GH₵ 80" />
    <Row left="Kaba and slit fitting" sub="Two fittings" right="GH₵ 250" />
    <Row left="Hem trousers" sub="While you wait" right="GH₵ 40" />
    <div className="mt-3"><SlotGrid days={['Wed', 'Thu', 'Fri']} times={['10:00', '13:00', '16:00']} chosen={[1, 1]} /></div>
    <div className="mt-3 flex items-center justify-between text-[12.5px]"><span className="text-neutral-500">Thu · 13:00 · Kaba fitting</span><Status tone="green">Deposit GH₵ 100 paid</Status></div>
  </ResultFrame>
)

const TyreShopResult = () => (
  <ResultFrame badge="K" label="Kwik Tyres & Auto" kind="Service bookings">
    <Row left="Tyre change · 4 tyres" sub="About 45 min" right="GH₵ 120" />
    <Row left="Wheel alignment" right="GH₵ 150" />
    <Row left="Full car service" sub="Oil, filters and checks" right="GH₵ 450" />
    <div className="mt-3"><SlotGrid days={['Fri', 'Sat', 'Mon']} times={['8:00', '10:00', '14:00']} chosen={[1, 1]} /></div>
    <div className="mt-3 flex items-center justify-between gap-2 text-[12.5px]"><span className="text-neutral-500">Sat · 10:00 · Bay 2 · Toyota Corolla</span><Status tone="green">Booked</Status></div>
  </ResultFrame>
)

const RestaurantResult = () => (
  <ResultFrame badge="T" label="The Jollof Place" kind="Reservations">
    <div className="grid grid-cols-3 gap-2 text-center text-[12.5px]">
      <span className="rounded-lg border border-black/10 px-2 py-2"><span className="block text-[11px] text-neutral-500">Guests</span><span className="font-semibold">4</span></span>
      <span className="rounded-lg border border-black/10 px-2 py-2"><span className="block text-[11px] text-neutral-500">Date</span><span className="font-semibold">Fri 12</span></span>
      <span className="rounded-lg border border-[#16a34a] bg-[#16a34a]/8 px-2 py-2"><span className="block text-[11px] text-[#15803d]">Time</span><span className="font-semibold text-[#15803d]">19:30</span></span>
    </div>
    <Row left="Pre-order: jollof and grilled tilapia" sub="Ready when you arrive" right="GH₵ 185" />
    <Row left="Table for 4 · by the window" right={<Status tone="green">Confirmed</Status>} />
    <p className="mt-2 text-[12px] text-neutral-500">Reminder SMS goes out two hours before.</p>
  </ResultFrame>
)

const AlertsResult = () => (
  <div className="flex flex-col gap-2.5">
    {[
      { title: 'New booking · Sat 10:00', body: 'Tyre change for a Toyota Corolla, bay 2', time: 'now' },
      { title: 'Deposit received', body: 'GH₵ 100 · MTN MoMo · kaba fitting, Thu 13:00', time: '4m' },
      { title: 'Reminder sent', body: 'SMS to Esi: your table for 4 is at 19:30 tonight', time: '2h' },
    ].map((note, index) => (
      <div key={note.title} className="flex items-start gap-3 rounded-2xl border border-black/[0.06] bg-white p-3.5 shadow-[0_20px_40px_-32px_rgba(6,40,22,0.6)]" style={{ marginLeft: `${index * 14}px` }}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#16a34a] text-white"><Bell className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2"><span className="text-[13.5px] font-semibold">{note.title}</span><span className="text-[11px] text-neutral-400">{note.time}</span></span>
          <span className="block text-[12.5px] text-neutral-500">{note.body}</span>
        </span>
      </div>
    ))}
  </div>
)


const groups: Group[] = [
  {
    id: 'products',
    label: 'Shops & brands',
    intro: 'For businesses that sell products, from skincare and fashion to electronics and home goods, and want to sell online, get paid and keep up with orders.',
    cases: [
      { icon: <ShoppingBag className="h-4 w-4" />, title: 'Open an online store that takes Mobile Money', prompt: 'Build an online store for my shea butter and black soap, with Mobile Money and card checkout', result: StoreResult },
      { icon: <Receipt className="h-4 w-4" />, title: 'Send invoices and receipts automatically', prompt: 'Send an invoice for every wholesale order and remind customers before it is due', result: InvoiceResult },
      { icon: <Package className="h-4 w-4" />, title: 'Track orders, delivery and stock', prompt: 'Show me every order from paid to delivered, and warn me when stock is running low', result: OrdersResult },
      { icon: <Tag className="h-4 w-4" />, title: 'Run a sale and tell your customers', prompt: 'Run a 20% weekend sale on all wigs and tell my customers by SMS and email', result: SaleResult },
    ],
  },
  {
    id: 'services',
    label: 'Bookings & services',
    intro: 'For tailors and alteration shops, car and tyre workshops, restaurants and salons. Customers pick a time, pay a deposit and get a reminder, so your day runs to plan and fewer people miss their slot.',
    cases: [
      { icon: <Scissors className="h-4 w-4" />, title: 'Book fittings and alterations', prompt: 'Let customers book a fitting or alteration at my tailoring shop, see prices, and pay a deposit with Mobile Money', result: AlterationsResult },
      { icon: <Wrench className="h-4 w-4" />, title: 'Book a tyre change or car service', prompt: 'Let drivers book a tyre change, wheel alignment or car service at my workshop and pick a time and bay', result: TyreShopResult },
      { icon: <UtensilsCrossed className="h-4 w-4" />, title: 'Take table bookings and orders', prompt: 'Let guests book a table at my restaurant, order their food ahead and get a reminder before they come', result: RestaurantResult },
      { icon: <Bell className="h-4 w-4" />, title: 'Get told about every booking and deposit', prompt: 'Text me when a booking or deposit comes in and remind customers before their appointment', result: AlertsResult },
    ],
  },
]

const STEP_MS = 7000

function useReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return reduced
}

/** The prompt types itself into the composer, then the result appears under it. */
function ComposerDemo({ useCase, reduced }: { useCase: UseCase; reduced: boolean }) {
  const [typed, setTyped] = useState(reduced ? useCase.prompt.length : 0)
  const done = typed >= useCase.prompt.length

  useEffect(() => {
    if (reduced) { setTyped(useCase.prompt.length); return }
    setTyped(0)
    const timer = window.setInterval(() => {
      setTyped((count) => {
        if (count >= useCase.prompt.length) { window.clearInterval(timer); return count }
        return count + 2
      })
    }, 28)
    return () => window.clearInterval(timer)
  }, [useCase, reduced])

  const Result = useCase.result
  return (
    <div className="relative mx-auto w-full max-w-[480px]">
      <div className="rounded-[1.5rem] border border-white/80 bg-white p-4 shadow-[0_30px_70px_-40px_rgba(6,40,22,0.65)]">
        <p className="min-h-[3.25rem] text-[15px] leading-relaxed text-neutral-900">
          {useCase.prompt.slice(0, typed)}
          {!done && <span className="ml-0.5 inline-block h-[1.1em] w-[2px] translate-y-[3px] animate-pulse bg-[#16a34a]" />}
        </p>
        <div className="mt-3 flex items-center gap-2 text-neutral-500">
          <span className="flex h-8 w-8 items-center justify-center rounded-full border border-black/10"><Plus className="h-4 w-4" /></span>
          <span className="ml-auto text-[13px]">Build</span>
          <Mic className="h-4 w-4" />
          <span className={cn('flex h-8 w-8 items-center justify-center rounded-full text-white transition-colors', done ? 'bg-[#16a34a]' : 'bg-[#16a34a]/40')}><ArrowUp className="h-4 w-4" /></span>
        </div>
      </div>
      <div className={cn('mx-3 mt-3 transition-all duration-500 ease-out motion-reduce:transition-none', done ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0')} aria-hidden={!done}>
        <Result />
      </div>
    </div>
  )
}

export function MadeForBusinesses() {
  const [groupIndex, setGroupIndex] = useState(0)
  const [active, setActive] = useState(0)
  const [paused, setPaused] = useState(false)
  const [cycle, setCycle] = useState(0)
  const reduced = useReducedMotion()
  const sectionRef = useRef<HTMLElement>(null)
  const [visible, setVisible] = useState(false)
  const group = groups[groupIndex]
  const useCase = group.cases[active]

  // Only play while the section is on screen.
  useEffect(() => {
    const node = sectionRef.current
    if (!node || !('IntersectionObserver' in window)) { setVisible(true); return }
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.25 })
    io.observe(node)
    return () => io.disconnect()
  }, [])

  // Move to the next use case on its own, until the visitor picks one.
  const autoplay = visible && !paused && !reduced
  useEffect(() => {
    if (!autoplay) return
    const timer = window.setTimeout(() => setActive((index) => (index + 1) % group.cases.length), STEP_MS)
    return () => window.clearTimeout(timer)
  }, [autoplay, active, group.cases.length, cycle])

  const router = useRouter()
  // Same hand-off as the composer: the prompt waits for the merchant, then the dashboard (or sign-up first) picks it up.
  const tryPrompt = async (prompt: string) => {
    await savePendingBuild({ prompt, mode: 'build', files: [] })
    router.push(localStorage.getItem('seltra:token') ? '/dashboard' : '/apply')
  }

  const choose = (index: number) => {
    setActive(index)
    setPaused(true)
    setCycle((value) => value + 1)
  }

  const chooseGroup = (index: number) => {
    setGroupIndex(index)
    setActive(0)
    setPaused(false)
    setCycle((value) => value + 1)
  }

  return (
    <section ref={sectionRef} className="relative px-5 py-16 sm:px-8 sm:py-24" aria-labelledby="made-for-heading">
      <div className="mx-auto grid max-w-[1240px] gap-10 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-14">
        <div>
          <h2 id="made-for-heading" data-reveal className="text-balance text-[2rem] font-semibold leading-[1.08] tracking-[-0.04em] text-neutral-950 sm:text-[2.75rem]">
            Made for businesses <span className="text-[#16a34a]">like yours</span>
          </h2>

          <div className="mt-7 inline-flex rounded-full bg-white/55 p-1 ring-1 ring-black/[0.06]" role="tablist" aria-label="Type of business">
            {groups.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={index === groupIndex}
                onClick={() => chooseGroup(index)}
                className={cn('rounded-full px-4 py-2 text-[14px] font-medium transition-all sm:px-5', index === groupIndex ? 'bg-white text-neutral-950 shadow-[0_6px_18px_-10px_rgba(0,0,0,0.35)]' : 'text-neutral-600 hover:text-neutral-950')}
              >
                {item.label}
              </button>
            ))}
          </div>

          <p className="mt-6 max-w-md text-[15px] leading-relaxed text-neutral-600 sm:text-base">{group.intro}</p>

          <div className="mt-7 border-t border-black/10">
            {group.cases.map((item, index) => {
              const open = index === active
              return (
                <div key={item.title} className="relative border-b border-black/10">
                  {open && (
                    <span className="absolute -top-px left-0 h-[2px] w-full overflow-hidden" aria-hidden>
                      <span
                        key={`${groupIndex}-${active}-${cycle}`}
                        className={cn('biz-progress block h-full bg-[#16a34a]', !autoplay && 'is-static')}
                        style={{ animationDuration: `${STEP_MS}ms` }}
                      />
                    </span>
                  )}
                  <button type="button" aria-expanded={open} onClick={() => choose(index)} className="flex w-full items-center gap-3 py-4 text-left">
                    <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors', open ? 'bg-[#16a34a] text-white' : 'bg-black/[0.05] text-neutral-500')}>{item.icon}</span>
                    <span className={cn('flex-1 text-[16px] font-semibold tracking-[-0.01em] transition-colors sm:text-[17px]', open ? 'text-neutral-950' : 'text-neutral-500')}>{item.title}</span>
                    <ChevronDown className={cn('h-4 w-4 text-neutral-400 transition-transform duration-200', open && 'rotate-180')} />
                  </button>
                  <div className={cn('grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
                    <div className="overflow-hidden">
                      <p className="pb-2 pl-10 text-[15px] leading-relaxed text-neutral-700">{item.prompt}</p>
                      <button type="button" onClick={() => void tryPrompt(item.prompt)} className="mb-4 ml-10 inline-flex items-center gap-1 text-[14px] font-semibold text-[#15803d] hover:text-[#166534]" tabIndex={open ? 0 : -1}>
                        Try this <ChevronRight className="h-4 w-4" />
                      </button>
                      {/* Phones: the demo sits under the open item. */}
                      {open && <div className="pb-6 lg:hidden"><ComposerDemo useCase={item} reduced={reduced} /></div>}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="relative hidden lg:block">
          <div className="landing-hero-wash is-panel sticky top-28 flex min-h-[620px] items-center justify-center overflow-hidden rounded-[2rem] px-8 py-12" onMouseEnter={() => setPaused(true)}>
            <img src="/assets/brand/mark.png" alt="" className="page-mark page-mark-light pointer-events-none absolute -bottom-6 -right-6 w-[38%] opacity-60" />
            <ComposerDemo key={`${groupIndex}-${active}`} useCase={useCase} reduced={reduced} />
          </div>
        </div>
      </div>
    </section>
  )
}
