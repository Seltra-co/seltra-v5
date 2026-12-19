## Seltra Project Services (database, accounts, files for this app)

Seltra runs the backend for every app it generates. **Never** use Supabase, Neon, Firebase, Clerk, Auth0, NextAuth, Stripe, Paystack or any other external database/auth/payment provider, and never call `add_integration`. Never hand-roll password handling, sessions or SQL in the browser.

Only implement what the approved blueprint's `capabilities` declare:

| Declared | What to build |
| --- | --- |
| `applicationType: "static"` (no data, no auth) | A plain front-end. **No** SDK, env vars, login UI or fake persistence. |
| `data.required` with collections | Use `collection(name)` below. Every collection must be declared in the blueprint with an `access` mode. |
| `authentication.required` | Use `auth` below plus protected routes. Offer only the `methods` declared (`email_password`, `magic_link`, `oauth`). |
| `storage.fileStorageRequired` | Use `files` below, only with the declared `storage.categories`. |
| `commerce.required` | Products, cart and checkout come from the Seltra storefront API (see the commerce section). No database or login unless customer accounts were declared. |

### Access modes (decided by the blueprint, enforced by Seltra's servers)
- `public_create`: visitors may submit (contact form, waitlist). They can never read the data back; the merchant reviews it in their dashboard. Do **not** build a UI that lists these records.
- `public_read`: anyone may read; only the merchant writes.
- `owner`: signed-in users create/read/update/delete **only their own** records.
- `admin`: only users with the `admin` role.
- File categories: private by default (owner only). A category whose name starts with `public_` (e.g. `public_avatars`) can be shown to anyone.

### Client: create `src/lib/seltra.ts` exactly like this
`VITE_SELTRA_SERVICES_URL` (and, once published, `VITE_SELTRA_APP_KEY`) are injected by Seltra. They are public identifiers, not secrets. In the editor preview the app key is fetched automatically from the services `bootstrap` endpoint; if the service is unreachable or still being set up in the preview, the client below switches to a clearly labelled browser-only test store so the merchant can still use and test every screen (see rule 8). A published app never uses the test store.

