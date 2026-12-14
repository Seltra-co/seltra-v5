# Cryptographic inventory (CBOM)

Last reviewed: 2026-12-14. Owner: CTO until the Product Security Engineer is hired. Review at every new vendor, new secret or quarterly, whichever is first.

Quantum risk: **HNDL** = harvest now, decrypt later (recorded traffic can be broken later; fix first). **Forgery** = a future quantum computer could forge signatures (fix before such machines exist; not urgent). **Safe** = symmetric or hash primitives at 256-bit strength, which Grover's algorithm only halves.

## Data in transit

| Link | Protocol / key exchange | Who controls it | Quantum risk | Status |
|---|---|---|---|---|
| Browser → seltra.co, commerce.seltra.co (Vercel) | TLS 1.3, X25519MLKEM768 negotiated | Vercel | Safe for key exchange | Verified 2026-12-14 |
| Browser → api.seltra.co (Render) | TLS 1.3, X25519MLKEM768 | Render | Safe | Verified |
| Browser → *.seltra.co stores (Cloudflare Worker) | TLS 1.3, X25519MLKEM768 | Cloudflare | Safe | Verified |
| Cloudflare → store origins (Vercel) | TLS, Cloudflare origin PQ when enabled | Cloudflare | HNDL until origin PQ is on | See CLOUDFLARE-HARDENING.md |
| Backend → Paystack, Resend, Cloudflare API, Core | TLS 1.3, hybrid preferred by `common/post-quantum-tls.ts` (needs Node 24 / OpenSSL 3.5) | Us | Safe when the startup log says `hybrid` | Node pinned to 24 in backend/package.json |
| Backend → Neon Postgres (Prisma) | TLS via the Prisma query engine (its own TLS stack, classical ECDHE) | Prisma / Neon | **HNDL** | Open gap: track Prisma and Neon PQ support; keep Neon private networking in mind |
| Core → Cloudflare Sandboxes / Workers AI | TLS 1.3 (Cloudflare edge, PQ) | Cloudflare | Safe | |
| Paystack / Moolre webhooks → backend | TLS 1.3 into Render | Vendor | Depends on vendor client | Vendor question |

## Data at rest and secrets

| Use | Algorithm | Location | Quantum risk |
|---|---|---|---|
| Account passwords, OTP codes, temporary passwords | bcrypt, cost 12 | auth service | Safe |
| Merchant app end-user passwords | scrypt | project-services/app-auth | Safe |
| Engine API keys at rest | AES-256-GCM, 96-bit random IV | engine/engine-key.ts | Safe |
| Billing secrets at rest | AES-256-GCM | billing/secret-box.ts | Safe |
| Engine key lookup | SHA-256 with server salt | engine | Safe |
| Database storage | Neon encryption at rest (AES-256) | Neon | Safe |

## Signatures and MACs

| Use | Algorithm | Quantum risk |
|---|---|---|
| Session and Core tokens (JWT) | HS256 (HMAC-SHA256), algorithm pinned on verify | Safe (symmetric) |
| Signed return links, unsubscribe links, client-IP header | HMAC-SHA256, constant-time compare | Safe |
| Paystack webhook verification | HMAC-SHA512 | Safe |
| Moolre and other webhooks | HMAC-SHA256 | Safe |
| TLS certificates (all public hosts) | ECDSA / RSA, issued by vendors | Forgery (long term). Vendors will move to ML-DSA; nothing to do now |
| GitHub App, npm packages, Vercel deploys | RSA / ECDSA / Ed25519 | Forgery (long term), vendor-owned |

## Randomness

All tokens, IVs and salts come from Node `crypto.randomBytes` (CSPRNG). No `Math.random` for security values.

## Vendors

Vercel, Render, Cloudflare, Neon, Paystack, Moolre, Resend, GitHub, Groq. All already negotiate hybrid PQ key exchange on their public TLS endpoints where tested (Paystack, Resend, Cloudflare verified 2026-12-14). Ask Neon and Paystack/Moolre (webhook senders) for their PQ timelines at the next review.
