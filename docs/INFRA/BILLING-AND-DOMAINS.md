# Billing, domain search/buy, transfer-in, renewals and custom-domain routing

**Owner:** Willy · **Status:** implemented, sandbox-validated (Bachs sandbox, real Cloudflare quotes) · **Updated:** 2026-11-30
**Code:** `seltra-web/backend/src/billing/` · **UI:** `seltra-web/frontend/components/dashboard/BillingFlows.tsx` · **Router:** `seltra-web/edge/subdomain-router/worker.js`
**Brief it implements:** `seltra-billing-domain-search-buy-claude-brief.md`

Read this before changing anything that touches money, entitlements, or hostnames.

---

## 1. What exists

| Capability | Where the merchant sees it | Backend entry |
|---|---|---|
| Pro upgrade checkout ($15/mo or $144/yr, recurring) | Upgrade modal → review → hosted Bachs checkout | `BillingService.startProCheckout` |
| Entitlements (free / pro / founder exemption) | Settings → Billing | `EntitlementService.resolve` |
| Domain search with 1% Seltra fee | Settings → Domain | `DomainService.search` |
| Domain purchase | Settings → Domain → Select → pay | `DomainService.createOrder` |
| Transfer-in (Pro only) | Settings → Domain → Transfer in | `createTransferOrder` |
| Renewal, merchant-paid or saved-card auto-renew | Domain row → Renew / "Auto-renew with saved card" | `createRenewalOrder`, `chargeCardRenewals` |
| Connect a domain to a store (DNS, TLS, routing) | Domain row → Connect to store | `domain-connector.ts` |

Not built: monthly credit grants and Pro top-ups (deferred by decision), ops-dashboard actions (waiting for approval), Lovable/Amboras browser research.

---

## 2. Providers

**Payments: Bachs** (`bachs.adapter.ts`), behind the provider-agnostic `PaymentAdapter` interface (`payment-adapter.ts`). Business services never import Bachs directly; `PaymentAdapterRegistry.active()` picks the provider for new transactions (`SELTRA_BILLING_PROVIDER`, default `bachs`). Existing agreements stay with their original provider.

- Sandbox: `https://sandbox-api.bachs.io`, keys `sk_sandbox_…`. Live: `https://api.bachs.io`, `sk_live_…`. The base URL is chosen from the key prefix.
- Hosted checkout is the only place a card number is typed. Seltra never sees or stores card data.
- Bachs subscriptions are created only by completing a checkout that contains a recurring product, and they are **USD card only**. Mobile money, bank transfer and stablecoins work for one-off payments (domains), not for the Pro subscription.
- Bachs has no documented endpoint to list or delete a customer's saved cards. Removing a card in Seltra stops us charging it; it does not erase it at Bachs.

**Registrar: Cloudflare Registrar** (`domain-registrar.ts`, `cloudflare.ts`). Chosen because Cloudflare already hosts our zones and Workers custom domains, so buy → DNS → TLS → routing is one account.

- Prices are at cost from Cloudflare; Seltra adds `DOMAIN_COMMISSION_BPS` (default 100 = 1%, half-up rounding).
- Registration is non-refundable and charges Seltra's Cloudflare payment method.
- There is **no renew endpoint**: Cloudflare renews only through `auto_renew`. See §7.
- Premium domains are not supported.
- A `SandboxRegistrar` exists for tests. With `BACHS_SECRET_KEY=sk_sandbox_…` and `DOMAIN_LIVE_REGISTRATION` not `true`, the Cloudflare registrar still quotes for real but **registrations and transfers are simulated** (nothing is bought).

Cloudflare API token needs (account-owned token): Registrar Domains Admin, Zone Write, DNS Write, Workers Scripts Write, Workers Routes Write, SSL and Certificates Write. Verified 2026-11-30 against the current token: a write to a non-existent registration returned `Domain not found` (404), not a permission error. A real registration has never been run.

---

## 3. Money rules

- All money is an **integer in minor units** (`money.ts`: `decimalToMinor`, `minorToDecimal`, `commissionMinor`, `priceDomain`). Floats are never used. `decimalToMinor('1.005','USD')` throws.
- Domain total = Cloudflare base + commission. Example: $12.00 → $0.12 fee → $12.12.
- Transfer-in policy (standard, to be reviewed): Pro only, **no Seltra fee**, Cloudflare's transfer charge passed through at cost and shown before payment.
- Pro plan prices live in `plans.ts` (env-overridable); period ends computed in UTC.

