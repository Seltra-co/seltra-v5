// Applies pending Prisma migrations before the Backend starts, so a deploy can never run new code against an old
// schema. Wired as the npm `prestart` hook.
//
//  - Runs in production (NODE_ENV=production) or when MIGRATE_ON_START=true. Skipped in development, where
//    `npm run db:dev:migrate` / `prisma migrate dev` own the schema. MIGRATE_ON_START=false turns it off.
//  - `prisma migrate deploy` only applies migrations that are not yet recorded; with none pending it is a no-op,
//    and it takes an advisory lock, so several instances starting together are safe.
//  - Migrations need a DIRECT (non-pooled) connection. If DIRECT_URL is not set, a Neon pooler URL is converted to its
//    direct host by dropping "-pooler"; anything else must provide DIRECT_URL.
//  - A failed migration stops the start (exit 1): the platform keeps serving the previous release instead of
//    exposing a half-migrated schema.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const flag = process.env.MIGRATE_ON_START
const enabled = flag === 'true' || (flag !== 'false' && process.env.NODE_ENV === 'production')
if (!enabled) {
  console.log('[migrate] skipped (not production and MIGRATE_ON_START is not "true")')
  process.exit(0)
}
if (!process.env.DATABASE_URL) {
  console.error('[migrate] DATABASE_URL is not set; cannot check the database schema')
  process.exit(1)
}

const env = { ...process.env }
if (!env.DIRECT_URL) {
  const url = new URL(env.DATABASE_URL)
  if (!/-pooler(?:\.|$)/i.test(url.hostname)) {
    env.DIRECT_URL = env.DATABASE_URL
  } else {
    url.hostname = url.hostname.replace(/-pooler(?=\.|$)/i, '')
    env.DIRECT_URL = url.toString()
    console.log('[migrate] DIRECT_URL not set: using the direct host derived from the Neon pooler URL')
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const prismaCli = createRequire(path.join(root, 'package.json')).resolve('prisma/build/index.js')
console.log('[migrate] applying pending migrations (no-op when the schema is current)')
const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--schema', path.join(root, 'prisma', 'schema.prisma')], { cwd: root, env, stdio: 'inherit' })
if (result.status !== 0) {
  console.error('[migrate] migration failed: refusing to start against an unmigrated schema')
  process.exit(result.status ?? 1)
}
console.log('[migrate] database schema is up to date')
