// Connection + schema management for generated-app data (NOT Seltra's own application database).
//
// Isolation model (one shared Postgres, hard tenant boundary enforced three ways):
//   1. every row carries app_id and every query filters on it explicitly (service layer);
//   2. Row-Level Security (FORCE) on every tenant table keyed to the transaction-local `seltra.app_id`;
//   3. tenant queries run as `seltra_app_runtime`, a NOBYPASSRLS role that has no access to the registry,
//      because Neon owners are members of neon_superuser and would otherwise bypass RLS.
// The app_id is always derived server-side from the verified publishable key / session — never from client input.
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { Prisma, PrismaClient } from '@prisma/client'
import { withDatabaseTimeouts } from '../db/connection-url'

export const PROJECT_SCHEMA = 'seltra_apps'
export const RUNTIME_ROLE = 'seltra_app_runtime'
export const SCHEMA_VERSION = 3

export type Tx = Prisma.TransactionClient

interface Migration { version: number; name: string; statements: string[] }

const q = (name: string) => `"${PROJECT_SCHEMA}"."${name}"`
const rls = (table: string) => [
  `ALTER TABLE ${q(table)} ENABLE ROW LEVEL SECURITY`,
  `ALTER TABLE ${q(table)} FORCE ROW LEVEL SECURITY`,
  `DROP POLICY IF EXISTS app_isolation ON ${q(table)}`,
  `CREATE POLICY app_isolation ON ${q(table)} USING (app_id = current_setting('seltra.app_id', true)) WITH CHECK (app_id = current_setting('seltra.app_id', true))`,
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ${q(table)} TO ${RUNTIME_ROLE}`,
]

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'foundation',
    statements: [
      `CREATE SCHEMA IF NOT EXISTS ${PROJECT_SCHEMA}`,
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${RUNTIME_ROLE}') THEN CREATE ROLE ${RUNTIME_ROLE} NOLOGIN NOBYPASSRLS; END IF; END $$`,
      `DO $$ BEGIN EXECUTE format('GRANT ${RUNTIME_ROLE} TO %I', current_user); END $$`,
      `GRANT USAGE ON SCHEMA ${PROJECT_SCHEMA} TO ${RUNTIME_ROLE}`,
      // Service-only registry: the runtime role gets NO grant on it.
      `CREATE TABLE IF NOT EXISTS ${q('projects')} (
        app_id text PRIMARY KEY,
        tenant_id text NOT NULL,
        status text NOT NULL DEFAULT 'PROVISIONING',
        capability_version int NOT NULL DEFAULT 1,
        capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
        publishable_key text NOT NULL UNIQUE,
        allowed_origins text[] NOT NULL DEFAULT '{}',
        schema_version int NOT NULL DEFAULT 1,
        limits jsonb NOT NULL DEFAULT '{}'::jsonb,
        error_code text,
        last_health_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        purge_after timestamptz
      )`,
      `CREATE INDEX IF NOT EXISTS projects_tenant_idx ON ${q('projects')} (tenant_id)`,
      `CREATE TABLE IF NOT EXISTS ${q('collections')} (
        app_id text NOT NULL,
        name text NOT NULL,
        access text NOT NULL,
        fields jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (app_id, name)
      )`,
      `CREATE TABLE IF NOT EXISTS ${q('records')} (
        app_id text NOT NULL,
        collection text NOT NULL,
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        owner_id uuid,
        data jsonb NOT NULL,
        version int NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (app_id, collection, id),
        CONSTRAINT records_data_size CHECK (pg_column_size(data) <= 65536)
      )`,
      `CREATE INDEX IF NOT EXISTS records_list_idx ON ${q('records')} (app_id, collection, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS records_owner_idx ON ${q('records')} (app_id, collection, owner_id)`,
      `CREATE TABLE IF NOT EXISTS ${q('app_users')} (
        app_id text NOT NULL,
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        email text NOT NULL,
        password_hash text NOT NULL,
        name text,
        role text NOT NULL DEFAULT 'user',
        email_verified boolean NOT NULL DEFAULT false,
        disabled boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_login_at timestamptz,
        PRIMARY KEY (app_id, id),
        UNIQUE (app_id, email)
      )`,
      `CREATE TABLE IF NOT EXISTS ${q('app_sessions')} (
        app_id text NOT NULL,
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        token_hash text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        revoked_at timestamptz,
        ip_hash text,
        user_agent text,
        PRIMARY KEY (app_id, id),
        UNIQUE (token_hash)
      )`,
      `CREATE INDEX IF NOT EXISTS sessions_user_idx ON ${q('app_sessions')} (app_id, user_id)`,
      `CREATE TABLE IF NOT EXISTS ${q('auth_events')} (
        app_id text NOT NULL,
        id bigserial PRIMARY KEY,
        event text NOT NULL,
        user_id uuid,
        email_hash text,
        ip_hash text,
        ok boolean NOT NULL DEFAULT true,
        meta jsonb,
        at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS auth_events_rate_idx ON ${q('auth_events')} (app_id, event, at DESC)`,
      ...['collections', 'records', 'app_users', 'app_sessions', 'auth_events'].flatMap(rls),
      `GRANT USAGE ON SEQUENCE ${q('auth_events_id_seq')} TO ${RUNTIME_ROLE}`,
    ],
  },
  {
    version: 2,
    name: 'usage_counters',
    statements: [
      `CREATE TABLE IF NOT EXISTS ${q('usage_daily')} (
        app_id text NOT NULL,
        day date NOT NULL,
        reads bigint NOT NULL DEFAULT 0,
        writes bigint NOT NULL DEFAULT 0,
        auth_events bigint NOT NULL DEFAULT 0,
        PRIMARY KEY (app_id, day)
      )`,
      ...rls('usage_daily'),
    ],
  },
  {
    version: 3,
    name: 'files_tokens_oauth_preview',
    statements: [
      // Passwordless identities (magic link / OAuth) have no password hash.
      `ALTER TABLE ${q('app_users')} ALTER COLUMN password_hash DROP NOT NULL`,
      `ALTER TABLE ${q('app_users')} ADD COLUMN IF NOT EXISTS oauth_provider text`,
      `ALTER TABLE ${q('app_users')} ADD COLUMN IF NOT EXISTS oauth_subject text`,
      `CREATE UNIQUE INDEX IF NOT EXISTS app_users_oauth_idx ON ${q('app_users')} (app_id, oauth_provider, oauth_subject) WHERE oauth_provider IS NOT NULL`,
      `ALTER TABLE ${q('usage_daily')} ADD COLUMN IF NOT EXISTS emails bigint NOT NULL DEFAULT 0`,
      `ALTER TABLE ${q('usage_daily')} ADD COLUMN IF NOT EXISTS uploads bigint NOT NULL DEFAULT 0`,
      `ALTER TABLE ${q('projects')} ADD COLUMN IF NOT EXISTS preview_origin text`,
      `CREATE UNIQUE INDEX IF NOT EXISTS projects_preview_origin_idx ON ${q('projects')} (preview_origin) WHERE preview_origin IS NOT NULL`,
      `CREATE TABLE IF NOT EXISTS ${q('auth_tokens')} (
        app_id text NOT NULL,
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        purpose text NOT NULL,
        token_hash text NOT NULL UNIQUE,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (app_id, id)
      )`,
      `CREATE INDEX IF NOT EXISTS auth_tokens_user_idx ON ${q('auth_tokens')} (app_id, user_id, purpose)`,
      `CREATE TABLE IF NOT EXISTS ${q('files')} (
        app_id text NOT NULL,
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        owner_id uuid,
        category text NOT NULL,
        name text NOT NULL,
        content_type text NOT NULL,
        size bigint NOT NULL,
        storage_key text NOT NULL,
        sha256 text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (app_id, id)
      )`,
      `CREATE INDEX IF NOT EXISTS files_owner_idx ON ${q('files')} (app_id, owner_id, created_at DESC)`,
      ...['auth_tokens', 'files'].flatMap(rls),
    ],
  },
]