```ts
const BASE = import.meta.env.VITE_SELTRA_SERVICES_URL as string | undefined;
let KEY = import.meta.env.VITE_SELTRA_APP_KEY as string | undefined;
const STORAGE_KEY = "seltra.session";

export class SeltraError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

type Session = { token: string; expiresAt: string };
export type AppUser = { id: string; email: string; name: string | null; role: string; emailVerified: boolean; createdAt: string };
export type RecordView<T = Record<string, unknown>> = { id: string; data: T; version: number; createdAt: string; updatedAt: string };
export type FileView = { id: string; category: string; name: string; contentType: string; size: number; createdAt: string; public: boolean };
type Boot = { providers: string[]; methods: string[]; storageCategories: string[] };
let boot: Boot | null = null;
let bootPromise: Promise<void> | null = null;

function readSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const s = raw ? (JSON.parse(raw) as Session) : null;
    return s && new Date(s.expiresAt).getTime() > Date.now() ? s : null;
  } catch {
    return null;
  }
}
const saveSession = (s: Session | null) => {
  try {
    if (s) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: the session lasts for this page view only */
  }
};

/** Preview: the key is not a build variable, so ask Seltra for it once (cached). Published apps already have it. */
async function ensureKey(): Promise<void> {
  if (KEY) return;
  if (!BASE) throw new SeltraError("NOT_CONFIGURED", "This feature is not available here.", 0);
  bootPromise ??= (async () => {
    const res = await fetch(`${BASE}/bootstrap`).catch(() => null);
    if (!res || !res.ok) {
      bootPromise = null; // allow a retry while Seltra finishes setting the project up
      throw new SeltraError("SETTING_UP", "Your app's services are still being set up. Try again in a moment.", res?.status ?? 0);
    }
    const body = await res.json();
    KEY = body.key;
    boot = { providers: body.providers ?? [], methods: body.methods ?? [], storageCategories: body.storageCategories ?? [] };
  })();
  await bootPromise;
}

/** Only the editor preview (no build-time key) may fall back to the browser-only test store; a published app never does. */
const previewFallbackAllowed = (e: unknown) =>
  !import.meta.env.VITE_SELTRA_APP_KEY && e instanceof SeltraError && (e.code === "SETTING_UP" || e.code === "NOT_CONFIGURED");

/** "ready" | "setting_up" | "unavailable": use it to render the right empty state. In the editor preview it is "ready" even when the live services are not reachable, because the test store below takes over. */
export async function servicesStatus(): Promise<"ready" | "setting_up" | "unavailable"> {
  try {
    await ensureKey();
    return "ready";
  } catch (e) {
    if (previewFallbackAllowed(e)) return "ready";
    return e instanceof SeltraError && e.code === "SETTING_UP" ? "setting_up" : "unavailable";
  }
}

/** True while the editor preview runs on its browser-only test store (never in a published app). Show the one-line notice when it is true. */
let usingPreviewStore = false;
export const isPreviewStore = () => usingPreviewStore;

const PV = "seltra.preview.";
const pvRead = <V,>(k: string, d: V): V => { try { return JSON.parse(localStorage.getItem(PV + k) ?? "") as V; } catch { return d; } };
const pvWrite = (k: string, v: unknown) => { try { localStorage.setItem(PV + k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const pvHash = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (x) => x.toString(16).padStart(2, "0")).join("");

/** Browser-only test store with the same shape as the live service, so every screen can be used and tested before publishing. Nothing leaves this browser. The first account created is the admin. */
async function previewCall<T>(path: string, init: RequestInit = {}): Promise<T> {
  usingPreviewStore = true;
  const method = (init.method ?? "GET").toUpperCase();
  const body = (typeof init.body === "string" && init.body ? JSON.parse(init.body) : {}) as Record<string, unknown>;
  const now = () => new Date().toISOString();
  type Stored = AppUser & { hash: string };
  const users = pvRead<Stored[]>("users", []);
  const publicUser = ({ hash: _hash, ...u }: Stored): AppUser => u;
  const sessionFor = (u: Stored): Session => ({ token: u.id, expiresAt: new Date(Date.now() + 864e5).toISOString() });
  if (path === "/auth/register") {
    const email = String(body.email ?? "").trim();
    if (users.some((u) => u.email.toLowerCase() === email.toLowerCase())) throw new SeltraError("EMAIL_IN_USE", "That email already has an account.", 409);
    const u: Stored = { id: crypto.randomUUID(), email, name: (body.name as string) ?? null, role: users.length === 0 ? "admin" : "user", emailVerified: true, createdAt: now(), hash: await pvHash(email.toLowerCase() + String(body.password ?? "")) };
    pvWrite("users", [...users, u]);
    return { user: publicUser(u), session: sessionFor(u) } as T;
  }
  if (path === "/auth/login") {
    const email = String(body.email ?? "").trim().toLowerCase();
    const hash = await pvHash(email + String(body.password ?? ""));
    const u = users.find((x) => x.email.toLowerCase() === email && x.hash === hash);
    if (!u) throw new SeltraError("INVALID_CREDENTIALS", "That email and password do not match.", 401);
    return { user: publicUser(u), session: sessionFor(u) } as T;
  }
  if (path === "/auth/me") {
    const s = readSession();
    const u = s ? users.find((x) => x.id === s.token) : undefined;
    if (!u) throw new SeltraError("SESSION_EXPIRED", "Please sign in again.", 401);
    return { user: publicUser(u) } as T;
  }
  if (path.startsWith("/auth/")) return { ok: true } as T;
  const m = path.match(/^\/collections\/([^/?]+)\/records(?:\/([^/?]+))?/);
  if (m) {
    const key = "rec." + decodeURIComponent(m[1]);
    const rows = pvRead<RecordView[]>(key, []);
    const id = m[2];
    if (!id && method === "GET") {
      const where = Object.fromEntries(new URL(path, "http://preview.local").searchParams);
      delete where.limit; delete where.cursor;
      return { data: rows.filter((r) => Object.entries(where).every(([k, v]) => String((r.data as Record<string, unknown>)[k]) === v)), nextCursor: null } as T;
    }
    if (!id && method === "POST") {
      const r: RecordView = { id: crypto.randomUUID(), data: body, version: 1, createdAt: now(), updatedAt: now() };
      pvWrite(key, [r, ...rows]);
      return r as T;
    }
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) throw new SeltraError("NOT_FOUND", "That record no longer exists.", 404);
    if (method === "GET") return rows[i] as T;
    if (method === "PATCH") { rows[i] = { ...rows[i], data: body, version: rows[i].version + 1, updatedAt: now() }; pvWrite(key, rows); return rows[i] as T; }
    if (method === "DELETE") { pvWrite(key, rows.filter((r) => r.id !== id)); return { deleted: true } as T; }
  }
  throw new SeltraError("NOT_AVAILABLE_IN_PREVIEW", "File uploads work once the app is published.", 0);
}

async function call<T>(path: string, init: (RequestInit & { auth?: boolean; raw?: boolean }) = {}): Promise<T> {
  try {
    await ensureKey();
  } catch (e) {
    if (previewFallbackAllowed(e)) return previewCall<T>(path, init);
    throw e;
  }
  const headers: Record<string, string> = { "X-Seltra-App-Key": KEY!, ...(init.body && !init.raw ? { "Content-Type": "application/json" } : {}) };
  const session = readSession();
  if (init.auth !== false && session) headers.Authorization = `Bearer ${session.token}`;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  } catch {
    throw new SeltraError("NETWORK", "Could not reach the service. Check your connection and try again.", 0);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && body.code === "SESSION_EXPIRED") saveSession(null);
    throw new SeltraError(body.code ?? "ERROR", body.message ?? "Something went wrong.", res.status);
  }
  return body as T;
}
const post = <T>(path: string, body?: unknown, auth = false) => call<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body), auth });

export const auth = {
  async register(input: { email: string; password: string; name?: string }) {
    const r = await post<{ user: AppUser; session: Session }>("/auth/register", input);
    saveSession(r.session);
    return r.user;
  },
  async login(input: { email: string; password: string }) {
    const r = await post<{ user: AppUser; session: Session }>("/auth/login", input);
    saveSession(r.session);
    return r.user;
  },
  async logout() {
    try { await call("/auth/logout", { method: "POST" }); } finally { saveSession(null); }
  },
  async me(): Promise<AppUser | null> {
    if (!readSession()) return null;
    try { return (await call<{ user: AppUser }>("/auth/me")).user; } catch (e) {
      if (e instanceof SeltraError && e.status === 401) { saveSession(null); return null; }
      throw e;
    }
  },
  isSignedIn: () => readSession() !== null,
  /** Emails a confirmation link to the signed-in user. */
  sendVerificationEmail: () => post<{ ok: true }>("/auth/verify/request", undefined, true),
  /** Always resolves ok (never reveals whether the address has an account). */
  forgotPassword: (email: string) => post<{ ok: true }>("/auth/password/forgot", { email }),
  /** `token` comes from the emailed link (see handleAuthRedirect). */
  resetPassword: (token: string, password: string) => post<{ ok: true }>("/auth/password/reset", { token, password }),
  /** Only when `magic_link` is declared. Creates the account on first use. */
  sendMagicLink: (email: string) => post<{ ok: true }>("/auth/magic/request", { email }),
  /** Only when `oauth` is declared. Redirects the browser to Google; call handleAuthRedirect() on return. */
  async signInWithGoogle() {
    const { url } = await post<{ url: string }>("/auth/oauth/google/start");
    window.location.assign(url);
  },
};

export type AuthRedirectResult =
  | { action: "none" }
  | { action: "verified"; user: AppUser }
  | { action: "reset"; token: string } // show a "choose a new password" form, then auth.resetPassword(token, ...)
  | { action: "signed_in"; user: AppUser }
  | { action: "error"; code: string; message: string };

/**
 * Call once on app load. Handles the links Seltra emails (verify / reset / magic) and the Google return trip,
 * then removes the one-time parameters from the address bar so a refresh cannot replay them.
 */
export async function handleAuthRedirect(): Promise<AuthRedirectResult> {
  const url = new URL(window.location.href);
  const action = url.searchParams.get("seltra_action");
  if (!action) return { action: "none" };
  const token = url.searchParams.get("seltra_token") ?? "";
  const code = url.searchParams.get("seltra_code") ?? "";
  const err = url.searchParams.get("seltra_error");
  for (const k of ["seltra_action", "seltra_token", "seltra_code", "seltra_error"]) url.searchParams.delete(k);
  window.history.replaceState({}, "", url.pathname + (url.search || "") + url.hash);
  try {
    if (err) throw new SeltraError(err, "Sign-in did not complete. Please try again.", 0);
    if (action === "reset") return { action: "reset", token };
    if (action === "verify") return { action: "verified", user: (await post<{ user: AppUser }>("/auth/verify/confirm", { token })).user };
    if (action === "magic" || action === "oauth") {
      const r = action === "magic" ? await post<{ user: AppUser; session: Session }>("/auth/magic/confirm", { token }) : await post<{ user: AppUser; session: Session }>("/auth/oauth/exchange", { code });
      saveSession(r.session);
      return { action: "signed_in", user: r.user };
    }
    return { action: "none" };
  } catch (e) {
    const se = e instanceof SeltraError ? e : new SeltraError("ERROR", "Something went wrong.", 0);
    return { action: "error", code: se.code, message: se.message };
  }
}

export function collection<T = Record<string, unknown>>(name: string) {
  const base = `/collections/${encodeURIComponent(name)}/records`;
  return {
    list: (opts: { limit?: number; cursor?: string; where?: Record<string, string> } = {}) => {
      const q = new URLSearchParams();
      if (opts.limit) q.set("limit", String(opts.limit));
      if (opts.cursor) q.set("cursor", opts.cursor);
      for (const [k, v] of Object.entries(opts.where ?? {})) q.set(k, v);
      return call<{ data: RecordView<T>[]; nextCursor: string | null }>(`${base}${q.size ? `?${q}` : ""}`);
    },
    create: (data: T) => call<RecordView<T>>(base, { method: "POST", body: JSON.stringify(data) }),
    get: (id: string) => call<RecordView<T>>(`${base}/${id}`),
    /** Pass the version you loaded; a 409 VERSION_CONFLICT means someone else changed it: reload, then retry. */
    update: (id: string, data: T, version?: number) =>
      call<RecordView<T>>(`${base}/${id}`, { method: "PATCH", body: JSON.stringify(data), headers: version ? { "If-Match": String(version) } : {} }),
    remove: (id: string) => call<{ deleted: true }>(`${base}/${id}`, { method: "DELETE" }),
  };
}

/** File uploads (stored in Seltra's object storage). PNG, JPEG, GIF, WebP, PDF, TXT, CSV up to 10MB. */
export const files = {
  /** Requires a signed-in user and a category declared in the blueprint. */
  upload: (category: string, file: File) =>
    call<FileView>(`/files?category=${encodeURIComponent(category)}&name=${encodeURIComponent(file.name)}`, { method: "POST", body: file, raw: true, headers: { "Content-Type": file.type || "application/octet-stream" } }),
  list: (category?: string) => call<{ data: FileView[] }>(`/files${category ? `?category=${encodeURIComponent(category)}` : ""}`),
  /** Short-lived signed URL (5 minutes): use it straight in <img src> or <a href>, and re-request when it expires. */
  url: (id: string) => call<{ url: string; expiresInSeconds: number; file: FileView }>(`/files/${id}/url`),
  remove: (id: string) => call<{ deleted: true }>(`/files/${id}`, { method: "DELETE" }),
};
```

