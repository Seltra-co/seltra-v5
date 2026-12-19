'use client'

import { useRef, useState } from 'react'
import { ImagePlus, Loader2, Plus, Star, Trash2, X } from 'lucide-react'
import {
  MAX_IMAGES, MAX_OPTIONS, SEO_DESCRIPTION_LIMIT, SEO_TITLE_LIMIT,
  addImage, addVariantValues, isImageLink, makeMainImage, optionGroups, removeImage, removeOption,
  removeVariantValue, renameOption, type ProductDraft,
} from '@/lib/product-draft'

const field = 'w-full min-w-0 rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-50'
const sectionClass = 'rounded-2xl border border-border bg-background/60 p-4'
const OPTION_SUGGESTIONS = ['Size', 'Colour', 'Material', 'Style']

/**
 * The fields of a product, the same whether it is being added or edited: photos, details, options (size, colour…),
 * stock, and how it looks in search results. `onUpload` stores one picture and returns its address (or null after
 * telling the merchant why not); nothing is attached to the product until the form is saved.
 */
export function ProductFormFields({ draft, onChange, onUpload, categories, seoAuto, mode }: {
  draft: ProductDraft
  onChange: (next: ProductDraft) => void
  onUpload: (file: File) => Promise<string | null>
  categories: string[]
  seoAuto?: { seoTitle: string; seoDescription: string } | null
  mode: 'add' | 'edit'
}) {
  const set = (patch: Partial<ProductDraft>) => onChange({ ...draft, ...patch })
  const [uploading, setUploading] = useState(0)
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  // Uploads take a moment: the newest copy of the form is read when each one lands, so typing meanwhile is not lost.
  const latest = useRef(draft)
  latest.current = draft
  const groups = optionGroups(draft.variants)

  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    const room = MAX_IMAGES - draft.images.length
    const chosen = Array.from(files).slice(0, Math.max(0, room))
    setUploading((n) => n + chosen.length)
    // One at a time keeps the order the merchant picked.
    for (const file of chosen) {
      const url = await onUpload(file)
      if (url) onChange({ ...latest.current, images: addImage(latest.current.images, url) })
      setUploading((n) => n - 1)
    }
  }

  const addLink = () => {
    if (!isImageLink(link)) { setLinkError('Paste a link that starts with https://'); return }
    setLinkError('')
    set({ images: addImage(draft.images, link.trim()) })
    setLink('')
  }

  const titleShown = draft.seoCustom ? draft.seoTitle : seoAuto?.seoTitle
  const descriptionShown = draft.seoCustom ? draft.seoDescription : seoAuto?.seoDescription

  return (
    <div className="grid gap-4">
      {/* Photos */}
      <section className={sectionClass} aria-label="Photos">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold">Photos</h4>
            <p className="text-xs text-muted-foreground">The first photo is the one shoppers see first. Up to {MAX_IMAGES}.</p>
          </div>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={draft.images.length + uploading >= MAX_IMAGES}
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50">
            <ImagePlus className="h-3.5 w-3.5" /> Upload photo
          </button>
          <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" aria-label="Upload product photos"
            onChange={(e) => { void upload(e.target.files); e.target.value = '' }} />
        </div>
        {(draft.images.length > 0 || uploading > 0) ? (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
            {draft.images.map((image, index) => (
              <li key={image.url} className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-muted/20">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image.url} alt={image.alt || `Photo ${index + 1}`} className="h-full w-full object-cover" />
                {index === 0 && <span className="absolute left-1.5 top-1.5 rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground">Main</span>}
                <div className="absolute inset-x-0 bottom-0 flex justify-between gap-1 bg-gradient-to-t from-black/70 to-transparent p-1.5 opacity-100 sm:opacity-0 sm:transition sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                  {index !== 0
                    ? <button type="button" onClick={() => set({ images: makeMainImage(draft.images, index) })} className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[10px] text-white hover:bg-black/80"><Star className="h-3 w-3" /> Make main</button>
                    : <span />}
                  <button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => set({ images: removeImage(draft.images, index) })} className="rounded-full bg-black/60 p-1.5 text-white hover:bg-red-600"><Trash2 className="h-3 w-3" /></button>
                </div>
              </li>
            ))}
            {Array.from({ length: uploading }).map((_, i) => (
              <li key={`up-${i}`} className="flex aspect-square items-center justify-center rounded-xl border border-dashed border-border text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></li>
            ))}
          </ul>
        ) : (
          <button type="button" onClick={() => fileRef.current?.click()} className="flex w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border py-8 text-sm text-muted-foreground hover:bg-muted/30">
            <ImagePlus className="h-6 w-6" /> Add a photo of this product
          </button>
        )}
        <div className="mt-3 flex gap-2">
          <input value={link} onChange={(e) => { setLink(e.target.value); setLinkError('') }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink() } }}
            placeholder="Or paste an image link (https://…)" aria-label="Image link" className={field} />
          <button type="button" onClick={addLink} disabled={!link.trim()} className="shrink-0 rounded-xl border border-border px-3 text-sm hover:bg-muted disabled:opacity-50">Add</button>
        </div>
        {linkError && <p role="alert" className="mt-1.5 text-xs text-destructive">{linkError}</p>}
      </section>

      {/* Details */}
      <section className={`${sectionClass} grid gap-3 sm:grid-cols-2`} aria-label="Details">
        <label className="grid gap-1.5 text-sm sm:col-span-2">Name *
          <input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Product name" maxLength={200} className={field} />
        </label>
        <label className="grid gap-1.5 text-sm">Price (GHS) *
          <input type="number" inputMode="decimal" min="0" step="0.01" value={draft.price} onChange={(e) => set({ price: e.target.value })} placeholder="0.00" className={field} />
        </label>
        <label className="grid gap-1.5 text-sm">Compare-at price <span className="-mt-1 text-xs text-muted-foreground">Optional. The old price, shown crossed out.</span>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={draft.compareAtPrice} onChange={(e) => set({ compareAtPrice: e.target.value })} className={field} />
        </label>
        <label className="grid gap-1.5 text-sm">Category
          <input list="product-categories" value={draft.category} onChange={(e) => set({ category: e.target.value })} placeholder="e.g. Skincare" maxLength={80} className={field} />
          <datalist id="product-categories">{categories.map((name) => <option key={name} value={name} />)}</datalist>
        </label>
        <label className="grid gap-1.5 text-sm">Status
          <select value={draft.status} onChange={(e) => set({ status: e.target.value as ProductDraft['status'] })} className={field}>
            <option value="active">Active (visible on your store)</option>
            <option value="draft">Draft (hidden)</option>
            <option value="archived">Archived (hidden)</option>
          </select>
        </label>
        <label className="grid gap-1.5 text-sm sm:col-span-2">Description
          <textarea rows={4} value={draft.description} onChange={(e) => set({ description: e.target.value })} placeholder="What it is, what it is made of, who it is for" maxLength={5000} className={`${field} resize-y`} />
        </label>
      </section>

      {/* Options */}
      <section className={sectionClass} aria-label="Options">
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" className="mt-1" checked={draft.hasVariants} onChange={(e) => set({ hasVariants: e.target.checked })} />
          <span>
            <span className="block text-sm font-semibold">This product comes in different options</span>
            <span className="block text-xs text-muted-foreground">For example sizes, colours or materials. Shoppers pick one when they order.</span>
          </span>
        </label>
        {draft.hasVariants && (
          <div className="mt-4 grid gap-3">
            {groups.map((group) => (
              <OptionEditor key={group.name} group={group}
                onRename={(to) => set({ variants: renameOption(draft.variants, group.name, to) })}
                onAdd={(raw) => set({ variants: addVariantValues(draft.variants, group.name, raw) })}
                onRemoveValue={(value) => set({ variants: removeVariantValue(draft.variants, group.name, value) })}
                onRemove={() => set({ variants: removeOption(draft.variants, group.name) })} />
            ))}
            {groups.length < MAX_OPTIONS && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Add an option:</span>
                <NewOption groups={groups.map((g) => g.name)} onCreate={(name, values) => set({ variants: addVariantValues(draft.variants, name, values) })} suggestions={OPTION_SUGGESTIONS} />
              </div>
            )}
          </div>
        )}
      </section>

      {/* Stock */}
      <section className={`${sectionClass} grid gap-3 sm:grid-cols-2`} aria-label="Stock">
        <label className="grid gap-1.5 text-sm">SKU <span className="-mt-1 text-xs text-muted-foreground">Optional. Your own code for this product.</span>
          <input value={draft.sku} onChange={(e) => set({ sku: e.target.value })} maxLength={64} className={field} />
        </label>
        <div className="grid gap-1.5 text-sm">
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={draft.trackInventory} onChange={(e) => set({ trackInventory: e.target.checked, quantity: e.target.checked ? (draft.quantity || '0') : '' })} />
            Track stock
          </label>
          <input type="number" min="0" step="1" aria-label="Stock quantity" placeholder="How many do you have?" disabled={!draft.trackInventory} value={draft.trackInventory ? draft.quantity : ''} onChange={(e) => set({ quantity: e.target.value })} className={field} />
        </div>
      </section>

      {/* Search appearance */}
      <section className={sectionClass} aria-label="Search appearance">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold">How it looks in search results</h4>
            <p className="text-xs text-muted-foreground">
              {draft.seoCustom ? 'Using the title and description you wrote.' : 'Seltra writes this for you from the name and description, and keeps it up to date.'}
            </p>
          </div>
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" checked={draft.seoCustom} onChange={(e) => set({ seoCustom: e.target.checked, seoTitle: e.target.checked && !draft.seoTitle ? seoAuto?.seoTitle ?? draft.name : draft.seoTitle, seoDescription: e.target.checked && !draft.seoDescription ? seoAuto?.seoDescription ?? '' : draft.seoDescription })} />
            Write my own
          </label>
        </div>
        <div className="mt-3 rounded-xl border border-border bg-background px-3 py-2.5" aria-label="Search result preview">
          {titleShown || descriptionShown ? (
            <>
              <div className="truncate text-sm font-medium text-[#8ab4f8]">{titleShown || draft.name || 'Product title'}</div>
              <div className="line-clamp-2 text-xs text-muted-foreground">{descriptionShown}</div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">{mode === 'add' ? 'It will appear here once the product is added. You can change it any time.' : 'It will be written when you save.'}</p>
          )}
          {!draft.seoCustom && mode === 'edit' && <p className="mt-1 text-[11px] text-muted-foreground/70">Updates when you save.</p>}
        </div>
        {draft.seoCustom && (
          <div className="mt-3 grid gap-3">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">Title <span className="font-normal text-muted-foreground">({draft.seoTitle.length}/{SEO_TITLE_LIMIT})</span></span>
              <input maxLength={SEO_TITLE_LIMIT} value={draft.seoTitle} onChange={(e) => set({ seoTitle: e.target.value })} className={field} />
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">Description <span className="font-normal text-muted-foreground">({draft.seoDescription.length}/{SEO_DESCRIPTION_LIMIT})</span></span>
              <textarea rows={2} maxLength={SEO_DESCRIPTION_LIMIT} value={draft.seoDescription} onChange={(e) => set({ seoDescription: e.target.value })} className={`${field} resize-none`} />
            </label>
          </div>
        )}
      </section>
    </div>
  )
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background py-1 pl-3 pr-1.5 text-xs">
      {label}
      <button type="button" aria-label={`Remove ${label}`} onClick={onRemove} className="rounded-full p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"><X className="h-3 w-3" /></button>
    </span>
  )
}

