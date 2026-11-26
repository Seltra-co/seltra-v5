// Project capability manifest: what a generated app genuinely needs, decided BEFORE the build.
// Pure functions only (no I/O) so the planner, the backend sync path and the tests share one contract.

export const CAPABILITY_VERSION = 1

export type ApplicationType = 'static' | 'dynamic' | 'data_driven' | 'authenticated' | 'commerce' | 'marketplace' | 'full_stack'
export type AuthMethod = 'email_password' | 'magic_link' | 'oauth'
export type CollectionAccess =
  /** Anyone may create (contact forms, waitlists); nobody but the merchant can read. */
  | 'public_create'
  /** Anyone may read; only the merchant (server side) writes. */
  | 'public_read'
  /** Signed-in users create/read/update/delete only their own records. */
  | 'owner'
  /** Signed-in users with the `admin` role may read/write everything in the collection. */
  | 'admin'

export interface CollectionDeclaration {
  name: string
  access: CollectionAccess
  /** Optional field whitelist/types used for server-side validation. Unknown fields are rejected when present. */
  fields?: Record<string, 'string' | 'number' | 'boolean' | 'date' | 'json'>
}

export interface ProjectCapabilities {
  version: number
  applicationType: ApplicationType
  data: { required: boolean; purpose?: string[]; persistence: 'none' | 'project_database'; collections?: CollectionDeclaration[] }
  authentication: { required: boolean; methods?: AuthMethod[]; roles?: string[]; sessionRequired?: boolean }
  storage: { fileStorageRequired: boolean; categories?: string[] }
  commerce: { required: boolean; catalog: boolean; orders: boolean; customerAccounts: boolean }
  email: { required: boolean; purposes?: string[] }
  integrations?: string[]
  declaredBy: 'planner' | 'classifier' | 'merchant'
  /** high = explicit wording; medium = inferred; low = guessed, needs the merchant to confirm the plan. */
  confidence: 'high' | 'medium' | 'low'
  clarification?: string
}

export const STATIC_CAPABILITIES: ProjectCapabilities = Object.freeze({
  version: CAPABILITY_VERSION,
  applicationType: 'static',
  data: { required: false, persistence: 'none' },
  authentication: { required: false },
  storage: { fileStorageRequired: false },
  commerce: { required: false, catalog: false, orders: false, customerAccounts: false },
  email: { required: false },
  declaredBy: 'classifier',
  confidence: 'high',
}) as ProjectCapabilities

const APPLICATION_TYPES: ApplicationType[] = ['static', 'dynamic', 'data_driven', 'authenticated', 'commerce', 'marketplace', 'full_stack']
const AUTH_METHODS: AuthMethod[] = ['email_password', 'magic_link', 'oauth']
const ACCESS: CollectionAccess[] = ['public_create', 'public_read', 'owner', 'admin']
const NAME_RE = /^[a-z][a-z0-9_]{0,39}$/
const ROLE_RE = /^[a-z][a-z0-9_-]{0,31}$/

function bool(value: unknown, fallback = false): boolean { return typeof value === 'boolean' ? value : fallback }
function strings(value: unknown, max = 12, maxLen = 64): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out = [...new Set(value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter((item) => item.length > 0 && item.length <= maxLen))].slice(0, max)
  return out.length ? out : undefined
}
function record(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {} }

function collections(value: unknown): CollectionDeclaration[] | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Set<string>()
  const out: CollectionDeclaration[] = []
  for (const raw of value.slice(0, 24)) {
    const item = record(raw)
    const name = typeof item.name === 'string' ? item.name.trim().toLowerCase() : ''
    if (!NAME_RE.test(name) || seen.has(name)) continue
    // Fail closed: an unknown/missing access mode becomes the most restrictive one (owner-only).
    const access = ACCESS.includes(item.access as CollectionAccess) ? item.access as CollectionAccess : 'owner'
    const fields: Record<string, 'string' | 'number' | 'boolean' | 'date' | 'json'> = {}
    for (const [key, type] of Object.entries(record(item.fields)).slice(0, 40)) {
      if (NAME_RE.test(key) && ['string', 'number', 'boolean', 'date', 'json'].includes(type as string)) fields[key] = type as 'string'
    }
    seen.add(name)
    out.push({ name, access, ...(Object.keys(fields).length ? { fields } : {}) })
  }
  return out.length ? out : undefined
}

