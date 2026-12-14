// The Project Brief: what the merchant and Seltra agreed for one app. Pure functions only (no database),
// so the rules are testable on their own. The database row holds `BriefContent`; versions are append-only.

export const BRIEF_SCHEMA_VERSION = 1
export const MAX_BRIEF_BYTES = 64 * 1024

export const SECTION_KINDS = [
  'hero-editorial', 'hero-split', 'hero-offer', 'category-strip', 'product-grid', 'product-carousel',
  'promo-banner', 'story', 'testimonials', 'menu-list', 'booking-cta', 'faq', 'footer',
] as const
export const DENSITIES = ['airy', 'balanced', 'compact'] as const
export const IMAGERY = ['full-bleed photo', 'product cutouts', 'illustration', 'minimal'] as const
export const REUSE = ['products', 'orders', 'payments', 'customers', 'bookings', 'files', 'email', 'sign_in'] as const
/** Web fonts the preview renderer and generated apps can both load. */
export const FONTS = [
  'Inter', 'Manrope', 'DM Sans', 'Work Sans', 'Poppins', 'Outfit', 'Plus Jakarta Sans', 'Space Grotesk',
  'Playfair Display', 'Cormorant Garamond', 'Fraunces', 'Lora', 'Libre Baskerville', 'DM Serif Display',
  'Archivo', 'Syne', 'Bricolage Grotesque', 'IBM Plex Sans', 'Nunito', 'Rubik',
] as const

export type SectionKind = (typeof SECTION_KINDS)[number]
export type DesignDirection = {
  id: string
  version: number
  name: string
  rationale: string
  layout: string
  navigation: string
  palette: { background: string; surface: string; text: string; primary: string; accent: string }
  typography: { display: string; body: string }
  density: (typeof DENSITIES)[number]
  imagery: (typeof IMAGERY)[number]
  sections: Array<{ kind: SectionKind; note?: string }>
  copy?: DirectionCopy
  superseded?: boolean
}

export type DirectionCopy = {
  storeName?: string
  headline: string
  subhead?: string
  cta?: string
  products: Array<{ name: string; price?: string }>
  categories: string[]
  story?: string
  photoQuery?: string
}

export type BriefContent = {
  schemaVersion: 1
  origin: { request: string; mode: 'chat' | 'plan' | 'build'; chatId?: number }
  conversationFacts: string[]
  requirements: Array<{ id: string; text: string; agreed: boolean }>
  directions: DesignDirection[]
  selectedDirectionId?: string
  reuse: Array<(typeof REUSE)[number]>
  data: { collections: Array<{ name: string; fields: Record<string, string>; access: string }> }
  auth: { required: boolean; methods: string[]; roles: Array<{ name: string; can: string[] }> }
  integrations: string[]
  acceptanceCriteria: Array<{ id: string; text: string }>
  openQuestions: Array<{ id: string; text: string; answer?: string }>
  constraints: string[]
}

/** Fields a patch may replace. Everything else (version, status, approval) belongs to the service. */
export const PATCHABLE = [
  'origin', 'conversationFacts', 'requirements', 'directions', 'selectedDirectionId', 'reuse', 'data', 'auth',
  'integrations', 'acceptanceCriteria', 'openQuestions', 'constraints',
] as const
export type BriefPatch = Partial<Pick<BriefContent, (typeof PATCHABLE)[number]>> & { selectedDirectionId?: string | null }

export type BriefStatus = 'draft' | 'approved' | 'superseded'
export type BriefAuthor = 'merchant' | 'seltra'

/** What callers see: the content plus the version facts kept in columns. */
export type BriefView = BriefContent & {
  version: number
  status: BriefStatus
  updatedAt: string
  updatedBy: BriefAuthor
  approved?: { version: number; at: string; by: string }
}

export class BriefValidationError extends Error {
  constructor(readonly path: string, message: string) {
    super(`${path}: ${message}`)
  }
}

