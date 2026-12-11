'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { previewModel, type DesignDirection, type MerchantContent, type PreviewBlock, type PreviewModel } from '@/lib/plan/direction-preview'

/** Width the home page is laid out at before it is scaled down into the card. */
const PAGE_WIDTH = 1280

/**
 * A live home page drawn from a direction's spec, in the store's own words and with real photographs. Plain React,
 * no iframe and no model-written HTML: what the merchant sees is exactly what the spec says. Hovering scrolls
 * through the whole page, the way a visitor would.
 */
export function DirectionPreview({ direction, content, width = 360, height = 300 }: { direction: DesignDirection; content: MerchantContent; width?: number; height?: number }) {
  const model = useMemo(() => previewModel(direction, content), [direction, content])
  useFontStylesheet(model.fonts.href)
  const scale = width / PAGE_WIDTH
  const c = model.colours
  const pageRef = useRef<HTMLDivElement>(null)
  const [pageHeight, setPageHeight] = useState(0)
  const [hover, setHover] = useState(false)
  useLayoutEffect(() => {
    const el = pageRef.current
    if (!el) return
    const measure = () => setPageHeight(el.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [model])
  const travel = Math.max(0, pageHeight * scale - height)
  const page: CSSProperties = {
    width: PAGE_WIDTH,
    transform: `translateY(${hover ? -travel : 0}px) scale(${scale})`,
    transformOrigin: 'top left',
    transition: `transform ${hover ? Math.min(9, 1 + travel / 120) : 0.6}s ease-in-out`,
    background: c.background,
    color: c.text,
    fontFamily: model.fonts.body,
    fontSize: 16,
    lineHeight: 1.5,
  }
  return (
    <div
      role="img"
      aria-label={`Preview of the ${direction.name} direction`}
      className="relative overflow-hidden rounded-lg border border-black/10 shadow-sm"
      style={{ width, height, background: c.background }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div aria-hidden ref={pageRef} style={page}>
        {model.announcement ? <div style={{ background: c.primary, color: c.onPrimary, textAlign: 'center', fontSize: 14, padding: '9px 0', letterSpacing: 0.4 }}>{model.announcement}</div> : null}
        <Header model={model} />
        <div style={{ display: model.nav.placement === 'side' ? 'grid' : 'block', gridTemplateColumns: '220px 1fr' }}>
          {model.nav.placement === 'side' ? <SideNav model={model} /> : null}
          <div>{model.blocks.map((block, index) => <Block key={index} block={block} model={model} />)}</div>
        </div>
        {model.nav.placement === 'bottom' ? <div style={{ height: 80 }} /> : null}
      </div>
      {model.nav.placement === 'bottom' ? <BottomBar model={model} scale={scale} /> : null}
      {model.credits.length ? (
        <div style={{ position: 'absolute', right: 4, bottom: model.nav.placement === 'bottom' ? Math.max(18, 70 * scale) : 4, fontSize: 8, padding: '1px 4px', borderRadius: 3, background: 'rgba(0,0,0,0.45)', color: '#fff', pointerEvents: 'none' }}>
          Photos: Unsplash
        </div>
      ) : null}
    </div>
  )
}

function useFontStylesheet(href?: string) {
  useEffect(() => {
    if (!href || document.querySelector(`link[data-preview-font="${CSS.escape(href)}"]`)) return
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.dataset.previewFont = href
    document.head.appendChild(link)
  }, [href])
}

// ---- icons (inline strokes, coloured by currentColor) ------------------------------------------------------------

const Icon = ({ d, size = 22 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
)
const SEARCH = 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.35-4.35'
const BAG = 'M6 7h12l1 14H5L6 7zm3 0V6a3 3 0 0 1 6 0v1'
const USER = 'M20 21a8 8 0 0 0-16 0M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'
const HEART = 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z'
const HOME = 'M3 11l9-8 9 8v10H3z'
const ARROW = 'M5 12h14m-6-6 6 6-6 6'

// ---- photos, treated per the direction's imagery -----------------------------------------------------------------

function Photo({ model, src, ratio, radius, children, style }: { model: PreviewModel; src?: string; ratio?: string; radius?: number; children?: ReactNode; style?: CSSProperties }) {
  const c = model.colours
  const r = radius ?? model.spacing.radius
  const box: CSSProperties = { position: 'relative', overflow: 'hidden', borderRadius: r, aspectRatio: ratio, ...style }
  if (!src) return <div style={{ ...box, background: `linear-gradient(135deg, ${c.surface}, ${c.accent}66)` }}>{children}</div>
  const img: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }
  if (model.imagery === 'illustration') {
    // Duotone in the brand colours: reads as art direction rather than a stock photo.
    return (
      <div style={{ ...box, background: c.primary }}>
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" style={{ ...img, filter: 'grayscale(1) contrast(1.15)', mixBlendMode: 'multiply' }} />
        <div style={{ position: 'absolute', inset: 0, background: c.accent, mixBlendMode: 'lighten', opacity: 0.55 }} />
        {children}
      </div>
    )
  }
  if (model.imagery === 'product cutouts') {
    return (
      <div style={{ ...box, background: c.surface, padding: '9%' }}>
        <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: Math.max(4, r - 4), overflow: 'hidden', boxShadow: '0 18px 40px rgba(0,0,0,0.18)' }}>
          <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" style={img} />
        </div>
        {children}
      </div>
    )
  }
  return (
    <div style={box}>
      <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" style={{ ...img, ...(model.imagery === 'minimal' ? { filter: 'saturate(0.55) brightness(1.04)' } : {}) }} />
      {children}
    </div>
  )
}

// ---- chrome ------------------------------------------------------------------------------------------------------

function Header({ model }: { model: PreviewModel }) {
  const c = model.colours
  const centred = model.spacing.section >= 72
  const logo = <span style={{ fontFamily: model.fonts.display, fontWeight: 700, fontSize: 30, letterSpacing: -0.5 }}>{model.storeName}</span>
  const links = model.nav.placement === 'top' ? <nav style={{ display: 'flex', gap: 30, fontSize: 16 }}>{model.nav.items.map((item) => <span key={item}>{item}</span>)}</nav> : <span />
  const icons = (
    <span style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
      <Icon d={SEARCH} /><Icon d={USER} />
      <span style={{ position: 'relative' }}>
        <Icon d={BAG} />
        <span style={{ position: 'absolute', top: -6, right: -8, minWidth: 18, height: 18, borderRadius: 9, background: c.primary, color: c.onPrimary, fontSize: 11, display: 'grid', placeItems: 'center', fontWeight: 700 }}>2</span>
      </span>
    </span>
  )
  return (
    <header style={{ display: 'grid', gridTemplateColumns: centred ? '1fr auto 1fr' : 'auto 1fr auto', alignItems: 'center', gap: 32, padding: `22px ${model.spacing.section}px`, borderBottom: `1px solid ${c.text}1A`, background: c.background }}>
      {centred ? <>{links}{logo}<span style={{ justifySelf: 'end' }}>{icons}</span></> : <>{logo}<span style={{ justifySelf: 'center' }}>{links}</span>{icons}</>}
    </header>
  )
}

function SideNav({ model }: { model: PreviewModel }) {
  const c = model.colours
  return (
    <aside style={{ background: c.surface, color: c.textOnSurface, padding: '32px 28px', display: 'flex', flexDirection: 'column', gap: 18, fontSize: 17 }}>
      <span style={{ fontSize: 12, letterSpacing: 2, textTransform: 'uppercase', opacity: 0.6 }}>Browse</span>
      {model.nav.items.map((item, i) => <span key={item} style={{ fontWeight: i === 0 ? 700 : 400, color: i === 0 ? c.primary : undefined }}>{item}</span>)}
    </aside>
  )
}

function BottomBar({ model, scale }: { model: PreviewModel; scale: number }) {
  const c = model.colours
  const icons = [HOME, SEARCH, HEART, BAG, USER]
  return (
    <div style={{ position: 'absolute', insetInline: 0, bottom: 0, display: 'flex', justifyContent: 'space-around', padding: `${Math.max(4, 16 * scale)}px 0`, background: c.background, color: c.text, fontSize: Math.max(7, 15 * scale), borderTop: `1px solid ${c.text}22`, boxShadow: '0 -4px 14px rgba(0,0,0,0.08)' }}>
      {model.nav.items.slice(0, 5).map((item, i) => (
        <span key={item} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, color: i === 0 ? c.primary : undefined }}>
          <Icon d={icons[i % icons.length]} size={Math.max(10, 24 * scale)} />{item}
        </span>
      ))}
    </div>
  )
}