---

## 4. Data model (Prisma, Neon)

Migrations: `20261130000000_billing_and_domains`, `20261130010000_domain_lifecycle`, `20261130020000_saved_card_renewals`.

| Model | Purpose |
|---|---|
| `BillingPolicy` | Per-account exemption/grant. Founder exemption is bound to the **account id**, not the email, and seeded with audit rows. |
| `Subscription` | One per user: plan, period, status, provider ids, `currentPeriodEnd`, `recurring`. |
| `PaymentAttempt` | One row per payment. `idempotencyKey` is unique (race-safe checkout dedupe and double-charge protection). `purpose`: `subscription` \| `domain_order` \| `card_setup`. |
| `ProviderEvent` | Webhook dedupe, unique on (provider, eventId). |
| `BillingAuditLog` | Every entitlement/payment/domain decision with before/after. |
| `DomainOrder` | Order state machine (§6). `kind`: register \| transfer \| renew. `authCodeEnc` holds the encrypted transfer code until submit. |
| `Domain` | Owned domain: expiry, zone, host bindings, connection state, `renewalPaidUntil`, `cardRenew`, `cardRenewFailures`. `hostname` is unique, so one hostname maps to one tenant. |
| `SavedPaymentMethod` | Provider's opaque card id (encrypted), keyed fingerprint, brand/last4/expiry for display, `revokedAt`. |

`User.plan` (`free`/`premium`) is a derived cache kept in sync by `EntitlementService.syncPlan`. The source of truth is the resolver: **exempt → grant → subscription → free**.

---

## 5. Payments and webhooks

**Route:** `POST /api/v5/webhooks/payments/:provider` (`billing-webhook.controller.ts`). The raw body is captured in `main.ts` (`bodyParser.json` `verify`) for this path only, because the signature covers the raw bytes.

**Verification (Bachs):** HMAC-SHA256 over `{timestamp}.{rawBody}`, header `X-Bachs-Signature-V2: t=…,v1=…` (legacy header pair also accepted), 300 s tolerance, constant-time compare, any matching `v1` accepted during secret rotation.

**Rules that must stay true:**
1. **A browser return grants nothing.** Only a verified webhook (or, for `GET /billing/payments/:id`, a server-side check of the provider) fulfils.
2. `checkout.completed` counts as money only when `payment_status === 'paid'`.
3. Amount and currency must match the attempt, else the attempt is `mismatch` and nothing is fulfilled.
4. Fulfilment is a compare-and-set on the attempt (and on the order) so a replay or concurrent delivery fulfils once.
5. Replayed `eventId`s return `{ duplicate: true }`.
6. Off-session charges (`collection.succeeded`) settle by `providerPaymentId`; the amount is not compared there because the attempt is bound to a charge id only our authenticated call could create and the figure can include a passed-on fee.
7. Paid-but-not-delivered orders are **auto-refunded** through the original provider (`refundAttempt`), else flagged `manual_review`.

**Events handled:** `checkout.completed`, `checkout.expired`, `collection.succeeded`, `collection.failed`, `payment_method.saved`, `customer.subscription.created|updated|deleted`, `invoice.paid`, `invoice.payment_failed`, `refund.paid`.

Subscription cancel: `POST /billing/subscription/cancel` cancels at the provider (`DELETE /v1/subscriptions/:id`) and keeps Pro until `currentPeriodEnd`.

---

## 6. Domain search and buy

```
search  → Cloudflare domain-check (real quote, 15-min TTL) → price = base + 1%
select  → merchant enters registrant contact (registry requirement) and optional store
order   → DomainOrder(quoted) + PaymentAttempt + Bachs hosted checkout
paid    → webhook → onPaid (claim) → runRegistration
          re-quote → register at Cloudflare (idempotent) → Domain row
          → if a store was chosen: advanceConnection (§8)
```

Order states: `quoted → payment_pending → registration_pending → registered | dns_pending → connected`, with `payment_failed`, `registration_failed`, `refunded`, `manual_review`, `canceled`. Each transition appends to `DomainOrder.timeline`.

Guards: Pro required (`requirePro`), domain normalised to ASCII/punycode (`normalizeFqdn`), search rate-limited per user, quote re-checked after payment (a domain that became unavailable triggers a refund), `registrar` idempotency key per order. Cloudflare may answer "pending" → `RegistrationPendingError` keeps the order in `registration_pending` and the 2-minute reconcile cron finishes it.