function OptionEditor({ group, onRename, onAdd, onRemoveValue, onRemove }: {
  group: { name: string; values: string[] }
  onRename: (to: string) => void
  onAdd: (raw: string) => void
  onRemoveValue: (value: string) => void
  onRemove: () => void
}) {
  const [name, setName] = useState(group.name)
  const [value, setValue] = useState('')
  const commit = () => { if (value.trim()) { onAdd(value); setValue('') } }
  return (
    <div className="rounded-xl border border-border bg-background/70 p-3">
      <div className="flex items-center gap-2">
        <input aria-label="Option name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name.trim() !== group.name) onRename(name); else setName(group.name) }}
          className={`${field} !py-1.5 font-medium`} />
        <button type="button" aria-label={`Remove option ${group.name}`} onClick={onRemove} className="shrink-0 rounded-full p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {group.values.map((item) => <Chip key={item} label={item} onRemove={() => onRemoveValue(item)} />)}
      </div>
      <div className="mt-2 flex gap-2">
        <input aria-label={`Add a ${group.name} value`} value={value} onChange={(e) => setValue(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit() } }}
          placeholder="Type a value and press Enter. Several at once: S, M, L" className={`${field} !py-1.5`} />
        <button type="button" onClick={commit} disabled={!value.trim()} className="shrink-0 rounded-xl border border-border px-3 text-sm hover:bg-muted disabled:opacity-50"><Plus className="h-4 w-4" /></button>
      </div>
    </div>
  )
}