export function resolveProjectDataUrl(env: NodeJS.ProcessEnv = process.env): { url?: string; source: 'dedicated' | 'dev-fallback' | 'unconfigured' } {
  const dedicated = env.PROJECT_DATA_DATABASE_URL?.trim()
  if (dedicated) return { url: dedicated, source: 'dedicated' }
  // Dev convenience only: reuse the dev Neon database (isolated by its own schema). Production must be explicit.
  if (env.NODE_ENV !== 'production' && env.DATABASE_URL?.trim()) return { url: env.DATABASE_URL.trim(), source: 'dev-fallback' }
  return { source: 'unconfigured' }
}

@Injectable()
export class ProjectDataDb implements OnModuleDestroy {
  private readonly logger = new Logger('ProjectDataDb')
  private client?: PrismaClient
  private migrating?: Promise<void>
  private migrated = false
  readonly source: ReturnType<typeof resolveProjectDataUrl>['source']

  constructor() {
    const resolved = resolveProjectDataUrl()
    this.source = resolved.source
    if (resolved.url) {
      const withTimeouts = new URL(withDatabaseTimeouts(resolved.url))
      if (!withTimeouts.searchParams.has('connection_limit') || !/-pooler/.test(withTimeouts.hostname)) {
        withTimeouts.searchParams.set('connection_limit', String(Number(process.env.PROJECT_DATA_POOL_SIZE) || 8))
      }
      this.client = new PrismaClient({ log: ['error'], datasources: { db: { url: withTimeouts.toString() } } })
    }
  }