---

## 7. Transfer-in and renewals

### Transfer-in
`transferQuote` → `transferCheck` at Cloudflare (reasons mapped to merchant-readable text: locked, DNSSEC, bad code, too recent, premium). `createTransferOrder` requires the merchant to tick that existing DNS is understood, pays (or runs immediately if the transfer charge is zero), then `runTransfer`:
1. Ensure the zone exists in our account (a transfer-in requires it).
2. **Import existing DNS**: trigger Cloudflare's zone scan and accept the records it finds (`importExistingDns`), so mail and other records survive the nameserver change. Best effort; a failure never blocks the transfer. Verified: the scan finds records on an existing zone. Accepting them has not been exercised on a live zone.
3. Submit the transfer with the auth code (base64). The code is **encrypted at rest (AES-256-GCM, `secret-box.ts`), never logged, and deleted as soon as it is submitted**.
4. Status `transfer_pending` (up to 10 days). `reconcile` finishes it when the registration appears.

### Renewals (no renew endpoint at Cloudflare)
Design: the merchant pays Seltra first, then Seltra arms Cloudflare's `auto_renew`, then disarms it once the new expiry shows up.
- `createRenewalOrder` allowed within 90 days of expiry, once per term (`renewalPaidUntil`).
- `runRenewal` → `setAutoRenew(true)`, `renewalPaidUntil = expiry + 1y`.
- `reconcileRenewals` disarms and updates `expiresAt` when Cloudflare reports the new date.
- Reminder emails at 60/30/14/7/1 days (daily 09:00 cron), skipped for domains with working card auto-renew.

### Saved-card auto-renew
1. `POST /billing/payment-methods/setup` creates a Bachs customer (or reuses one) and a **save-card-only** hosted checkout (USD card, nothing charged).
2. Bachs sends `payment_method.saved`. We attach it **only** if its customer id matches a `card_setup` attempt we created. Stored: encrypted method id, HMAC fingerprint, brand, last4, expiry. The method id is never returned to the browser.
3. The merchant enables "Auto-renew with saved card" per domain (`POST /billing/domains/:id/card-renew`, Pro, requires a saved card).
4. Daily 08:00 cron `chargeCardRenewals`: domains with `cardRenew`, active, unpaid, expiring within 14 days. Each is charged via `POST /v1/charges` with an `Idempotency-Key` (one attempt per `card-renew:{domain}:{expiryYear}:{failureCount}` key, so a rerun cannot double-charge). A timeout leaves the attempt open for the webhook to settle.
5. Success → the normal paid-renewal path (`runRenewal`). Failure → merchant emailed, `cardRenewFailures++`; after 3 failures `cardRenew` is switched off. Removing the last card switches it off everywhere.
6. Off-session charges cannot do 3-D Secure. A card whose issuer demands it is refused (`status: failed`) and follows the failure path.

---

## 8. DNS, TLS and routing (`domain-connector.ts`)

```
zone in our Cloudflare account
  → Workers custom domains: apex + www → seltra-subdomain-router
    (Cloudflare creates the DNS records and the certificate)
  → hosts/<hostname>.json written to the routes bucket
  → HTTPS probe with header x-seltra-host: 1 must reach the router
  → only then Domain.connection = connected
```

- Canonical host is the apex; `www` 301-redirects to it. The Worker never redirects the apex (no loop).
- Existing MX/TXT/SPF/DKIM/DMARC and other non-web records are never touched. An existing apex/www A/AAAA/CNAME is only replaced after the merchant confirms ("Replace and connect").
- `connectAttempts` caps retries at 60 (about 2 hours at the 2-minute cron) before `action_required`.
- The Worker serves a custom host **only** if `hosts/<hostname>.json` exists, and that file is written only by the backend. Unmapped hosts are never served. Redirect targets are validated against open redirects.
- **Slug rename:** `PublishService` calls `resyncHostRecords(tenantId)` immediately after a rename so the custom domain follows at once. The 5-minute `resyncRoutes` cron remains the safety net.
- Disconnect removes the Worker domains and the hosts file; the merchant keeps the domain.

**Routes bucket:** `R2_BUCKET_ROUTES=seltra-routes` — the same bucket the router Worker binds as `ROUTES`. (`seltra-apps` is the app-files bucket and is not read by the Worker.) Credentials are the existing `R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`/`R2_ACCOUNT_ID`.

---