export function emptyBrief(origin: BriefContent['origin'] = { request: '', mode: 'plan' }): BriefContent {
  return {
    schemaVersion: 1,
    origin,
    conversationFacts: [],
    requirements: [],
    directions: [],
    reuse: [],
    data: { collections: [] },
    auth: { required: false, methods: [], roles: [] },
    integrations: [],
    acceptanceCriteria: [],
    openQuestions: [],
    constraints: [],
  }
}

// ---- validation -----------------------------------------------------------------------------------------

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const HEX = /^#[0-9a-fA-F]{6}$/

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function text(value: unknown, path: string, max: number, { optional = false, allowEmpty = false } = {}): string | undefined {
  if (value === undefined && optional) return undefined
  if (typeof value !== 'string') throw new BriefValidationError(path, 'must be text')
  const trimmed = value.trim()
  if (!allowEmpty && !trimmed) throw new BriefValidationError(path, 'must not be empty')
  if (trimmed.length > max) throw new BriefValidationError(path, `must be at most ${max} characters`)
  return trimmed
}

function list<T>(value: unknown, path: string, max: number, item: (entry: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) throw new BriefValidationError(path, 'must be a list')
  if (value.length > max) throw new BriefValidationError(path, `must have at most ${max} entries`)
  return value.map((entry, index) => item(entry, `${path}[${index}]`))
}

function oneOf<T extends readonly string[]>(value: unknown, path: string, allowed: T): T[number] {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value))
    throw new BriefValidationError(path, `must be one of: ${allowed.join(', ')}`)
  return value as T[number]
}

function id(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ID.test(value)) throw new BriefValidationError(path, 'must be a short id (letters, digits, - or _)')
  return value
}

function uniqueIds(items: Array<{ id: string }>, path: string) {
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) throw new BriefValidationError(path, `has the id "${item.id}" twice`)
    seen.add(item.id)
  }
}

export function validateDirection(value: unknown, path = 'direction'): DesignDirection {
  if (!isObject(value)) throw new BriefValidationError(path, 'must be an object')
  const palette = value.palette
  if (!isObject(palette)) throw new BriefValidationError(`${path}.palette`, 'must be an object')
  const typography = value.typography
  if (!isObject(typography)) throw new BriefValidationError(`${path}.typography`, 'must be an object')
  const colour = (key: string) => {
    const v = palette[key]
    if (typeof v !== 'string' || !HEX.test(v)) throw new BriefValidationError(`${path}.palette.${key}`, 'must be a colour like #1A2B3C')
    return v.toUpperCase()
  }
  const version = value.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > 1000)
    throw new BriefValidationError(`${path}.version`, 'must be a whole number from 1')
  const sections = list(value.sections, `${path}.sections`, 14, (entry, p) => {
    if (!isObject(entry)) throw new BriefValidationError(p, 'must be an object')
    const note = text(entry.note, `${p}.note`, 200, { optional: true })
    return { kind: oneOf(entry.kind, `${p}.kind`, SECTION_KINDS), ...(note ? { note } : {}) }
  })
  if (sections.length < 2) throw new BriefValidationError(`${path}.sections`, 'needs at least 2 sections')
  return {
    id: id(value.id, `${path}.id`),
    version,
    name: text(value.name, `${path}.name`, 60)!,
    rationale: text(value.rationale, `${path}.rationale`, 400)!,
    layout: text(value.layout, `${path}.layout`, 300)!,
    navigation: text(value.navigation, `${path}.navigation`, 200)!,
    palette: { background: colour('background'), surface: colour('surface'), text: colour('text'), primary: colour('primary'), accent: colour('accent') },
    typography: { display: oneOf(typography.display, `${path}.typography.display`, FONTS), body: oneOf(typography.body, `${path}.typography.body`, FONTS) },
    density: oneOf(value.density, `${path}.density`, DENSITIES),
    imagery: oneOf(value.imagery, `${path}.imagery`, IMAGERY),
    sections,
    ...(value.copy !== undefined ? { copy: validateCopy(value.copy, `${path}.copy`) } : {}),
    ...(value.superseded === true ? { superseded: true } : {}),
  }
}

