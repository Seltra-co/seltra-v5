# Security policies

Short, enforceable policies for a small team. The CTO owns them until the Product Security Engineer is hired. Review every six months.

## 1. Information security

- Production is reachable only through managed providers (Vercel, Render, Cloudflare, Neon). No servers we patch ourselves.
- All traffic is HTTPS with TLS 1.2 or newer; hybrid post-quantum key exchange where supported (POST-QUANTUM.md).
- Every secret lives in the provider's secret store. Never in code, chat, tickets or screenshots. `.env*` files are git-ignored.
- A secret that is pasted anywhere outside a secret store is treated as leaked and rotated the same day.

## 2. Access control

- Two-factor authentication is required on GitHub, Vercel, Render, Cloudflare, Neon, Paystack, Moolre, Resend and Google Workspace.
- Least privilege: production database and payment dashboards are limited to founders; contractors get scoped, time-limited access and lose it on the last day.
- Access is reviewed every quarter; unused accounts are removed.
- Internal API docs are off in production (`INTERNAL_DOCS_ENABLED` unset).

## 3. Secure development

- Every change to `main` passes CI (typecheck, lint, tests) before deploy.
- Dependencies are installed with `npm ci` from lockfiles; install scripts are allow-listed; no `audit fix --force`.
- Changes to auth, payments, crypto or tenant isolation get a second review.
- User-supplied files: allow-listed types only, size limits, no SVG or HTML rendered from users.

## 4. Data handling

- Collect only what a feature needs. Card data never touches Seltra; payments go through Paystack / Moolre.
- Customer data of one merchant is never visible to another; every query is scoped by tenant.
- Production data is not copied to laptops or dev databases.
- Deleted accounts are removed from the database within 30 days, except records the law requires us to keep.

## 5. Incident response

1. **Detect** — alerts from Cloudflare, Render, Vercel, or a report to the security contact.
2. **Contain** — rotate affected secrets, block the source at Cloudflare, take the affected store or route offline if needed.
3. **Assess** — what data, which merchants, since when. Keep notes with timestamps.
4. **Notify** — affected merchants within 72 hours of confirming a breach of their data, and regulators where the law requires it.
5. **Recover and learn** — fix the cause, add a test or rule so it cannot recur, write a short post-incident note.

## 6. Vulnerability disclosure

- Reports go to the contacts in `/.well-known/security.txt` or https://seltra.co/legal/report-security.
- We acknowledge within 3 business days, keep the reporter updated, and fix critical issues within 7 days.
- Good-faith research that respects the rules on the report page will not face legal action.