/** Validates untrusted planner/merchant input and enforces cross-field consistency. Never throws. */
export function normalizeCapabilities(input: unknown, declaredBy: ProjectCapabilities['declaredBy'] = 'planner'): ProjectCapabilities {
  const raw = record(input)
  const data = record(raw.data)
  const auth = record(raw.authentication)
  const storage = record(raw.storage)
  const commerce = record(raw.commerce)
  const email = record(raw.email)

  let applicationType: ApplicationType = APPLICATION_TYPES.includes(raw.applicationType as ApplicationType) ? raw.applicationType as ApplicationType : 'static'
  const authRequired = bool(auth.required)
  const commerceRequired = bool(commerce.required) || applicationType === 'commerce' || applicationType === 'marketplace'
  const dataRequired = bool(data.required)
  const fileStorage = bool(storage.fileStorageRequired)

  const methods = (strings(auth.methods, 3) ?? []).filter((m): m is AuthMethod => AUTH_METHODS.includes(m as AuthMethod))
  const roles = (strings(auth.roles, 8, 32) ?? []).map((r) => r.toLowerCase()).filter((r) => ROLE_RE.test(r))
  const declared = collections(data.collections)

  const anything = authRequired || dataRequired || fileStorage || commerceRequired || bool(email.required)
  // A "static" site that declares services is internally contradictory: the services win, the type is corrected.
  if (applicationType === 'static' && anything) {
    applicationType = commerceRequired ? 'commerce' : authRequired ? 'authenticated' : 'data_driven'
  }
  if (!anything) applicationType = 'static'

  const needsDatabase = dataRequired || authRequired || fileStorage
  const result: ProjectCapabilities = {
    version: CAPABILITY_VERSION,
    applicationType,
    data: {
      required: dataRequired,
      ...(strings(data.purpose) ? { purpose: strings(data.purpose) } : {}),
      persistence: needsDatabase ? 'project_database' : 'none',
      ...(declared && dataRequired ? { collections: declared } : {}),
    },
    authentication: authRequired
      ? { required: true, methods: methods.length ? methods : ['email_password'], roles: roles.length ? roles : ['user'], sessionRequired: auth.sessionRequired === false ? false : true }
      : { required: false },
    storage: { fileStorageRequired: fileStorage, ...(strings(storage.categories) ? { categories: strings(storage.categories) } : {}) },
    commerce: {
      required: commerceRequired,
      catalog: commerceRequired ? bool(commerce.catalog, true) : false,
      orders: commerceRequired ? bool(commerce.orders, true) : false,
      customerAccounts: commerceRequired ? bool(commerce.customerAccounts) || authRequired : false,
    },
    email: { required: bool(email.required), ...(strings(email.purposes) ? { purposes: strings(email.purposes) } : {}) },
    ...(strings(raw.integrations, 12) ? { integrations: strings(raw.integrations, 12) } : {}),
    declaredBy,
    confidence: raw.confidence === 'high' || raw.confidence === 'medium' || raw.confidence === 'low' ? raw.confidence : 'medium',
    ...(typeof raw.clarification === 'string' && raw.clarification.trim() ? { clarification: raw.clarification.trim().slice(0, 300) } : {}),
  }
  return result
}