// ---- sections ----------------------------------------------------------------------------------------------------

function Button({ model, children, variant = 'primary' }: { model: PreviewModel; children: ReactNode; variant?: 'primary' | 'light' | 'outline' }) {
  const c = model.colours
  const look = variant === 'light' ? { background: '#FFFFFF', color: '#111111' } : variant === 'outline' ? { background: 'transparent', color: 'inherit', border: '1.5px solid currentColor' } : { background: c.primary, color: c.onPrimary }
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, padding: '15px 30px', borderRadius: model.spacing.radius >= 14 ? 999 : model.spacing.radius, fontWeight: 600, fontSize: 16, ...look }}>{children}<Icon d={ARROW} size={18} /></span>
}

function SectionTitle({ model, title, action = 'View all' }: { model: PreviewModel; title: string; action?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: model.spacing.gap * 1.6 }}>
      <h2 style={{ fontFamily: model.fonts.display, fontWeight: 700, fontSize: 40, lineHeight: 1.1, margin: 0, letterSpacing: -0.5 }}>{title}</h2>
      <span style={{ fontSize: 15, textDecoration: 'underline', textUnderlineOffset: 4 }}>{action}</span>
    </div>
  )
}

function ProductCard({ model, item }: { model: PreviewModel; item: { name: string; price?: string; imageUrl?: string; tag?: string } }) {
  const c = model.colours
  return (
    <div>
      <Photo model={model} src={item.imageUrl} ratio="4 / 5">
        {item.tag ? <span style={{ position: 'absolute', top: 12, left: 12, background: c.background, color: c.text, fontSize: 12, fontWeight: 700, padding: '5px 10px', borderRadius: 999, letterSpacing: 0.3 }}>{item.tag}</span> : null}
        <span style={{ position: 'absolute', top: 12, right: 12, width: 34, height: 34, borderRadius: 17, background: c.background, color: c.text, display: 'grid', placeItems: 'center' }}><Icon d={HEART} size={17} /></span>
      </Photo>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 12 }}>
        <span style={{ fontSize: 16, fontWeight: 600 }}>{item.name}</span>
        {item.price ? <span style={{ fontSize: 16, fontWeight: 700, color: c.primary, whiteSpace: 'nowrap' }}>{item.price}</span> : null}
      </div>
      <div style={{ fontSize: 13, opacity: 0.65, marginTop: 2 }}>★★★★★ <span style={{ marginLeft: 4 }}>(24)</span></div>
    </div>
  )
}