function validateCopy(value: unknown, path: string): DirectionCopy {
  if (!isObject(value)) throw new BriefValidationError(path, 'must be an object')
  const products = list(value.products ?? [], `${path}.products`, 6, (entry, p) => {
    if (!isObject(entry)) throw new BriefValidationError(p, 'must be an object')
    const price = text(entry.price, `${p}.price`, 16, { optional: true })
    return { name: text(entry.name, `${p}.name`, 40)!, ...(price ? { price } : {}) }
  })
  const categories = list(value.categories ?? [], `${path}.categories`, 6, (entry, p) => text(entry, p, 20)!)
  const subhead = text(value.subhead, `${path}.subhead`, 160, { optional: true })
  const cta = text(value.cta, `${path}.cta`, 24, { optional: true })
  const story = text(value.story, `${path}.story`, 240, { optional: true })
  const photoQuery = text(value.photoQuery, `${path}.photoQuery`, 60, { optional: true })
  const storeName = text(value.storeName, `${path}.storeName`, 40, { optional: true })
  return {
    ...(storeName ? { storeName } : {}),
    headline: text(value.headline, `${path}.headline`, 80)!,
    products,
    categories,
    ...(subhead ? { subhead } : {}),
    ...(cta ? { cta } : {}),
    ...(story ? { story } : {}),
    ...(photoQuery ? { photoQuery } : {}),
  }
}

