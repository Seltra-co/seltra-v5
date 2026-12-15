# Cloudflare hardening runbook

Dashboard steps for the `seltra.co` zone. They cannot be done from code; tick each one off and note the date.

## Already in place

- Merchant stores (`*.seltra.co`, custom domains) run through the `subdomain-router` Worker, which now adds `frame-ancestors` (only Seltra may frame a store), `Permissions-Policy`, `nosniff`, referrer policy and HSTS to every response. Deployed 2026-12-14; redeploy with `cd seltra-web/edge/subdomain-router && npm test && npx wrangler deploy --keep-vars --env=""`.
- Edge TLS to visitors negotiates X25519MLKEM768.

## Do before launch (free plan)

1. **SSL/TLS → Overview**: mode **Full (strict)** — done 2026-12-14. Leave "Compliance requirements" unticked (automatic key exchange already uses post-quantum with fallback).
2. **SSL/TLS → Edge Certificates**: Always Use HTTPS **on**; Minimum TLS **1.2**; TLS 1.3 **on**; Automatic HTTPS Rewrites **on**; HSTS **on** (max-age 12 months, include subdomains, no preload until every subdomain is HTTPS-only for a month).
3. **SSL/TLS → Origin Server**: enable post-quantum to origin (hybrid key exchange to Vercel and Render) where the toggle is offered.
4. **Managed rules**: the full Managed Ruleset is Pro. The free zone already runs the **Cloudflare Free Managed Ruleset**, which receives emergency releases (e.g. 2026-12-08, 2026-12-11) automatically. Nothing to do on free.
5. **Bot Fight Mode**: **off** (turned off 2026-12-15, see the finding below). It was on, and earlier: Tested 2026-12-14 with browser, node, curl and webhook-like clients against www, stores, preview and the API path: no challenges. The API (commerce.seltra.co → Render) is not proxied by this zone, so Bot Fight Mode never sees it.
   - **Finding 2026-12-15:** Bot Fight Mode managed-challenges Core's publish check, which runs from Render's egress IP (74.220.48.169) with a Node client. Core never sees the new deployment header, so every publish rolls back with HOSTNAME_VERIFY_FAILED. The earlier test ran from a home IP, so it missed this. On the free plan Bot Fight Mode cannot be skipped by a WAF rule. Either turn it off for the zone, or change Core so it verifies the deployment without going through the proxied hostname. Resolved by turning Bot Fight Mode off; publish verified live right after. Do not turn it back on unless Core stops verifying through the public hostname.
6. **Rate limiting rule** (Security → WAF → Rate limiting rules → Create):
   - Name: `api-burst`
   - If incoming requests match: URI Path · contains · `/api/`
   - Characteristics: IP · Requests: `100` · Period: `10 seconds`
   - Action: Block · Duration: `10 seconds`
7. **Custom rules** (Security → WAF → Custom rules → Create, Edit expression, Action **Block**):
   - `block-bad-methods`: `(http.request.method in {"TRACE" "TRACK" "CONNECT"})`
   - `block-scanner-probes`: `(http.request.uri.path contains "/.env") or (http.request.uri.path contains "/.git/") or (http.request.uri.path contains "wp-login.php") or (http.request.uri.path contains "/wp-admin") or (http.request.uri.path contains "xmlrpc.php") or (http.request.uri.path contains "/phpmyadmin")`
8. **Security → Settings**: Security level **Medium**; Browser Integrity Check **on**; Challenge passage 30 minutes.
9. **DNS**: every record that points at Vercel or Render should be **proxied** (orange cloud) where the provider allows it, so the WAF sees the traffic. Today `seltra.co` and `commerce.seltra.co` go straight to Vercel and are protected by Vercel's own firewall only. Moving them behind Cloudflare is a post-launch change (test first: Vercel needs "Full (strict)" and its verification records left grey).
10. **DNSSEC** on; CAA records limiting issuance to the CAs Vercel, Render and Cloudflare use.
11. **Notifications**: enable alerts for DDoS attacks, WAF spikes, SSL expiry and Worker errors to the security inbox.

## Using the credits

Spend them on what scales with launch traffic: Workers Paid (higher request limits for the store router), Pro plan WAF (full managed ruleset, more custom and rate-limit rules), and R2 for store images. Do not move the main site behind Cloudflare during launch week.

## Incident switches

- **Under attack**: Security → Settings → "I'm Under Attack" mode (affects every proxied host; turn off once traffic settles).
- **One bad store**: delete its route record in the `ROUTES` KV namespace; the Worker serves 404 within the cache window.