const NEGATED_AUTH = /\b(no|without|don'?t need|doesn'?t need|not need(?:ing)?)\s+(?:any\s+)?(?:user\s+)?(?:log ?in|sign ?in|sign ?up|accounts?|authentication|auth|registration)\b/i
const NEGATED_DATA = /\b(no|without|don'?t need|doesn'?t need)\s+(?:a\s+|any\s+)?(?:database|backend|persistence|storage)\b/i
const STRONG_AUTH = /\b(log ?in|sign ?in|sign ?up|register|registration|user accounts?|customer accounts?|member(?:s|ship)? (?:area|accounts?|portal)|authentication|password|my account|client portal|customer portal|staff portal|role[- ]based|admin (?:panel|dashboard))\b/i
const WEAK_AUTH = /\b(accounts?|members?|profile|portal|dashboard)\b/i
const STRONG_DATA = /\b(database|persist(?:ent)?|save(?:s|d)? (?:the |their |user )?(?:data|records|entries|submissions)|submissions?|bookings?|reservations?|appointments?|waitlist|sign-?ups? list|crm|leads?|survey|polls?|tracker|inventory|orders? history|todo|to-do|task manager|journal|notes? app|comments?|reviews? (?:system|submitted)|saved (?:items|favou?rites))\b/i
const WEAK_DATA = /\b(booking|schedule|scheduling|manage|management|track|dashboard|quote|request)\b/i
const COMMERCE = /\b(e-?commerce|online (?:store|shop)|storefront|shopify|sell(?:ing)? (?:products|online|goods|items)|shop|product catalog|add to cart|cart|checkout|merchandise)\b/i
const MARKETPLACE = /\b(marketplace|multi-?vendor|vendors? (?:and|&) (?:buyers|customers)|sellers? (?:and|&) buyers|multi-?tenant)\b/i
const FILES = /\b(upload(?:s|ed|ing)?|attachments?|file sharing|media library|document (?:storage|vault)|resume upload|photo (?:upload|sharing)|image uploads?)\b/i
const EMAIL = /\b(newsletter|email (?:notifications?|confirmations?|receipts?|updates?)|send (?:an )?emails?|transactional emails?|order confirmation)\b/i
const STATIC = /\b(landing page|portfolio|brochure|marketing (?:site|website)|one-?page|personal (?:website|site)|static (?:site|website)|coming soon|informational)\b/i
const SUBMISSION_PURPOSE = /\b(contact form|submissions?|waitlist|leads?|newsletter|enquir(?:y|ies)|inquir(?:y|ies)|survey|poll|rsvp)\b/i

/**
 * Deterministic safety net: used when the planner supplied no manifest, and to cross-check the planner's.
 * It is conservative: weak signals produce `low` confidence + a clarification, never silent provisioning.
 */
export function classifyCapabilities(prompt: string): ProjectCapabilities {
  const text = (prompt ?? '').slice(0, 8000)
  const denyAuth = NEGATED_AUTH.test(text)
  const denyData = NEGATED_DATA.test(text)
  const marketplace = MARKETPLACE.test(text)
  const commerce = marketplace || COMMERCE.test(text)
  const strongAuth = !denyAuth && STRONG_AUTH.test(text)
  const strongData = !denyData && STRONG_DATA.test(text)
  const weakAuth = !denyAuth && !strongAuth && WEAK_AUTH.test(text) && /\b(app|application|platform|tool|saas|system|software)\b/i.test(text)
  const weakData = !denyData && !strongData && WEAK_DATA.test(text) && /\b(app|application|platform|tool|saas|system|software)\b/i.test(text)
  const files = !denyData && FILES.test(text)
  const email = EMAIL.test(text)
  const submissions = SUBMISSION_PURPOSE.test(text)

  const authRequired = strongAuth || marketplace
  const dataRequired = strongData || authRequired || files
  const isStaticOnly = STATIC.test(text) && !authRequired && !dataRequired && !commerce

  if (!authRequired && !dataRequired && !commerce && !files && !email) {
    if (weakAuth || weakData) {
      return normalizeCapabilities({
        applicationType: 'data_driven',
        data: { required: true, purpose: ['application data'] },
        authentication: { required: weakAuth },
        confidence: 'low',
        clarification: 'This looks like an app that may need to save data or sign people in. Should Seltra set up storage and accounts for it?',
      }, 'classifier')
    }
    return { ...STATIC_CAPABILITIES, confidence: isStaticOnly ? 'high' : 'medium' }
  }

  const applicationType: ApplicationType = marketplace ? 'marketplace'
    : commerce ? 'commerce'
    : authRequired ? (files || /\b(admin|roles?|staff)\b/i.test(text) ? 'full_stack' : 'authenticated')
    : submissions ? 'dynamic'
    : 'data_driven'

  const purposes: string[] = []
  if (submissions) purposes.push('form submissions')
  if (/\bbookings?|reservations?|appointments?\b/i.test(text)) purposes.push('bookings')
  if (/\binventory\b/i.test(text)) purposes.push('inventory')
  if (authRequired) purposes.push('user records')

  const wantsAdmin = /\b(admin|staff|roles?)\b/i.test(text)
  return normalizeCapabilities({
    applicationType,
    data: { required: dataRequired, purpose: purposes.length ? purposes : undefined },
    authentication: authRequired ? { required: true, methods: ['email_password'], roles: wantsAdmin ? ['user', 'admin'] : ['user'] } : { required: false },
    storage: { fileStorageRequired: files, categories: files ? ['user_uploads'] : undefined },
    commerce: commerce ? { required: true, catalog: true, orders: true, customerAccounts: authRequired } : { required: false },
    email: { required: email },
    confidence: 'high',
  }, 'classifier')
}

