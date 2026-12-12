// Design directions for Plan: two genuinely different visual treatments of the same store, as structured specs
// (never HTML). One small model call proposes them; a deterministic check makes sure they really differ, and only
// the weaker one is regenerated, a bounded number of times. Refine and "show me another" touch one direction only.
// The Backend validates the spec again when it is written to the brief (it is the authority).

export const SECTION_KINDS = [
  "hero-editorial", "hero-split", "hero-offer", "category-strip", "product-grid", "product-carousel",
  "promo-banner", "story", "testimonials", "menu-list", "booking-cta", "faq", "footer",
] as const;
export const DENSITIES = ["airy", "balanced", "compact"] as const;
export const IMAGERY = ["full-bleed photo", "product cutouts", "illustration", "minimal"] as const;
export const FONTS = [
  "Inter", "Manrope", "DM Sans", "Work Sans", "Poppins", "Outfit", "Plus Jakarta Sans", "Space Grotesk",
  "Playfair Display", "Cormorant Garamond", "Fraunces", "Lora", "Libre Baskerville", "DM Serif Display",
  "Archivo", "Syne", "Bricolage Grotesque", "IBM Plex Sans", "Nunito", "Rubik",
] as const;

export type SectionKind = (typeof SECTION_KINDS)[number];
export type DesignDirection = {
  id: string;
  version: number;
  name: string;
  rationale: string;
  layout: string;
  navigation: string;
  palette: { background: string; surface: string; text: string; primary: string; accent: string };
  typography: { display: string; body: string };
  density: (typeof DENSITIES)[number];
  imagery: (typeof IMAGERY)[number];
  sections: Array<{ kind: SectionKind; note?: string }>;
  /** Real words and a photo search for the preview, so it reads like this store, not a template. */
  copy?: DirectionCopy;
  superseded?: boolean;
};

export type DirectionCopy = {
  /** The shop's name as the merchant gave it in the conversation (the store record may still carry a project name). */
  storeName?: string;
  headline: string;
  subhead?: string;
  cta?: string;
  products: Array<{ name: string; price?: string }>;
  categories: string[];
  story?: string;
  photoQuery?: string;
};

/** Optional preview copy; dropped (not failed) when unusable. */
export function normaliseCopy(value: unknown): DirectionCopy | undefined {
  if (!isObject(value)) return undefined;
  const headline = str(value.headline, 80);
  if (!headline) return undefined;
  const products = (Array.isArray(value.products) ? value.products : [])
    .map((p) => (isObject(p) ? { name: str(p.name, 40), price: str(p.price, 16) } : { name: str(p, 40), price: undefined }))
    .filter((p): p is { name: string; price: string | undefined } => Boolean(p.name))
    .slice(0, 6)
    .map((p) => (p.price ? { name: p.name, price: p.price } : { name: p.name }));
  const categories = (Array.isArray(value.categories) ? value.categories : []).map((c) => str(c, 20)).filter((c): c is string => Boolean(c)).slice(0, 6);
  const subhead = str(value.subhead, 160);
  const cta = str(value.cta, 24);
  const story = str(value.story, 240);
  const photoQuery = str(value.photoQuery, 60)?.replace(/[^\p{L}\p{N} ,'-]/gu, "").trim();
  const storeName = str(value.storeName, 40);
  return {
    ...(storeName ? { storeName } : {}),
    headline,
    products,
    categories,
    ...(subhead ? { subhead } : {}),
    ...(cta ? { cta } : {}),
    ...(story ? { story } : {}),
    ...(photoQuery ? { photoQuery } : {}),
  };
}

/** What the model knows about the merchant. Small on purpose (one cheap call). */
export type DirectionContext = {
  request: string;
  storeName?: string;
  category?: string;
  products?: string[];
  facts?: string[];
  reuse?: string[];
};

/** Sends chat messages to the Plan model and returns the text of the reply. */
export type Complete = (messages: Array<{ role: "system" | "user"; content: string }>, options: { maxTokens: number }) => Promise<string>;

export class DirectionsError extends Error {
  constructor(readonly code: "DIRECTIONS_UNREADABLE" | "DIRECTIONS_TOO_SIMILAR" | "DIRECTION_NOT_FOUND", message: string, readonly detail?: string[]) {
    super(message);
  }
}

export const MAX_REGENERATIONS = 2;

// ---- parsing ------------------------------------------------------------------------------------------------

const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
/** Trimmed text of at most `max` characters, cut at the last sentence (or word) end so it never stops mid-thought. */
export function clipText(text: string, max: number): string {
  const clean = text.trim()
  if (clean.length <= max) return clean
  const head = clean.slice(0, max)
  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("; "), head.lastIndexOf("! "), head.lastIndexOf("? "))
  if (sentence > max * 0.4) return head.slice(0, sentence + 1)
  const room = head.slice(0, max - 1)
  const word = room.lastIndexOf(" ")
  return `${(word > max * 0.6 ? room.slice(0, word) : room).replace(/[\s,;:–-]+$/, "")}…`
}
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? clipText(v, max) : undefined);
const pick = <T extends readonly string[]>(v: unknown, list: T): T[number] | undefined =>
  typeof v === "string" ? list.find((item) => item.toLowerCase() === v.trim().toLowerCase()) : undefined;