function NewOption({ groups, suggestions, onCreate }: { groups: string[]; suggestions: string[]; onCreate: (name: string, values: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [values, setValues] = useState('')
  const taken = (candidate: string) => groups.some((g) => g.toLowerCase() === candidate.trim().toLowerCase())
  const create = () => {
    if (!name.trim() || !values.trim() || taken(name)) return
    onCreate(name, values); setName(''); setValues(''); setOpen(false)
  }
  if (!open) {
    return (
      <>
        {suggestions.filter((s) => !taken(s)).slice(0, 3).map((s) => (
          <button key={s} type="button" onClick={() => { setName(s); setOpen(true) }} className="rounded-full border border-dashed border-border px-3 py-1 text-xs hover:bg-muted">+ {s}</button>
        ))}
        <button type="button" onClick={() => setOpen(true)} className="rounded-full border border-dashed border-border px-3 py-1 text-xs hover:bg-muted">+ Other</button>
      </>
    )
  }
  return (
    <div className="grid w-full gap-2 rounded-xl border border-border bg-background/70 p-3 sm:grid-cols-[10rem_1fr_auto]">
      <input aria-label="New option name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Option, e.g. Size" className={`${field} !py-1.5`} />
      <input aria-label="New option values" value={values} onChange={(e) => setValues(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); create() } }} placeholder="Values, e.g. S, M, L" className={`${field} !py-1.5`} />
      <div className="flex gap-2">
        <button type="button" onClick={create} disabled={!name.trim() || !values.trim() || taken(name)} className="rounded-xl bg-primary px-3 text-sm text-primary-foreground disabled:opacity-50">Add</button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-border px-3 text-sm">Cancel</button>
      </div>
      {taken(name) && <p className="text-xs text-destructive sm:col-span-3">You already have an option called {name.trim()}.</p>}
    </div>
  )
}