/** Merge planner output with the classifier: the planner wins, but never silently weaker than an explicit signal. */
export function resolveCapabilities(prompt: string, plannerManifest?: unknown): ProjectCapabilities {
  const classified = classifyCapabilities(prompt)
  if (!plannerManifest || typeof plannerManifest !== 'object') return classified
  const planned = normalizeCapabilities(plannerManifest, 'planner')
  // Clear requirements in the prompt must not be dropped by an under-declaring planner.
  if (classified.confidence === 'high' && classified.applicationType !== 'static') {
    const needsMore =
      (classified.authentication.required && !planned.authentication.required) ||
      (classified.data.required && !planned.data.required && planned.data.persistence !== 'project_database') ||
      (classified.commerce.required && !planned.commerce.required)
    if (needsMore) {
      return normalizeCapabilities({
        ...planned,
        applicationType: classified.applicationType,
        data: { ...planned.data, required: planned.data.required || classified.data.required, purpose: planned.data.purpose ?? classified.data.purpose },
        authentication: planned.authentication.required ? planned.authentication : classified.authentication,
        commerce: planned.commerce.required ? planned.commerce : classified.commerce,
        storage: planned.storage.fileStorageRequired ? planned.storage : classified.storage,
        email: planned.email.required ? planned.email : classified.email,
        confidence: 'high',
      }, 'planner')
    }
  }
  return planned
}

export function needsProjectDatabase(c: ProjectCapabilities): boolean {
  return c.data.required || c.authentication.required || c.storage.fileStorageRequired
}

export function needsAuthService(c: ProjectCapabilities): boolean { return c.authentication.required }

/** True when the declaration may provision resources without the merchant explicitly approving the plan. */
export function isSafeToProvision(c: ProjectCapabilities, planApproved: boolean): boolean {
  if (!needsProjectDatabase(c)) return false
  return planApproved || c.confidence !== 'low'
}

/** Public, client-safe summary used by dashboard "Connectors" (no identifiers or secrets). */
export function connectorsFor(c: ProjectCapabilities): Array<{ id: string; label: string; purpose: string }> {
  const out: Array<{ id: string; label: string; purpose: string }> = []
  if (needsProjectDatabase(c)) out.push({ id: 'neon', label: 'Neon', purpose: 'Database' })
  if (c.authentication.required) out.push({ id: 'seltra-auth', label: 'Seltra Auth', purpose: 'Sign-in & accounts' })
  if (c.commerce.required && c.commerce.orders) out.push({ id: 'moolre', label: 'Moolre', purpose: 'Payments' })
  if (c.email.required) out.push({ id: 'resend', label: 'Resend', purpose: 'Email' })
  if (c.storage.fileStorageRequired) out.push({ id: 'r2', label: 'Cloudflare R2', purpose: 'File storage' })
  return out
}

/**
 * Text the classifier may read from a planner blueprint. Only purpose-bearing fields are used so that design copy
 * ("a login-free browsing experience", sample testimonials) cannot trigger provisioning.
 */
export function blueprintClassifierText(blueprint: unknown): string {
  if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) return ''
  const b = blueprint as Record<string, unknown>
  const parts: string[] = []
  for (const key of ['appName', 'name', 'title', 'summary', 'description', 'purpose', 'goal', 'userPrompt', 'prompt']) {
    if (typeof b[key] === 'string') parts.push(b[key] as string)
  }
  for (const key of ['features', 'requirements', 'userFlows', 'journeys']) {
    const value = b[key]
    if (Array.isArray(value)) for (const item of value.slice(0, 30)) {
      if (typeof item === 'string') parts.push(item)
      else if (item && typeof item === 'object') for (const v of Object.values(item as Record<string, unknown>)) if (typeof v === 'string') parts.push(v)
    }
  }
  if (Array.isArray(b.pages)) for (const page of b.pages.slice(0, 20)) {
    if (page && typeof page === 'object') for (const key of ['title', 'name', 'purpose']) { const v = (page as Record<string, unknown>)[key]; if (typeof v === 'string') parts.push(v) }
  }
  return parts.join('. ').slice(0, 8000)
}