const SERIF_HINT = /serif|garamond|playfair|baskerville|lora|fraunces|caslon|didot|bodoni|georgia|times|merriweather|crimson|cormorant|libre|dm serif/i;

/** #RGB, #RRGGBB or rgb(…) as #RRGGBB; undefined otherwise. */
function hexColour(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  if (HEX.test(v)) return v.toUpperCase();
  const short = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  const rgb = v.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (rgb) return `#${rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  return undefined;
}

/** An allowed font: the one named, else the closest allowed family of the same kind (serif or sans). */
function allowedFont(value: unknown, role: "display" | "body"): (typeof FONTS)[number] | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const name = value.split(",")[0].replace(/["']/g, "").trim();
  const exact = pick(name, FONTS);
  if (exact) return exact;
  const contained = FONTS.find((f) => name.toLowerCase().includes(f.toLowerCase()));
  if (contained) return contained;
  const serif = SERIF_HINT.test(name);
  return role === "display" ? (serif ? "Fraunces" : "Space Grotesk") : serif ? "Lora" : "Inter";
}

function densityOf(value: unknown): DesignDirection["density"] | undefined {
  const exact = pick(value, DENSITIES);
  if (exact || typeof value !== "string") return exact;
  const v = value.toLowerCase();
  if (/air|spacious|open|generous|loose|relaxed/.test(v)) return "airy";
  if (/compact|dense|tight|packed/.test(v)) return "compact";
  if (/balanc|medium|moderate|regular/.test(v)) return "balanced";
  return undefined;
}

function imageryOf(value: unknown): DesignDirection["imagery"] | undefined {
  const exact = pick(value, IMAGERY);
  if (exact || typeof value !== "string") return exact;
  const v = value.toLowerCase();
  if (/cut-?out|isolated|packshot|product (shot|photo)s? on/.test(v)) return "product cutouts";
  if (/illustrat|drawn|graphic|pattern|vector/.test(v)) return "illustration";
  if (/minimal|sparse|typograph|no (photo|image)/.test(v)) return "minimal";
  if (/photo|bleed|lifestyle|image/.test(v)) return "full-bleed photo";
  return undefined;
}

/** What stops `value` from being a usable direction (shape only, never the model's words); empty when usable. */
export function directionProblems(value: unknown): string[] {
  if (!isObject(value)) return ["not an object"];
  const problems: string[] = [];
  const palette = isObject(value.palette) ? value.palette : undefined;
  if (!palette) problems.push("palette missing");
  else for (const key of ["background", "surface", "text", "primary", "accent"]) if (!hexColour(palette[key])) problems.push(`palette.${key} not a colour`);
  const typography = isObject(value.typography) ? value.typography : undefined;
  if (!typography) problems.push("typography missing");
  else {
    if (!allowedFont(typography.display, "display")) problems.push("typography.display missing");
    if (!allowedFont(typography.body, "body")) problems.push("typography.body missing");
  }
  if (!densityOf(value.density)) problems.push("density unknown");
  if (!imageryOf(value.imagery)) problems.push("imagery unknown");
  if (!str(value.name, 60)) problems.push("name missing");
  const sections = Array.isArray(value.sections) ? value.sections : [];
  const known = sections.filter((entry) => pick(isObject(entry) ? entry.kind : entry, SECTION_KINDS)).length;
  if (known < 2) problems.push(`only ${known} known section kinds`);
  return problems;
}

/** Normalises one direction from model output; undefined when it cannot be made valid. */
export function normaliseDirection(value: unknown, id: string, version = 1): DesignDirection | undefined {
  if (!isObject(value) || !isObject(value.palette) || !isObject(value.typography) || !Array.isArray(value.sections)) return undefined;
  const palette = value.palette;
  const colours = { background: hexColour(palette.background), surface: hexColour(palette.surface), text: hexColour(palette.text), primary: hexColour(palette.primary), accent: hexColour(palette.accent) };
  if (Object.values(colours).some((c) => !c)) return undefined;
  const sections = value.sections
    .map((entry) => {
      const kind = pick(isObject(entry) ? entry.kind : entry, SECTION_KINDS);
      const note = isObject(entry) ? str(entry.note, 200) : undefined;
      return kind ? { kind, ...(note ? { note } : {}) } : undefined;
    })
    .filter((s): s is { kind: SectionKind; note?: string } => Boolean(s))
    .slice(0, 14);
  const display = allowedFont(value.typography.display, "display");
  const body = allowedFont(value.typography.body, "body");
  const density = densityOf(value.density);
  const imagery = imageryOf(value.imagery);
  const name = str(value.name, 60);
  if (sections.length < 2 || !display || !body || !density || !imagery || !name) return undefined;
  // Words the cards show; a direction that left them out still has a usable spec.
  const rationale = str(value.rationale, 400) ?? `A ${density}, ${imagery} look for this store.`;
  const layout = str(value.layout, 300) ?? sections.map((s) => s.kind.replace(/-/g, " ")).join(", ");
  const navigation = str(value.navigation, 200) ?? "Top bar: Shop, About, Cart";
  const copy = normaliseCopy(value.copy);
  return { id, version, name, rationale, layout, navigation, palette: colours as DesignDirection["palette"], typography: { display, body }, density, imagery, sections, ...(copy ? { copy } : {}) };
}

/** A short, content-free account of why a reply gave no usable direction, for logs and the error detail. */
export function replyDiagnosis(text: string): string {
  if (!text.trim()) return "empty reply";
  const json = extractJson(text);
  if (json === undefined) {
    const opens = (text.match(/[{[]/g) ?? []).length;
    const closes = (text.match(/[}\]]/g) ?? []).length;
    return opens > closes ? `reply cut off (${text.length} chars)` : `no readable JSON (${text.length} chars)`;
  }
  const items = directionsFrom(text);
  if (!items.length) return `JSON without directions (keys: ${isObject(json) ? Object.keys(json).slice(0, 6).join(",") : "array"})`;
  return items.map((item, i) => `#${i + 1}: ${directionProblems(item).join("; ") || "ok"}`).join(" | ");
}