## 9. Scheduled jobs

| Cron | Job |
|---|---|
| hourly | `EntitlementService.expireDue` — expire ended subscriptions/grants, resync `User.plan` |
| every 2 min | `DomainService.reconcile` — pending registrations, transfers, renewals, connections |
| every 5 min | `resyncRoutes` — keep `hosts/*.json` aligned with tenant slugs |
| daily 08:00 | `chargeCardRenewals` — saved-card renewals |
| daily 09:00 | `sendExpiryReminders` |

---

## 10. Environment

Backend `.env` (see `.env.example`):

| Variable | Purpose |
|---|---|
| `BACHS_SECRET_KEY`, `BACHS_WEBHOOK_SECRET` | Bachs credentials. **Going live = replace these two.** |
| `BACHS_PRO_MONTHLY_PRODUCT_ID`, `BACHS_PRO_YEARLY_PRODUCT_ID` | Recurring products. Recreate for live with `node scripts/bachs-setup-products.mjs` run against the live key. |
| `BACHS_API_BASE` | Optional override. |
| `SELTRA_BILLING_PROVIDER` | Default `bachs`. |
| `SELTRA_FRONTEND_URL` | Checkout return URLs. |
| `DOMAIN_REGISTRAR` | `cloudflare` to use Cloudflare, otherwise the sandbox registrar. |
| `DOMAIN_LIVE_REGISTRATION` | `true` to really buy/transfer. **Unset in sandbox.** |
| `DOMAIN_COMMISSION_BPS` | Default 100. |
| `DOMAIN_SECRET_KEY` | Encrypts transfer codes and saved-card ids. Do not rotate without re-saving cards. |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Registrar, zones, Workers domains. |
| `CLOUDFLARE_ROUTER_WORKER` | Default `seltra-subdomain-router`. |
| `R2_BUCKET_ROUTES` | `seltra-routes`. |
| `BILLING_EXEMPT_SEED_EMAILS` | Founder emails resolved to account ids at boot. |

Webhook URL to register in the Bachs dashboard: `<backend origin>/api/v5/webhooks/payments/bachs`. Bachs cannot reach `localhost`; use a deployed or tunnelled backend to test webhooks end to end.

---

## 11. Go-live checklist

1. Bachs: live keys, live webhook secret, run the product script against the live key, set both product IDs, register the webhook URL, confirm USD card settlement and payout.
2. Cloudflare: token has the permissions in §2; the account has a payment method (registrations charge it).
3. Router Worker deployed with the `ROUTES` binding to `seltra-routes` and the custom-host handling from `worker.js`; run `worker.test.js`.
4. Backend env: `R2_BUCKET_ROUTES`, `DOMAIN_SECRET_KEY`, `DOMAIN_REGISTRAR=cloudflare`.
5. **Then** set `DOMAIN_LIVE_REGISTRATION=true`. Buy one low-cost domain you own, connect it, confirm HTTPS and the `www` redirect, then run a renewal.
6. Transfer one domain you own and confirm DNS records were imported before relying on it.
7. Complete a real saved-card renewal in the sandbox before live (needs a reachable webhook).

---

## 12. Tests

- `src/__tests__/billing-core.test.ts` (unit, 11): money, domain names, periods, Bachs signatures (valid, rotation, tamper, stale, legacy header), unpaid-checkout ignore, saved-card event normalisation.
- `src/__tests__/billing-live.test.ts` (gated, `RUN_BILLING_LIVE=1`, needs a `sk_sandbox_` key and the dev DB): recurring checkout, duplicate prevention, bad signature, replay, amount mismatch, cancel at period end, founder exemption, saved-card setup/webhook/removal and failed charge, and a domain order with a real Cloudflare quote and simulated registration exactly once.
- `edge/subdomain-router/worker.test.js` (14): custom-host handling.

**Not yet exercised against real systems:** a real Cloudflare registration or transfer, a real domain connect (zone → Worker domains → HTTPS), DNS-scan acceptance on a live zone, a saved card that completes on Bachs' hosted page, and a real off-session charge. These need a domain the owner controls and a reachable webhook.

---

## 13. Known limits

- A custom domain can only be connected to one store; one store can have several domains.
- Transfer-in does not copy DNSSEC; the merchant must switch it off first.
- Saved cards: USD card only; no Bachs delete API; 3-D Secure cannot be completed off-session.
- Monthly credit grants and Pro top-up credits are placeholders pending a redesign.