/** Throws BriefValidationError on the first problem; returns a normalised copy. */
export function validateBrief(value: unknown): BriefContent {
  if (!isObject(value)) throw new BriefValidationError('brief', 'must be an object')
  if (value.schemaVersion !== BRIEF_SCHEMA_VERSION) throw new BriefValidationError('schemaVersion', `must be ${BRIEF_SCHEMA_VERSION}`)
  const origin = value.origin
  if (!isObject(origin)) throw new BriefValidationError('origin', 'must be an object')
  const chatId = origin.chatId
  if (chatId !== undefined && (typeof chatId !== 'number' || !Number.isSafeInteger(chatId) || chatId < 1))
    throw new BriefValidationError('origin.chatId', 'must be a positive whole number')
  const data = value.data
  if (!isObject(data)) throw new BriefValidationError('data', 'must be an object')
  const auth = value.auth
  if (!isObject(auth)) throw new BriefValidationError('auth', 'must be an object')
  if (typeof auth.required !== 'boolean') throw new BriefValidationError('auth.required', 'must be true or false')

  const brief: BriefContent = {
    schemaVersion: 1,
    origin: {
      request: text(origin.request, 'origin.request', 4000, { allowEmpty: true })!,
      mode: oneOf(origin.mode, 'origin.mode', ['chat', 'plan', 'build'] as const),
      ...(chatId !== undefined ? { chatId: chatId as number } : {}),
    },
    conversationFacts: list(value.conversationFacts, 'conversationFacts', 40, (e, p) => text(e, p, 300)!),
    requirements: list(value.requirements, 'requirements', 100, (e, p) => {
      if (!isObject(e)) throw new BriefValidationError(p, 'must be an object')
      if (typeof e.agreed !== 'boolean') throw new BriefValidationError(`${p}.agreed`, 'must be true or false')
      return { id: id(e.id, `${p}.id`), text: text(e.text, `${p}.text`, 500)!, agreed: e.agreed }
    }),
    directions: list(value.directions, 'directions', 12, validateDirection),
    reuse: [...new Set(list(value.reuse, 'reuse', REUSE.length, (e, p) => oneOf(e, p, REUSE)))],
    data: {
      collections: list(data.collections, 'data.collections', 30, (e, p) => {
        if (!isObject(e) || !isObject(e.fields)) throw new BriefValidationError(p, 'must have a name, fields and access')
        const fields = Object.entries(e.fields)
        if (fields.length > 60) throw new BriefValidationError(`${p}.fields`, 'must have at most 60 fields')
        return {
          name: text(e.name, `${p}.name`, 60)!,
          fields: Object.fromEntries(fields.map(([k, v]) => [text(k, `${p}.fields`, 60)!, text(v, `${p}.fields.${k}`, 120)!])),
          access: text(e.access, `${p}.access`, 200)!,
        }
      }),
    },
    auth: {
      required: auth.required,
      methods: list(auth.methods, 'auth.methods', 10, (e, p) => text(e, p, 40)!),
      roles: list(auth.roles, 'auth.roles', 20, (e, p) => {
        if (!isObject(e)) throw new BriefValidationError(p, 'must be an object')
        return { name: text(e.name, `${p}.name`, 60)!, can: list(e.can, `${p}.can`, 40, (c, cp) => text(c, cp, 120)!) }
      }),
    },
    integrations: list(value.integrations, 'integrations', 20, (e, p) => text(e, p, 80)!),
    acceptanceCriteria: list(value.acceptanceCriteria, 'acceptanceCriteria', 60, (e, p) => {
      if (!isObject(e)) throw new BriefValidationError(p, 'must be an object')
      return { id: id(e.id, `${p}.id`), text: text(e.text, `${p}.text`, 500)! }
    }),
    openQuestions: list(value.openQuestions, 'openQuestions', 20, (e, p) => {
      if (!isObject(e)) throw new BriefValidationError(p, 'must be an object')
      const answer = text(e.answer, `${p}.answer`, 1000, { optional: true, allowEmpty: true })
      return { id: id(e.id, `${p}.id`), text: text(e.text, `${p}.text`, 500)!, ...(answer ? { answer } : {}) }
    }),
    constraints: list(value.constraints, 'constraints', 40, (e, p) => text(e, p, 300)!),
  }
  uniqueIds(brief.requirements, 'requirements')
  uniqueIds(brief.acceptanceCriteria, 'acceptanceCriteria')
  uniqueIds(brief.openQuestions, 'openQuestions')
  const directionKeys = brief.directions.map((d) => ({ id: `${d.id}@${d.version}` }))
  uniqueIds(directionKeys, 'directions')

  if (value.selectedDirectionId !== undefined && value.selectedDirectionId !== null) {
    const selected = id(value.selectedDirectionId, 'selectedDirectionId')
    if (!brief.directions.some((d) => d.id === selected && !d.superseded))
      throw new BriefValidationError('selectedDirectionId', 'must name one of the current directions')
    brief.selectedDirectionId = selected
  }
  if (Buffer.byteLength(JSON.stringify(brief), 'utf8') > MAX_BRIEF_BYTES)
    throw new BriefValidationError('brief', `is larger than ${MAX_BRIEF_BYTES / 1024} KB`)
  return brief
}

/** Top-level replace of the patchable fields; unknown keys are refused rather than silently dropped. */
export function applyPatch(current: BriefContent, patch: unknown): BriefContent {
  if (!isObject(patch)) throw new BriefValidationError('patch', 'must be an object')
  const keys = Object.keys(patch)
  if (!keys.length) throw new BriefValidationError('patch', 'changes nothing')
  for (const key of keys) {
    if (!(PATCHABLE as readonly string[]).includes(key)) throw new BriefValidationError(`patch.${key}`, 'cannot be changed')
  }
  const next: Record<string, unknown> = { ...current, ...patch }
  if (next.selectedDirectionId === null) delete next.selectedDirectionId
  return validateBrief(next)
}

/** The current (not superseded) version of the selected direction, or undefined. */
export function selectedDirection(brief: BriefContent): DesignDirection | undefined {
  if (!brief.selectedDirectionId) return undefined
  const matches = brief.directions.filter((d) => d.id === brief.selectedDirectionId && !d.superseded)
  return matches.sort((a, b) => b.version - a.version)[0]
}

/** Stable JSON (sorted keys) so equal content compares equal and the repo copy diffs cleanly. */
export function canonicalJson(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort) : isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v
  return JSON.stringify(sort(value), null, 2) + '\n'
}