### Rules
1. Auth state lives in one React context/provider that calls `handleAuthRedirect()` then `auth.me()` on load. Protected routes redirect to sign-in when there is no user; **never** rely on hiding UI as security: the servers enforce access.
2. Build only the auth screens the declared methods need. With `email_password`: sign-up, sign-in, "Forgot password?" (always show the same neutral confirmation: "If an account exists, we emailed a link"), a reset form for the `reset` redirect, and a "Verify your email" banner with a resend button for `!user.emailVerified`. With `magic_link`: an email field and "Email me a sign-in link". With `oauth`: a "Continue with Google" button.
3. Forms: label every input, show server error messages (`SeltraError.message` is safe to display), disable submit while pending, show success states, validate email format and 8+ character passwords.
4. Handle `SETTING_UP`, `NOT_CONFIGURED`, `NETWORK`, `RATE_LIMITED`, `INVALID_CREDENTIALS`, `EMAIL_IN_USE`, `INVALID_TOKEN`, `FILE_TOO_LARGE`, `UNSUPPORTED_TYPE`, `QUOTA_EXCEEDED` and `VERSION_CONFLICT` with helpful copy.
5. Uploads: show a progress/pending state, a preview, and the allowed types and size. Never build your own storage or put a storage key in the app.
6. Never store passwords, never put anything secret in `VITE_*` variables, never log tokens.
7. Do not invent data to make an empty state look full. Seed content must be clearly labelled sample content.
8. **The merchant must be able to use and test the whole app in the editor preview, before publishing.** Never block a screen, a form or a sign-in behind "connected after you publish". When the live services are not reachable in the preview, the client above switches to its browser-only test store, so sign-up, sign-in, creating, editing and deleting records all work. While `isPreviewStore()` is true, show one small, calm line in the app shell: "Preview mode: data is saved in this browser only and moves to your live database when you publish." Never present preview data as live data, and never leave that notice out. File uploads are the one thing that needs the published app: show a clear message for those only.

