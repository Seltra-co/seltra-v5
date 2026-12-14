# Cloudflare hardening runbook

Dashboard steps for the `seltra.co` zone. They cannot be done from code; tick each one off and note the date.

## Already in place

- Merchant stores (`*.seltra.co`, custom domains) run through the `subdomain-router` Worker, which now adds `frame-ancestors` (only Seltra may frame a store), `Permissions-Policy`, `nosniff`, referrer policy and HSTS to every response. **Deploy it manually**: `cd seltra-web/edge/subdomain-router && npm test && npx wrangler deploy`.
- Edge TLS to visitors negotiates X25519MLKEM768.

## Do before launch (free plan)

1. **SSL/TLS → Overview**: mode **Full (strict)**.
2. **SSL/TLS → Edge Certificates**: Always Use HTTPS **on**; Minimum TLS **1.2**; TLS 1.3 **on**; Automatic HTTPS Rewrites **on**; HSTS **on** (max-age 12 months, include subdomains, no preload until every subdomain is HTTPS-only for a month).
3. **SSL/TLS → Origin Server**: enable post-quantum to origin (hybrid key exchange to Vercel and Render) where the toggle is offered.
4. **Security → WAF → Managed rules**: deploy the **Cloudflare Free Managed Ruleset** (and the full Managed Ruleset if the credits cover Pro). Managed rulesets receive Cloudflare's **emergency releases** automatically — confirm the 2026-12-08 and 2026-12-11 emergency releases show as deployed in the WAF changelog and are set to the default action (Block), not Log.
5. **Security → Bots**: Bot Fight Mode **on** for the zone, but first confirm whether api.seltra.co is proxied by our zone. If it is, Bot Fight Mode can challenge the website's server-to-server calls from Vercel and the Paystack/Moolre webhooks, and the free plan cannot exempt paths. In that case leave api.seltra.co DNS-only (grey) until Pro (Super Bot Fight Mode with skip rules) is paid from the credits.
6. **Security → WAF → Rate limiting rules** (free plan allows one rule): only for hosts that browsers call directly. **Never put a per-IP rule in front of api.seltra.co** — the website calls it from Vercel servers, so every user shares a few IPs and launch traffic would be blocked. The backend already rate-limits auth per real visitor (signed client-IP header). A safe rule: store hosts, `/api/` paths, 100 requests per 10 seconds per IP.
7. **Security → WAF → Custom rules** (up to 5 on free):
   - Block requests to `/internal/` from anywhere: `starts_with(http.request.uri.path, "/internal")`.
   - Managed Challenge for `cf.threat_score gt 30` on non-API paths.
   - Block `http.request.method in {"TRACE" "TRACK"}`.
8. **Security → Settings**: Security level **Medium**; Browser Integrity Check **on**; Challenge passage 30 minutes.
9. **DNS**: every record that points at Vercel or Render should be **proxied** (orange cloud) where the provider allows it, so the WAF sees the traffic. Today `seltra.co` and `commerce.seltra.co` go straight to Vercel and are protected by Vercel's own firewall only. Moving them behind Cloudflare is a post-launch change (test first: Vercel needs "Full (strict)" and its verification records left grey).
10. **DNSSEC** on; CAA records limiting issuance to the CAs Vercel, Render and Cloudflare use.
11. **Notifications**: enable alerts for DDoS attacks, WAF spikes, SSL expiry and Worker errors to the security inbox.

## Using the credits

Spend them on what scales with launch traffic: Workers Paid (higher request limits for the store router), Pro plan WAF (full managed ruleset, more custom and rate-limit rules), and R2 for store images. Do not move the main site behind Cloudflare during launch week.

## Incident switches

- **Under attack**: Security → Settings → "I'm Under Attack" mode (affects every proxied host; turn off once traffic settles).
- **One bad store**: delete its route record in the `ROUTES` KV namespace; the Worker serves 404 within the cache window.
