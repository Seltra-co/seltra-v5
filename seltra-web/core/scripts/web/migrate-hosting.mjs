#!/usr/bin/env node
/**
 * Moves live Vercel-hosted sites to Cloudflare hosting, one address at a time, through Core's operator endpoint
 * (POST /ops/publish/migrate). Core rebuilds the exact live revision in a disposable sandbox, verifies it, switches
 * the hostname and keeps the Vercel route as the rollback copy (routes/<slug>.prev.json). Nothing is regenerated and
 * no merchant workspace is touched.
 *
 * Dry run by default: it lists what it would migrate. Add --execute to migrate.
 *
 *   node scripts/web/migrate-hosting.mjs --core https://core.example.com --slugs bloomnbrew,vespera [--execute]
 *   node scripts/web/migrate-hosting.mjs --core https://core.example.com --all [--execute] [--batch 3]
 *   --force rebuilds a site that is already on Cloudflare from its exact live revision (runbook 12).
 *
 * Environment: CORE_SERVICE_SECRET (sent as x-seltra-ops-secret). --all also needs CLOUDFLARE_API_TOKEN,
 * CLOUDFLARE_ACCOUNT_ID and R2_BUCKET_ROUTES (read-only listing of routes/*.json).
 */
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const core = (value("core") ?? process.env.CORE_PUBLIC_URL ?? "").replace(/\/+$/, "");
const secret = process.env.CORE_SERVICE_SECRET ?? "";
const rootDomain = value("root-domain") ?? process.env.PUBLISH_ROOT_DOMAIN ?? "seltra.co";
const execute = flag("execute");
const batch = Math.max(1, Math.min(10, Number(value("batch") ?? 1)));
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

if (!/^https?:\/\//.test(core)) { console.error("Pass --core <Core public URL>."); process.exit(2); }
if (!secret) { console.error("Set CORE_SERVICE_SECRET."); process.exit(2); }

async function listLiveSlugs() {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET_ROUTES ?? "seltra-routes";
  if (!token || !account) throw new Error("--all needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.");
  const headers = { authorization: `Bearer ${token}` };
  const keys = [];
  let cursor = "";
  do {
    const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}/objects`);
    url.searchParams.set("prefix", "routes/");
    url.searchParams.set("per_page", "1000");
    if (cursor) url.searchParams.set("cursor", cursor);
    const body = await (await fetch(url, { headers })).json();
    if (!body.success) throw new Error(`Listing routes failed: ${JSON.stringify(body.errors)}`);
    keys.push(...body.result.map((o) => o.key));
    cursor = body.result_info?.is_truncated ? body.result_info.cursor : "";
  } while (cursor);
  const slugs = [];
  for (const key of keys) {
    const match = /^routes\/([a-z0-9-]+)\.json$/.exec(key);
    if (!match) continue;
    const record = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}/objects/${key.split("/").map(encodeURIComponent).join("/")}`, { headers })).json().catch(() => null);
    if (record && record.provider !== "cloudflare") slugs.push(match[1]);
  }
  return slugs;
}

const force = flag("force");

async function ops(method, slug) {
  const response = await fetch(`${core}/ops/publish/migrate?slug=${encodeURIComponent(slug)}${force && method === "POST" ? "&force=1" : ""}`, { method, headers: { "x-seltra-ops-secret": secret } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.message ?? `HTTP ${response.status}`), { code: body.code ?? `HTTP_${response.status}` });
  return body;
}

async function migrateOne(slug) {
  const started = Date.now();
  let state = await ops("POST", slug);
  while (state.state === "running" && Date.now() - started < 20 * 60_000) {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    state = await ops("GET", slug);
  }
  let publicCheck = "skipped";
  if (state.state === "live" || state.state === "skipped") {
    const response = await fetch(`https://${slug}.${rootDomain}/`, { redirect: "manual" }).catch(() => null);
    publicCheck = response && response.status === 200 && response.headers.get("x-seltra-deployment") ? "ok" : `failed (${response?.status ?? "network"})`;
  }
  return { slug, state: state.state, code: state.code, message: state.message, deploymentId: state.deploymentId, publicCheck, seconds: Math.round((Date.now() - started) / 1000) };
}

const slugs = flag("all") ? await listLiveSlugs() : (value("slugs") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const invalid = slugs.filter((slug) => !SLUG.test(slug));
if (invalid.length) { console.error(`Invalid slugs: ${invalid.join(", ")}`); process.exit(2); }
if (!slugs.length) { console.error("Nothing to migrate. Pass --slugs a,b or --all."); process.exit(2); }

console.log(`${execute ? "Migrating" : "Would migrate"} ${slugs.length} site(s) to Cloudflare hosting${execute ? ` (${batch} at a time)` : ""}:`);
for (const slug of slugs) console.log(`  - ${slug}.${rootDomain}`);
if (!execute) { console.log("\nDry run. Re-run with --execute to migrate."); process.exit(0); }

const results = [];
for (let i = 0; i < slugs.length; i += batch) {
  const group = slugs.slice(i, i + batch);
  results.push(...await Promise.all(group.map((slug) => migrateOne(slug).catch((error) => ({ slug, state: "error", code: error.code, message: error.message })))));
}
console.table(results);
const failed = results.filter((r) => !["live", "skipped"].includes(r.state) || (r.publicCheck && r.publicCheck !== "ok" && r.publicCheck !== "skipped"));
if (failed.length) {
  console.error(`\n${failed.length} site(s) did not migrate. They are still served by their previous host; see docs/INFRA/CLOUDFLARE-HOSTING-RUNBOOKS.md.`);
  process.exit(1);
}
console.log("\nAll sites are served by Cloudflare. Each kept its Vercel route as routes/<slug>.prev.json for rollback.");