/** Pulls the JSON out of a model reply (tolerates code fences and prose around it). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = (fenced ?? text).trim();
  const start = candidate.search(/[[{]/);
  if (start < 0) return undefined;
  const open = candidate[start];
  const end = candidate.lastIndexOf(open === "[" ? "]" : "}");
  if (end <= start) return undefined;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

function directionsFrom(text: string): unknown[] {
  const json = extractJson(text);
  if (Array.isArray(json)) return json;
  if (isObject(json) && Array.isArray(json.directions)) return json.directions;
  if (isObject(json) && isObject(json.direction)) return [json.direction];
  if (isObject(json) && isObject(json.palette)) return [json];
  return [];
}

// ---- difference -----------------------------------------------------------------------------------------------

export type Difference = {
  layout: number;
  navigation: number;
  palette: number;
  typography: number;
  densityImagery: number;
  /** Weighted overall difference, 0 (same) to 1 (nothing in common). */
  overall: number;
  distinct: boolean;
  /** The groups that are too close, in merchant-facing words (used to steer the regeneration). */
  tooClose: string[];
};

function lcs(a: string[], b: string[]): number {
  const row = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j];
      row[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(row[j], row[j - 1]);
      prev = temp;
    }
  }
  return row[b.length];
}

const words = (text: string) => new Set(text.toLowerCase().match(/[a-z]+/g)?.filter((w) => w.length > 2) ?? []);
function jaccardDistance(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.size && !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return 1 - shared / (x.size + y.size - shared);
}

