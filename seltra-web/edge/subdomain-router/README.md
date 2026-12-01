# Seltra V5 subdomain router

`worker.js` serves every published store at `<slug>.seltra.co` and every attached custom domain. It reads the store's route record and:

- **Cloudflare-hosted (`provider: "cloudflare"`)**: serves the immutable build from R2 (`sites/<tenantAppId>/<deploymentId>/files/...`). It supports single-page-app deep links, long-lived caching for hashed assets, ETag/304, HEAD and the edge cache, and falls back to the previous build for hashed assets requested across a publish (version skew).
- **Vercel-hosted (legacy, no `provider`)**: proxies to the verified `*.vercel.app` deployment exactly as before.
- **Neither**: falls through to the old shared V4 storefront path.

Design and operations: [docs/INFRA/CLOUDFLARE-HOSTING.md](../../../docs/INFRA/CLOUDFLARE-HOSTING.md) and [the runbooks](../../../docs/INFRA/CLOUDFLARE-HOSTING-RUNBOOKS.md).

## Deploy

`wrangler.jsonc` mirrors the live Worker exactly:

- route `*.seltra.co/*`
- `ROUTES` bound to R2 `seltra-routes`
- `VISITS` bound to Analytics Engine `seltra_site_visits`
- compatibility date `2026-07-22`

```bash
npm test                               # 26 tests: Vercel proxying, custom domains, visits, Cloudflare serving
npx wrangler deploy --env staging      # seltra-subdomain-router-staging on workers.dev, bucket seltra-routes-staging
npx wrangler deploy                    # production
```

The staging Worker has no zone route. It sets `STAGING_TEST_HOSTS=true`, so a test can name the store host:
`curl -H 'x-seltra-test-host: shop.seltra.co' https://seltra-subdomain-router-staging.<account>.workers.dev/`.
Never set that variable in production.

The router is backward compatible. Deploying it changes nothing for Vercel-hosted stores. Roll back by deploying the previous commit of this folder.

## Route records

Core writes them only after the deployment has been verified. The router validates every field and ignores a malformed record (the store then falls through to the legacy path), so a bad record can never serve another prefix.

```json
{ "v": 2, "provider": "cloudflare", "slug": "shop", "tenantId": "…", "appId": "<tenantAppId>",
  "deploymentId": "<opaque id>", "site": "sites/<tenantAppId>/<deploymentId>", "entry": "assets/index-abc123.js",
  "sha": "<40-64 hex>", "updatedAt": "…" }
```

```json
{ "slug": "shop", "tenantId": "…", "appId": "…", "origin": "shop-abc123.vercel.app", "deploymentId": "…",
  "vercelDeploymentId": "dpl_12345678", "sha": "…", "updatedAt": "…" }
```

`routes/<slug>.prev.json` is the previous live record. It is used for rollback and for version skew.

## V4 smoke comparison

Create a UTF-8 text file with one row per URL: `https://host<TAB>regex-that-matches-a-stable-V4-page-marker`. Include every live V4 storefront and the dashboard host.

```powershell
node smoke-v4.mjs capture v4-urls.tsv before.json
# Deploy the Worker and allow the route cache (5 s) to expire.
node smoke-v4.mjs compare v4-urls.tsv before.json
```

Do not put authorization headers or secrets in the URLs file.