### Commerce (when `commerce.required`)
Seltra serves the merchant's real catalog. Fetch it at runtime so merchant edits appear without a rebuild, and keep your seed array only as a loading/offline fallback:

```ts
const API = import.meta.env.VITE_SELTRA_API_URL as string | undefined;
const STORE = import.meta.env.VITE_SELTRA_STORE_SLUG as string | undefined;
// GET `${API}/storefront/${STORE}/products` -> [{ id, name, slug, description, price, compareAtPrice, currency,
//   category, images: [{ url, alt, isPrimary }], variants: [{ name, value, price, inStock }], inStock,
//   seoTitle, seoDescription }]
//   images[0] is the main photo (the merchant can reorder). Show every image on the product page, not just the first.
//   variants are option values grouped by `name` (e.g. Size: S, M, L): render one picker per name. On a product page set document.title to seoTitle and the meta description to
//   seoDescription (both are always filled in; fall back to name/description only if one is missing).
// POST `${API}/storefront/${STORE}/checkout` with { customerEmail, customerName?, customerPhone?, items: [{ productId, quantity }], callbackUrl }
//   -> { url, reference, orderId, totalAmount, currency, items }
//   Send the customer to `url` with window.location.assign(url): it is Seltra Payments' secure page (mobile money).
//   An error answer has { message }: show it, it is safe to display.
// After paying, the customer comes back to `callbackUrl?reference=...`. On that page:
// POST `${API}/storefront/${STORE}/orders/confirm` with { reference }
//   -> { success: true, orderId }                         paid: show the confirmation and clear the cart
//   -> { success: false, status: "pending", message }     still confirming: show message, retry every 5 s for up to 2 minutes
//   -> { success: false, status: "failed", message }      not paid: show message and let them try again (cart kept)
```
Delivery pricing is the merchant's decision (set in the planner's questions, in later chat, or in their dashboard) and Seltra applies it at checkout, so **never hardcode a delivery fee, a free-delivery threshold or a delivery zone in the app, and never invent one**:
```ts
// GET `${API}/storefront/${STORE}/store` -> { ..., fulfillment: { mode, deliveryEstimate, deliveryDays, pickupAddress,
//   rules: { mode: "free" | "flat" | "zones" | "pickup", fee?, freeOver?, zones?: [{ label, fee }], otherFee? } | null, summary } }
// GET `${API}/storefront/${STORE}/delivery-quote?subtotal=<products total>&town=<town>&address=<address>` -> { fee, label, freeApplied, zone? }
//   Call it whenever the basket or the customer's town changes, and show "Delivery: GH₵ <fee>" (or "Free") plus the total = products + fee.
// In the checkout POST also send delivery: { town, address } (ask for the town or area, and the address, when the store delivers).
//   The server adds the delivery fee itself; the checkout answer has { subtotal, deliveryFee, totalAmount }: show exactly those.
```
When `fulfillment.rules` is null or its mode is `free`, show no delivery charge, and say nothing about a fee you were not given. When the mode is `pickup`, hide the address fields and show the pickup address and instructions instead. Use `summary` as the delivery line on product and checkout pages (for example "Delivery: Accra GH₵ 35, elsewhere GH₵ 50"): it is already in the merchant's words.

Prices are authoritative on the server; never trust a client-side total, and never show an order as paid until `orders/confirm` says so. Payment is handled entirely by Seltra: never add a payment SDK, a card form or a provider key to the app. Use one return page (for example `/checkout/complete`) as the `callbackUrl`, and keep the cart until payment is confirmed. Show out-of-stock products as unavailable. The blueprint `catalog.products` you planned are saved as the merchant's editable Products.

Trust line: directly under the pay button, and under any sign-in or one-time-code form the app has, show a small muted line with a padlock icon and the words "Secured by Seltra" (a lucide `Lock` icon, 12px, then the text). It belongs on the checkout step and the sign-in step only, not on every page. Never claim more than that (no certifications, no "bank-grade", no card-network logos).

Orders and customers are not records you write yourself. Checkout creates the order and the customer on the Seltra side: never save `customerName`, `customerEmail`, `customerPhone` or order totals into a data collection of your own, and never create an "orders" collection for what `/checkout` already records.