function lab(hex: string): [number, number, number] {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [channel(0), channel(1), channel(2)];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** CIE76 colour difference, scaled so ~50 ΔE (clearly different colours) reads as 1. */
export function colourDistance(a: string, b: string): number {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.min(1, Math.hypot(l1 - l2, a1 - a2, b1 - b2) / 50);
}

const DENSITY_RANK: Record<string, number> = { airy: 0, balanced: 1, compact: 2 };

/**
 * How different two directions are, per group the owner named: layout and section arrangement, navigation,
 * palette and typography, density and imagery. Distinct means the layout really differs, the look really differs
 * (palette or type), and at least one of navigation / density / imagery differs too.
 */
export function difference(a: DesignDirection, b: DesignDirection): Difference {
  const kindsA = a.sections.map((s) => s.kind);
  const kindsB = b.sections.map((s) => s.kind);
  const order = 1 - lcs(kindsA, kindsB) / Math.max(kindsA.length, kindsB.length);
  const heroChanged = kindsA[0] !== kindsB[0] ? 1 : 0;
  const layout = Math.min(1, 0.6 * order + 0.25 * heroChanged + 0.15 * jaccardDistance(a.layout, b.layout));
  const navigation = jaccardDistance(a.navigation, b.navigation);
  const palette =
    0.45 * colourDistance(a.palette.primary, b.palette.primary) +
    0.35 * colourDistance(a.palette.background, b.palette.background) +
    0.2 * colourDistance(a.palette.accent, b.palette.accent);
  const typography = (a.typography.display !== b.typography.display ? 0.65 : 0) + (a.typography.body !== b.typography.body ? 0.35 : 0);
  const densityImagery =
    0.5 * (Math.abs(DENSITY_RANK[a.density] - DENSITY_RANK[b.density]) / 2) + 0.5 * (a.imagery !== b.imagery ? 1 : 0);
  const overall = 0.3 * layout + 0.15 * navigation + 0.2 * palette + 0.2 * typography + 0.15 * densityImagery;

  const tooClose: string[] = [];
  if (layout < 0.3) tooClose.push("layout and section order");
  if (palette < 0.25 && typography < 0.6) tooClose.push("colours and typefaces");
  if (navigation < 0.3 && densityImagery < 0.25) tooClose.push("navigation, spacing and imagery");
  const distinct = !tooClose.length && overall >= 0.4;
  if (!distinct && !tooClose.length) tooClose.push("overall look");
  return { layout, navigation, palette, typography, densityImagery, overall, distinct, tooClose };
}

/** A rough fitness score: the lower one of a too-similar pair is the one to regenerate. */
export function quality(direction: DesignDirection, context: DirectionContext): number {
  const kinds = direction.sections.map((s) => s.kind);
  const sells = (context.products?.length ?? 0) > 0 || context.reuse?.includes("products");
  let score = 0;
  if (kinds[0]?.startsWith("hero-")) score += 2;
  if (kinds[kinds.length - 1] === "footer") score += 1;
  if (!sells || kinds.some((k) => k === "product-grid" || k === "product-carousel" || k === "menu-list")) score += 2;
  if (kinds.length >= 4 && kinds.length <= 9) score += 1;
  if (new Set(kinds).size === kinds.length) score += 1;
  if (direction.rationale.length >= 40) score += 0.5;
  return score;
}

// ---- prompts ----------------------------------------------------------------------------------------------------

const SCHEMA = `Each direction is JSON:
{"name": short memorable name, "rationale": 1-2 sentences for the merchant (plain words, why it sells),
 "layout": home page flow in words, "navigation": how people move around,
 "palette": {"background","surface","text","primary","accent"} as #RRGGBB (text must be readable on background),
 "typography": {"display","body"} from: ${FONTS.join(", ")},
 "density": one of ${DENSITIES.join(", ")}, "imagery": one of ${IMAGERY.join(", ")},
 "sections": ordered home page sections, each {"kind","note"?}, kind from: ${SECTION_KINDS.join(", ")}
   ("menu-list" and "booking-cta" only for food and drink or for bookings, never for a shop selling goods),
 "copy": the real words this direction's home page would use, in its own voice: {"storeName": the shop's name if the
   merchant gave one in the request (exactly as written; omit if none), "headline" (max 70 chars),
   "subhead" (max 140), "cta" (button, max 22); when the words mention Mobile Money networks in Ghana, use today's names
   MTN MoMo, Telecel Cash and AT Money (never Vodafone Cash or AirtelTigo), "products": 4-6 {"name","price"} that this store would really sell,
   priced in its local currency (e.g. "GH₵ 450"), "categories": 3-5 short names, "story": one sentence about the maker,
   "photoQuery": 2-5 plain words for a stock photo matching this direction's mood (e.g. "kente weaving loom close up")}}`;

function contextText(context: DirectionContext): string {
  const lines = [`Request: ${context.request.slice(0, 1500)}`];
  if (context.storeName) lines.push(`Store: ${context.storeName.slice(0, 80)}`);
  if (context.category) lines.push(`Category: ${context.category.slice(0, 80)}`);
  if (context.products?.length) lines.push(`Products: ${context.products.slice(0, 12).map((p) => p.slice(0, 60)).join("; ")}`);
  if (context.facts?.length) lines.push(`Agreed: ${context.facts.slice(0, 10).map((f) => f.slice(0, 160)).join("; ")}`);
  return lines.join("\n");
}

const SYSTEM = `You are Seltra's design lead. You propose visual directions for a merchant's store as structured specs.
Return JSON only, no prose. Never return HTML or code. ${SCHEMA}`;

const compact = (d: DesignDirection) =>
  JSON.stringify({ name: d.name, layout: d.layout, navigation: d.navigation, palette: d.palette, typography: d.typography, density: d.density, imagery: d.imagery, sections: d.sections.map((s) => s.kind) });

// ---- operations ----------------------------------------------------------------------------------------------

type IdFactory = () => string;
const defaultId: IdFactory = () => `d${Math.random().toString(36).slice(2, 10)}`;

async function generateOne(complete: Complete, prompt: string, id: string, version: number): Promise<DesignDirection | undefined> {
  const reply = await complete([{ role: "system", content: SYSTEM }, { role: "user", content: prompt }], { maxTokens: 3000 });
  return normaliseDirection(directionsFrom(reply)[0], id, version);
}

/** A replacement for `weak` that must differ from `keep` in the groups that were too close. */
async function regenerate(complete: Complete, context: DirectionContext, keep: DesignDirection, tooClose: string[], id: string, version: number) {
  const prompt = `${contextText(context)}

Existing direction (keep it, do not copy it): ${compact(keep)}
Propose ONE new direction for the same store that is clearly different, especially in: ${tooClose.join(", ")}.
Use a different hero section kind and a different section order. Return {"direction": {...}}.`;
  return generateOne(complete, prompt, id, version);
}

/**
 * Two directions for a new idea (or "Rethink the design"). One model call; if the pair is too similar, only the
 * weaker one is regenerated, at most MAX_REGENERATIONS times. Throws DIRECTIONS_TOO_SIMILAR if it never separates.
 */
export async function proposeDirections(input: { complete: Complete; context: DirectionContext; newId?: IdFactory }): Promise<{ directions: [DesignDirection, DesignDirection]; difference: Difference; calls: number }> {
  // Each reply's shape is kept so an unusable answer says why (never the model's words).
  const diagnoses: string[] = [];
  const complete: Complete = async (messages, options) => {
    const reply = await input.complete(messages, options);
    diagnoses.push(replyDiagnosis(reply));
    return reply;
  };
  const newId = input.newId ?? defaultId;
  let calls = 1;
  const reply = await complete(
    [
      { role: "system", content: SYSTEM },
      { role: "user", content: `${contextText(input.context)}\n\nPropose TWO directions that differ in layout and section order, navigation, palette and typefaces, density and imagery. Both must suit this store. Return {"directions": [{...}, {...}]}.` },
    ],
    { maxTokens: 6000 },
  );
  const parsed = directionsFrom(reply);
  let a = normaliseDirection(parsed[0], newId());
  let b = normaliseDirection(parsed[1], newId());
  // An unreadable reply gets one fresh attempt per missing direction, within the same bound.
  for (let attempt = 0; (!a || !b) && attempt < MAX_REGENERATIONS; attempt++) {
    calls++;
    if (!a && !b) {
      a = await generateOne(complete, `${contextText(input.context)}\n\nPropose ONE direction. Return {"direction": {...}}.`, newId(), 1);
    } else {
      const keep = (a ?? b)!;
      const made = await regenerate(complete, input.context, keep, ["layout and section order", "colours and typefaces"], newId(), 1);
      if (a) b = made;
      else a = made;
    }
  }
  if (!a || !b) throw new DirectionsError("DIRECTIONS_UNREADABLE", "Seltra could not draft two design directions. Please try again.", diagnoses);

  let diff = difference(a, b);
  for (let attempt = 0; !diff.distinct && attempt < MAX_REGENERATIONS; attempt++) {
    calls++;
    const weakIsA = quality(a, input.context) < quality(b, input.context);
    const keep = weakIsA ? b : a;
    const weak = weakIsA ? a : b;
    const made = await regenerate(complete, input.context, keep, diff.tooClose, weak.id, 1);
    if (!made) continue;
    if (weakIsA) a = made;
    else b = made;
    diff = difference(a, b);
  }
  if (!diff.distinct) throw new DirectionsError("DIRECTIONS_TOO_SIMILAR", "The two directions came out too alike. Please try again.");
  return { directions: [a, b], difference: diff, calls };
}

/** "Refine…": a new version of ONE direction, following the merchant's words, still distinct from the other. */
export async function refineDirection(input: { complete: Complete; context: DirectionContext; target: DesignDirection; other?: DesignDirection; instruction: string }): Promise<{ direction: DesignDirection; calls: number }> {
  const instruction = input.instruction.trim().slice(0, 500);
  let calls = 0;
  let feedback = "";
  for (let attempt = 0; attempt <= MAX_REGENERATIONS; attempt++) {
    calls++;
    const prompt = `${contextText(input.context)}

Current direction: ${compact(input.target)}
The merchant asks: "${instruction}"
Return the SAME direction with only what they asked changed (keep its name unless they ask). Return {"direction": {...}}.${feedback}`;
    const made = await generateOne(input.complete, prompt, input.target.id, input.target.version + 1);
    if (!made) continue;
    if (!input.other) return { direction: made, calls };
    const diff = difference(made, input.other);
    if (diff.distinct) return { direction: made, calls };
    feedback = `\nIt must stay clearly different from this other direction in ${diff.tooClose.join(", ")}: ${compact(input.other)}`;
  }
  throw new DirectionsError("DIRECTIONS_TOO_SIMILAR", "That change would make both directions look alike. Try describing it differently.");
}

/** "Show me another": replaces the direction NOT chosen, keeping the other one as it is. */
export async function anotherDirection(input: { complete: Complete; context: DirectionContext; keep: DesignDirection; replace: DesignDirection; newId?: IdFactory }): Promise<{ direction: DesignDirection; calls: number }> {
  const newId = input.newId ?? defaultId;
  let calls = 0;
  for (let attempt = 0; attempt <= MAX_REGENERATIONS; attempt++) {
    calls++;
    const made = await regenerate(input.complete, input.context, input.keep, ["layout and section order", "colours and typefaces", `anything like "${input.replace.name}"`], newId(), 1);
    if (!made) continue;
    if (difference(made, input.keep).distinct && difference(made, input.replace).overall >= 0.25) return { direction: made, calls };
  }
  throw new DirectionsError("DIRECTIONS_TOO_SIMILAR", "Seltra could not find a different enough direction. Please try again.");
}

// ---- brief updates ---------------------------------------------------------------------------------------------

const MAX_KEPT = 12;

/** The current (not superseded) directions, newest version of each id. */
export function currentDirections(all: DesignDirection[]): DesignDirection[] {
  return all.filter((d) => !d.superseded);
}

/** The patch that records new directions in the brief: older ones are kept but marked superseded (history). */
export function directionsPatch(
  all: DesignDirection[],
  change: { kind: "propose"; directions: DesignDirection[] } | { kind: "replace"; replacedId: string; direction: DesignDirection },
  selectedDirectionId?: string,
): { directions: DesignDirection[]; selectedDirectionId?: string | null } {
  let next: DesignDirection[];
  let selection: string | null | undefined;
  if (change.kind === "propose") {
    next = [...all.map((d) => ({ ...d, superseded: true })), ...change.directions];
    selection = selectedDirectionId ? null : undefined;
  } else {
    if (!all.some((d) => d.id === change.replacedId && !d.superseded)) throw new DirectionsError("DIRECTION_NOT_FOUND", "That direction is no longer on the plan. Reload and try again.");
    next = [...all.map((d) => (d.id === change.replacedId ? { ...d, superseded: true } : d)), change.direction];
    // Refining keeps the id (and so the selection); replacing with another drops a selection of the old one.
    if (selectedDirectionId === change.replacedId && change.direction.id !== change.replacedId) selection = null;
  }
  // Keep the newest history within the Backend's limit; current directions are never dropped.
  while (next.length > MAX_KEPT) {
    const oldest = next.findIndex((d) => d.superseded);
    if (oldest < 0) break;
    next.splice(oldest, 1);
  }
  return { directions: next, ...(selection !== undefined ? { selectedDirectionId: selection } : {}) };
}
