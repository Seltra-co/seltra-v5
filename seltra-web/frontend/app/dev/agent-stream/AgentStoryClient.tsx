'use client'

import { useState } from 'react'
import { AgentStream, LiveStatusLine } from '@/components/dashboard/AgentStream'
import { suggestionChips } from '@/lib/run-activity/stream-model'

const swatch = (hue: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="hsl(${hue} 45% 55%)"/></svg>`)}`
const images = Array.from({ length: 9 }, (_, i) => `<dyad-image-generation prompt="Product ${i}" path="${swatch(20 + i * 18)}">img</dyad-image-generation>`).join('\n')

const PLANNING = `I will set up Adwoa's Shea now.
<dyad-read path="src/App.tsx">x</dyad-read>
<dyad-read path="package.json">x</dyad-read>
Building your store now.
${images}
Now the design system and data.
<dyad-write path="src/globals.css">body { color: #2b1d14; }</dyad-write>
<dyad-write path="src/data/products.ts">export const products = []</dyad-write>
<dyad-write path="src/pages/Shop.tsx">export default function Shop() { return null }</dyad-write>
The header overlapped on a phone; fixing it.
<dyad-edit path="src/components/SiteHeader.tsx">- a
+ b</dyad-edit>`

const FINAL = `Your Adwoa's Shea store is built and checkout works, but card payments are not connected yet. I tested it on a phone-sized screen: a refill order came to GH₵ 135.

What's in the store:
- **Shop:** twelve products, each with its own photo.
- **Refill club:** a one-off or monthly cadence chooser.
- **Checkout:** delivery within Kumasi with phone validation.

Things to know:
- **Prices:** I chose them; please confirm.
- **Photos:** all product photos were generated.

Whenever you're ready, say "connect payments" and I'll switch checkout to real payments.`

export function AgentStoryClient() {
  const [done, setDone] = useState(true)
  const content = done ? `${PLANNING}\n${FINAL}` : `${PLANNING}\n<dyad-write path="src/pages/Checkout.tsx">export default function Checkout() { return null }`
  const chips = done ? suggestionChips(FINAL) : []
  return <main className="mx-auto flex min-h-screen max-w-[788px] flex-col bg-[oklch(0.2474_0.002_107)] px-5 py-6 text-white">
    <button type="button" onClick={() => setDone((value) => !value)} className="mb-4 w-fit rounded-md border border-white/15 px-3 py-1.5 text-xs">{done ? 'Show while running' : 'Show finished'}</button>
    <div className="ml-auto mb-4 max-w-[560px] rounded-2xl bg-white/[0.08] px-4 py-3 text-[15px]">Build an online store for Adwoa&apos;s Shea in Kumasi.</div>
    <AgentStream content={content} running={!done} appName="Adwoa's Shea" firstBuild isLatest previewShowing meta={{ elapsedSeconds: 1020, credits: 14.3, imageCredits: 0 }} messageKey="story" loadAsset={async (path) => path} rating={null} onRate={() => undefined} onOpenPreview={() => undefined} />
    <div className="relative mt-auto pt-16">
      {!done ? <LiveStatusLine text="Adding collection pages, product pages, the bag and checkout" /> : null}
      {chips.length > 0 ? <div className="mb-2 flex gap-2 overflow-x-auto">{chips.map((chip, i) => <button key={chip.label} type="button" className={i === 0 ? 'shrink-0 rounded-full bg-sky-500 px-3.5 py-2 text-[14px] font-medium' : 'shrink-0 rounded-full border border-white/[0.14] px-3.5 py-2 text-[14px]'}>{chip.label}</button>)}</div> : null}
      <div className="rounded-[24px] bg-[oklch(0.272_0.002_107)] px-4 py-4 text-white/40 shadow-[0_0_0_1px_rgba(255,255,255,0.1)]">{done ? 'Ask Seltra…' : 'Send follow-up…'}</div>
    </div>
  </main>
}