function Block({ block, model }: { block: PreviewBlock; model: PreviewModel }) {
  const c = model.colours
  const s = model.spacing
  const pad = `${s.section}px ${s.section}px`
  const display: CSSProperties = { fontFamily: model.fonts.display, fontWeight: 700, lineHeight: 1.04, margin: 0, letterSpacing: -1 }
  const eyebrow: CSSProperties = { fontSize: 13, letterSpacing: 2.5, textTransform: 'uppercase', fontWeight: 600 }
  switch (block.kind) {
    case 'hero': {
      if (block.variant === 'split')
        return (
          <section style={{ display: 'grid', gridTemplateColumns: '1.05fr 1fr', gap: s.gap * 3, padding: pad, alignItems: 'center' }}>
            <div>
              <div style={{ ...eyebrow, color: c.primary }}>{block.eyebrow}</div>
              <h1 style={{ ...display, fontSize: 68, margin: '16px 0 18px' }}>{block.title}</h1>
              <p style={{ fontSize: 20, opacity: 0.8, margin: '0 0 30px', maxWidth: 520 }}>{block.subtitle}</p>
              <span style={{ display: 'flex', gap: 14 }}><Button model={model}>{block.cta}</Button><Button model={model} variant="outline">Our story</Button></span>
            </div>
            <Photo model={model} src={block.imageUrl} ratio="5 / 6" radius={s.radius * 1.6} />
          </section>
        )
      if (block.variant === 'offer')
        return (
          <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', background: c.primary, color: c.onPrimary, minHeight: 520 }}>
            <div style={{ padding: pad, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ ...eyebrow, alignSelf: 'flex-start', background: c.accent, color: c.onAccent, padding: '6px 12px', borderRadius: 999 }}>{block.eyebrow}</span>
              <h1 style={{ ...display, fontSize: 72, margin: '20px 0 16px' }}>{block.title}</h1>
              <p style={{ fontSize: 20, opacity: 0.9, margin: '0 0 30px' }}>{block.subtitle}</p>
              <span><Button model={model} variant="light">{block.cta}</Button></span>
            </div>
            <Photo model={model} src={block.imageUrl} radius={0} style={{ height: '100%' }} />
          </section>
        )
      return (
        <Photo model={model} src={block.imageUrl} radius={0} style={{ height: 640 }}>
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(0,0,0,0.05) 30%, rgba(0,0,0,0.62))' }} />
          <div style={{ position: 'absolute', left: s.section, right: s.section, bottom: s.section, color: '#FFFFFF', maxWidth: 760 }}>
            <div style={eyebrow}>{block.eyebrow}</div>
            <h1 style={{ ...display, fontSize: 84, margin: '14px 0 16px' }}>{block.title}</h1>
            <p style={{ fontSize: 21, margin: '0 0 28px', opacity: 0.92 }}>{block.subtitle}</p>
            <Button model={model} variant="light">{block.cta}</Button>
          </div>
        </Photo>
      )
    }
    case 'categories':
      return (
        <section style={{ padding: `${s.section * 0.8}px ${s.section}px` }}>
          <SectionTitle model={model} title="Shop by category" />
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(block.items.length, 4)}, 1fr)`, gap: s.gap }}>
            {block.items.slice(0, 4).map((item) => (
              <Photo key={item.name} model={model} src={item.imageUrl} ratio="1 / 1">
                <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, transparent 45%, rgba(0,0,0,0.55))' }} />
                <span style={{ position: 'absolute', left: 18, bottom: 16, color: '#FFFFFF', fontFamily: model.fonts.display, fontWeight: 700, fontSize: 24 }}>{item.name}</span>
              </Photo>
            ))}
          </div>
        </section>
      )
    case 'products':
      if (block.variant === 'menu')
        return (
          <section style={{ padding: pad }}>
            <SectionTitle model={model} title={block.title} action="See all" />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: s.gap * 3 }}>
              {block.items.slice(0, 6).map((item) => (
                <div key={item.name} style={{ display: 'grid', gridTemplateColumns: '84px 1fr auto', gap: 16, alignItems: 'center', padding: '16px 0', borderBottom: `1px solid ${c.text}1A` }}>
                  <Photo model={model} src={item.imageUrl} ratio="1 / 1" radius={s.radius} />
                  <span style={{ fontSize: 18, fontWeight: 600 }}>{item.name}</span>
                  <span style={{ color: c.primary, fontWeight: 700, fontSize: 18 }}>{item.price ?? ''}</span>
                </div>
              ))}
            </div>
          </section>
        )
      return (
        <section style={{ padding: pad }}>
          <SectionTitle model={model} title={block.title} />
          <div style={block.variant === 'carousel' ? { display: 'flex', gap: s.gap * 1.4, overflow: 'hidden', marginRight: -s.section } : { display: 'grid', gridTemplateColumns: s.section <= 32 ? 'repeat(4, 1fr)' : 'repeat(3, 1fr)', gap: `${s.gap * 2}px ${s.gap * 1.4}px` }}>
            {block.items.slice(0, block.variant === 'carousel' ? 5 : s.section <= 32 ? 8 : 6).map((item) => (
              <div key={item.name} style={block.variant === 'carousel' ? { minWidth: 290 } : undefined}><ProductCard model={model} item={item} /></div>
            ))}
          </div>
        </section>
      )
    case 'banner':
      return (
        <section style={{ padding: `${s.gap * 1.3}px ${s.section}px`, background: c.accent, color: c.onAccent, fontSize: 19, fontWeight: 600, display: 'flex', justifyContent: 'center', gap: 40 }}>
          <span>{block.text}</span><span style={{ opacity: 0.7 }}>·</span><span>Pay with Mobile Money</span>
        </section>
      )
    case 'story':
      return (
        <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: s.gap * 3, alignItems: 'center', padding: pad, background: c.surface, color: c.textOnSurface }}>
          <Photo model={model} src={block.imageUrl} ratio="4 / 3" radius={s.radius * 1.4} />
          <div>
            <div style={{ ...eyebrow, color: c.primary }}>Our story</div>
            <h2 style={{ ...display, fontSize: 48, margin: '14px 0 18px' }}>{block.title}</h2>
            <p style={{ fontSize: 19, opacity: 0.85, margin: '0 0 26px' }}>{block.text}</p>
            <Button model={model} variant="outline">Read more</Button>
          </div>
        </section>
      )
    case 'testimonials':
      return (
        <section style={{ padding: pad }}>
          <SectionTitle model={model} title="Loved by our customers" action="All reviews" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: s.gap * 1.4 }}>
            {block.quotes.map((quote) => (
              <figure key={quote.name} style={{ margin: 0, padding: 28, borderRadius: s.radius, background: c.surface, color: c.textOnSurface }}>
                <div style={{ color: c.primary, fontSize: 16, letterSpacing: 2 }}>★★★★★</div>
                <blockquote style={{ margin: '12px 0 16px', fontFamily: model.fonts.display, fontSize: 22, lineHeight: 1.3 }}>“{quote.text}”</blockquote>
                <figcaption style={{ fontSize: 14, opacity: 0.7 }}>{quote.name}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )
    case 'booking':
      return (
        <section style={{ padding: pad }}>
          <Photo model={model} src={block.imageUrl} radius={s.radius * 1.6} style={{ height: 360 }}>
            <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)' }} />
            <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#FFFFFF', textAlign: 'center', gap: 22 }}>
              <h2 style={{ ...display, fontSize: 52 }}>{block.text}</h2>
              <Button model={model} variant="light">{block.cta}</Button>
            </div>
          </Photo>
        </section>
      )
    case 'faq':
      return (
        <section style={{ padding: pad, display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: s.gap * 3 }}>
          <h2 style={{ ...display, fontSize: 44 }}>Questions, answered</h2>
          <div>
            {block.questions.map((q) => (
              <div key={q} style={{ display: 'flex', justifyContent: 'space-between', padding: '20px 0', borderBottom: `1px solid ${c.text}22`, fontSize: 18, fontWeight: 500 }}>{q}<span style={{ fontSize: 22, opacity: 0.6 }}>+</span></div>
            ))}
          </div>
        </section>
      )
    case 'footer':
      return (
        <footer style={{ background: c.text, color: c.background, padding: `${s.section}px ${s.section}px 28px` }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr 1fr 1fr', gap: 40 }}>
            <div>
              <div style={{ fontFamily: model.fonts.display, fontWeight: 700, fontSize: 30 }}>{block.storeName}</div>
              <p style={{ fontSize: 15, opacity: 0.7, margin: '12px 0 18px', maxWidth: 320 }}>New pieces and offers, first. No spam.</p>
              <div style={{ display: 'flex', maxWidth: 340, border: `1px solid ${c.background}55`, borderRadius: model.spacing.radius }}>
                <span style={{ flex: 1, padding: '12px 14px', fontSize: 14, opacity: 0.6 }}>Email address</span>
                <span style={{ padding: '12px 16px', background: c.primary, color: c.onPrimary, fontSize: 14, fontWeight: 600, borderRadius: model.spacing.radius }}>Join</span>
              </div>
            </div>
            {block.columns.map((col) => (
              <div key={col.title}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 14 }}>{col.title}</div>
                {col.links.map((link) => <div key={link} style={{ fontSize: 14, opacity: 0.72, marginBottom: 9 }}>{link}</div>)}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 44, paddingTop: 20, borderTop: `1px solid ${c.background}26`, fontSize: 13, opacity: 0.75 }}>
            <span>© {new Date().getFullYear()} {block.storeName}</span>
            <span style={{ display: 'flex', gap: 8 }}>
              {['MTN MoMo', 'Telecel Cash', 'AT Money', 'Visa'].map((m) => <span key={m} style={{ border: `1px solid ${c.background}44`, borderRadius: 4, padding: '3px 8px' }}>{m}</span>)}
            </span>
          </div>
        </footer>
      )
  }
}