  get configured(): boolean { return Boolean(this.client) }

  async onModuleDestroy() { await this.client?.$disconnect().catch(() => undefined) }

  /** Idempotent, lock-protected, versioned migrations. Safe to call on every boot and from several instances. */
  async ensureReady(): Promise<void> {
    if (!this.client) throw new ProjectServicesUnavailableError('PROJECT_DATA_NOT_CONFIGURED', 'PROJECT_DATA_DATABASE_URL is not configured.')
    if (this.migrated) return
    this.migrating ??= this.migrate().then(() => { this.migrated = true }).finally(() => { this.migrating = undefined })
    await this.migrating
  }

  private async migrate() {
    const client = this.client!
    await client.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS ${PROJECT_SCHEMA}`)
    await client.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${q('schema_migrations')} (version int PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`)
    for (const migration of MIGRATIONS) {
      await client.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('seltra_apps_migrate'))`)
        const done = await tx.$queryRawUnsafe<Array<{ version: number }>>(`SELECT version FROM ${q('schema_migrations')} WHERE version = $1`, migration.version)
        if (done.length) return
        for (const statement of migration.statements) await tx.$executeRawUnsafe(statement)
        await tx.$executeRawUnsafe(`INSERT INTO ${q('schema_migrations')} (version, name) VALUES ($1, $2)`, migration.version, migration.name)
        this.logger.log(JSON.stringify({ event: 'project_data_migration_applied', version: migration.version, name: migration.name }))
      }, { timeout: 60_000, maxWait: 30_000 })
    }
    await client.$executeRawUnsafe(`UPDATE ${q('projects')} SET schema_version = ${SCHEMA_VERSION} WHERE schema_version < ${SCHEMA_VERSION}`)
  }

  /** Registry / provisioning operations (service role; no tenant data). */
  async service<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    await this.ensureReady()
    return this.client!.$transaction(fn, { timeout: 15_000, maxWait: 10_000 })
  }

  /**
   * Tenant-scoped transaction. The role switch + app_id setting are transaction-local, so they cannot leak
   * across pooled connections (works with PgBouncer transaction pooling).
   */
  async withApp<T>(appId: string, fn: (tx: Tx) => Promise<T>, actor: { userId?: string; role?: string } = {}): Promise<T> {
    await this.ensureReady()
    if (!appId || typeof appId !== 'string') throw new Error('app_id required')
    return this.client!.$transaction(async (tx) => {
      // One round trip: transaction-local role switch + tenant context (set_config('role', ..., true) == SET LOCAL ROLE).
      await tx.$queryRaw`SELECT set_config('role', ${RUNTIME_ROLE}, true), set_config('seltra.app_id', ${appId}, true), set_config('seltra.user_id', ${actor.userId ?? ''}, true), set_config('seltra.user_role', ${actor.role ?? ''}, true)`
      return fn(tx)
    }, { timeout: 15_000, maxWait: 10_000 })
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number; schemaVersion?: number; error?: string }> {
    const started = Date.now()
    try {
      await this.ensureReady()
      const rows = await this.client!.$queryRawUnsafe<Array<{ v: number | null }>>(`SELECT max(version)::int AS v FROM ${q('schema_migrations')}`)
      return { ok: true, latencyMs: Date.now() - started, schemaVersion: rows[0]?.v ?? 0 }
    } catch (error) {
      return { ok: false, latencyMs: Date.now() - started, error: error instanceof Error ? error.name : 'unknown' }
    }
  }
}

export class ProjectServicesUnavailableError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}
