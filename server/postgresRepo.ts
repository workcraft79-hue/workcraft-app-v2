/**
 * Managed PostgreSQL Repository & Transactional Booking Guard
 *
 * Uses `pg` Pool when DATABASE_URL / POSTGRES_URL is configured.
 * Provides:
 *  - Mandatory fail-closed transaction-local RLS GUC context (`set_config(..., true)` immediately after `BEGIN`)
 *  - Server-derived actor validation (`FOUNDER`, `SALON_OWNER`, `AGENT`, `PUBLIC_FLOW`)
 *  - Transactional booking inserts with Postgres exclusion constraint handling (`23P01`)
 *  - Idempotency key deduplication
 *  - Atomic monthly booking quota updates (`salon_usage_monthly`)
 *  - Revocable signed access tokens (`booking_access_tokens`) and `booking_audit_log`
 *  - Fail-closed production behavior (never silently swallows DB/RLS failures as `{ ok: true }`)
 */

import crypto from 'crypto';
import { Pool, type PoolClient } from 'pg';
import type { AuthUser } from '../src/types/auth.js';
import type { ClientPreferredLang } from '../src/types/concierge.js';
import { PgContextError, type PgContextErrorCode } from './pgContextError.js';
import { normalizeStylistName } from './stylistName.js';

export { PgContextError, type PgContextErrorCode };

const SUPPORTED_CLIENT_LANGS = new Set<ClientPreferredLang>([
  'en',
  'roman_ur',
  'ur',
  'ar',
  'it',
  'ru',
  'fr',
  'de',
  'es',
]);

export function normalizeClientPreferredLang(
  value: unknown,
  fallback: ClientPreferredLang = 'en'
): ClientPreferredLang {
  if (typeof value === 'string' && SUPPORTED_CLIENT_LANGS.has(value as ClientPreferredLang)) {
    return value as ClientPreferredLang;
  }
  return fallback;
}

export function normalizeEnabledClientLangs(
  values: unknown,
  fallback: ClientPreferredLang[] = ['en', 'roman_ur', 'ur']
): ClientPreferredLang[] {
  if (!Array.isArray(values)) {
    return [...fallback];
  }
  const filtered: ClientPreferredLang[] = [];
  const seen = new Set<ClientPreferredLang>();
  for (const item of values) {
    if (
      typeof item === 'string' &&
      SUPPORTED_CLIENT_LANGS.has(item as ClientPreferredLang) &&
      !seen.has(item as ClientPreferredLang)
    ) {
      seen.add(item as ClientPreferredLang);
      filtered.push(item as ClientPreferredLang);
    }
  }
  return filtered;
}

declare global {
  var _workcraftPgPool: Pool | undefined;
  var _workcraftPgPoolUrl: string | undefined;
  var _workcraftPgTestPoolOverride: Pool | null | undefined;
  var _workcraftPgTargetLogged: boolean | undefined;
}

export type PgActorRole = 'FOUNDER' | 'AGENT' | 'SALON_OWNER' | 'PUBLIC_FLOW';

export interface PgActorContext {
  role: PgActorRole;
  salonId?: string | null;
  agentId?: string | null;
  userId?: string | null;
}

export interface NormalizedPgActorContext {
  role: PgActorRole;
  salonId: string;
  agentId: string;
  userId: string;
}

interface PgActorSignedScope {
  publicCode: string;
  tokenHash: string;
  bookingId: string;
  clientId: string;
  idempotencyKey: string;
  challengeId: string;
}

const PUBLIC_LOOKUP_CONTEXTS = new WeakSet<PgActorContext>();
const ACTIVE_TX_ROLES = new WeakMap<PoolClient, PgActorRole>();
const ACTIVE_TX_ACTORS = new WeakMap<PoolClient, NormalizedPgActorContext>();
const ACTIVE_TX_SCOPES = new WeakMap<PoolClient, PgActorSignedScope>();

function getPgActorContextKey(): Buffer {
  const configured = (process.env.PG_ACTOR_CONTEXT_SECRET || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64,}$/.test(configured) || configured.length % 2 !== 0) {
    throw new PgContextError(
      'MISSING_IDENTITY',
      'PostgreSQL RLS signing is not configured: PG_ACTOR_CONTEXT_SECRET must be a 32-byte-or-longer hex secret.'
    );
  }
  const key = Buffer.from(configured, 'hex');
  if (key.length < 32) {
    throw new PgContextError('MISSING_IDENTITY', 'PostgreSQL RLS signing key is too short.');
  }
  return key;
}

function signPgActorContext(
  actor: NormalizedPgActorContext,
  scope: PgActorSignedScope
): { payload: string; signature: string } {
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = {
    v: 1,
    kid: 'v1',
    iat: issuedAt,
    exp: issuedAt + 900,
    nonce: crypto.randomBytes(16).toString('hex'),
    role: actor.role,
    salonId: actor.salonId,
    agentId: actor.agentId,
    userId: actor.userId,
    publicCode: scope.publicCode,
    tokenHash: scope.tokenHash,
    bookingId: scope.bookingId,
    clientId: scope.clientId,
    idempotencyKey: scope.idempotencyKey,
    challengeId: scope.challengeId,
  };
  const payload = JSON.stringify(claims);
  const signature = crypto.createHmac('sha256', getPgActorContextKey()).update(payload, 'utf8').digest('hex');
  return { payload, signature };
}

function emptyPgActorScope(): PgActorSignedScope {
  return {
    publicCode: '',
    tokenHash: '',
    bookingId: '',
    clientId: '',
    idempotencyKey: '',
    challengeId: '',
  };
}

function isProductionEnv(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function getDatabaseUrl(): string {
  const primary = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
  if (primary) return primary;
  if (!isProductionEnv()) {
    return (process.env.STAGING_DATABASE_URL || '').trim();
  }
  return '';
}

export function isPostgresConfigured(): boolean {
  if (!isProductionEnv() && global._workcraftPgTestPoolOverride) {
    return true;
  }
  return Boolean(getDatabaseUrl());
}

export function assertProductionDatabaseReady(): { ok: true } | { ok: false; error: string } {
  if (isProductionEnv() && !isPostgresConfigured()) {
    return {
      ok: false,
      error:
        'DATABASE_URL (managed PostgreSQL) is required in production. Ephemeral JSON/tmp storage is disabled in production.',
    };
  }
  return { ok: true };
}

/**
 * Non-production test helper for injecting a mock Pool without connecting to Neon.
 * Fails closed if invoked when NODE_ENV === 'production'.
 */
export function setPgPoolOverrideForTests(pool: Pool | null): void {
  if (isProductionEnv()) {
    throw new PgContextError(
      'PRIVILEGE_ESCALATION',
      'Test pool override cannot be used in production.'
    );
  }
  global._workcraftPgTestPoolOverride = pool;
}

export function parseSafePgTargetDiagnostics(connectionString: string): {
  host: string;
  database: string;
} {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname || 'unknown';
    const rawDb = parsed.pathname.replace(/^\/+/, '');
    const database = rawDb ? decodeURIComponent(rawDb.split('/')[0]) : 'unknown';
    return { host, database };
  } catch {
    return { host: 'unparseable', database: 'unknown' };
  }
}

function getPgPool(): Pool | null {
  if (!isProductionEnv() && global._workcraftPgTestPoolOverride) {
    return global._workcraftPgTestPoolOverride;
  }
  const connectionString = getDatabaseUrl();
  if (!connectionString) return null;
  if (!global._workcraftPgPool || global._workcraftPgPoolUrl !== connectionString) {
    if (!global._workcraftPgTargetLogged) {
      global._workcraftPgTargetLogged = true;
      const target = parseSafePgTargetDiagnostics(connectionString);
      console.info(
        `WORKCRAFT_DB_TARGET host=${target.host} db=${target.database} vercel_env=${process.env.VERCEL_ENV || 'unset'} node_env=${process.env.NODE_ENV || 'unset'}`
      );
    }
    global._workcraftPgPool = new Pool({
      connectionString,
      max: process.env.VERCEL ? 2 : 10,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
      ssl:
        /localhost|127\.0\.0\.1/i.test(connectionString)
          ? undefined
          : { rejectUnauthorized: false },
    });
    global._workcraftPgPoolUrl = connectionString;
    global._workcraftPgPool.on('error', (err) => {
      console.error('PostgreSQL pool idle error:', err);
    });
  }
  return global._workcraftPgPool;
}

function cleanActorId(value: unknown, fieldName: string): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    throw new PgContextError(
      'INVALID_CONTEXT',
      `PostgreSQL actor ${fieldName} must be a string.`
    );
  }
  if (/[\x00-\x1f\x7f]/.test(value)) {
    throw new PgContextError(
      'INVALID_CONTEXT',
      `PostgreSQL actor ${fieldName} contains disallowed control characters.`
    );
  }
  const trimmed = value.trim();
  if (trimmed.length > 128) {
    throw new PgContextError(
      'INVALID_CONTEXT',
      `PostgreSQL actor ${fieldName} exceeds maximum allowed length.`
    );
  }
  return trimmed;
}

export function validatePgActorContext(ctx: unknown): NormalizedPgActorContext {
  if (!ctx || typeof ctx !== 'object') {
    throw new PgContextError(
      'MISSING_IDENTITY',
      'PostgreSQL transaction rejected: verified actor context is required.'
    );
  }

  const candidate = ctx as PgActorContext;
  const role = candidate.role;
  if (
    role !== 'FOUNDER' &&
    role !== 'AGENT' &&
    role !== 'SALON_OWNER' &&
    role !== 'PUBLIC_FLOW'
  ) {
    throw new PgContextError(
      'INVALID_CONTEXT',
      `PostgreSQL transaction rejected: unsupported actor role "${String(role)}".`
    );
  }

  const salonId = cleanActorId(candidate.salonId, 'salonId');
  const agentId = cleanActorId(candidate.agentId, 'agentId');
  const userId = cleanActorId(candidate.userId, 'userId');

  if (role === 'FOUNDER') {
    if (!userId) {
      throw new PgContextError(
        'MISSING_IDENTITY',
        'FOUNDER transaction rejected: verified userId is required.'
      );
    }
    if (agentId) {
      throw new PgContextError(
        'INVALID_CONTEXT',
        'FOUNDER transaction cannot carry an agentId.'
      );
    }
    return { role: 'FOUNDER', salonId: '', agentId: '', userId };
  }

  if (role === 'SALON_OWNER') {
    if (!userId || !salonId) {
      throw new PgContextError(
        'MISSING_IDENTITY',
        'SALON_OWNER transaction rejected: verified userId and salonId are required.'
      );
    }
    if (agentId) {
      throw new PgContextError(
        'INVALID_CONTEXT',
        'SALON_OWNER transaction cannot carry an agentId.'
      );
    }
    return { role: 'SALON_OWNER', salonId, agentId: '', userId };
  }

  if (role === 'AGENT') {
    if (!userId || !agentId) {
      throw new PgContextError(
        'MISSING_IDENTITY',
        'AGENT transaction rejected: verified userId and agentId are required.'
      );
    }
    if (salonId) {
      throw new PgContextError(
        'INVALID_CONTEXT',
        'AGENT transaction cannot carry a salonId.'
      );
    }
    return { role: 'AGENT', salonId: '', agentId, userId };
  }

  // PUBLIC_FLOW
  if (userId || agentId) {
    throw new PgContextError(
      'PRIVILEGE_ESCALATION',
      'PUBLIC_FLOW transaction cannot carry userId or agentId.'
    );
  }
  if (!salonId && !PUBLIC_LOOKUP_CONTEXTS.has(candidate)) {
    throw new PgContextError(
      'MISSING_IDENTITY',
      'PUBLIC_FLOW transaction requires a resolved salonId or createPublicFlowLookupActor().'
    );
  }
  return { role: 'PUBLIC_FLOW', salonId, agentId: '', userId: '' };
}

/**
 * Trusted server-side derivation of PostgreSQL RLS actor context from a verified AuthUser.
 * Never reads client-supplied role/tenant/agent/user fields.
 */
export function derivePgActorFromAuthUser(
  authUser: AuthUser | null | undefined,
  options?: { targetSalonId?: string | null }
): PgActorContext {
  if (!authUser || typeof authUser !== 'object') {
    throw new PgContextError(
      'MISSING_IDENTITY',
      'Authenticated user session is required for PostgreSQL transaction.'
    );
  }

  const userId = cleanActorId(authUser.userId, 'userId');
  if (!userId) {
    throw new PgContextError(
      'MISSING_IDENTITY',
      'Authenticated session missing verified userId.'
    );
  }

  const role = authUser.userRole;
  const targetSalonId = cleanActorId(options?.targetSalonId, 'targetSalonId');

  if (role === 'FOUNDER') {
    return Object.freeze({
      role: 'FOUNDER',
      salonId: null,
      agentId: null,
      userId,
    });
  }

  if (role === 'SALON_OWNER') {
    const allowedSalons = new Set<string>();
    const primarySalon = cleanActorId(authUser.salonId, 'salonId');
    if (primarySalon) allowedSalons.add(primarySalon);
    if (Array.isArray(authUser.allowedSalonIds)) {
      for (const s of authUser.allowedSalonIds) {
        const cleaned = cleanActorId(s, 'allowedSalonIds[]');
        if (cleaned) allowedSalons.add(cleaned);
      }
    }
    if (allowedSalons.size === 0) {
      throw new PgContextError(
        'MISSING_IDENTITY',
        'SALON_OWNER session has no assigned salonId.'
      );
    }

    const resolvedSalonId = targetSalonId || primarySalon || Array.from(allowedSalons)[0];
    if (!allowedSalons.has(resolvedSalonId)) {
      throw new PgContextError(
        'FORBIDDEN_TENANT',
        `SALON_OWNER (${userId}) is not authorized for salon ${resolvedSalonId}.`
      );
    }

    return Object.freeze({
      role: 'SALON_OWNER',
      salonId: resolvedSalonId,
      agentId: null,
      userId,
    });
  }

  if (role === 'AGENT') {
    const agentId = cleanActorId(authUser.agentId, 'agentId');
    if (!agentId) {
      throw new PgContextError(
        'MISSING_IDENTITY',
        'AGENT session missing verified agentId.'
      );
    }
    return Object.freeze({
      role: 'AGENT',
      salonId: null,
      agentId,
      userId,
    });
  }

  throw new PgContextError(
    'INVALID_CONTEXT',
    `Unsupported authenticated role "${String(role)}".`
  );
}

/**
 * Trusted server-side constructor for initial unauthenticated public_code -> salons.id lookup.
 * Sets role = 'PUBLIC_FLOW' with empty salon/agent/user GUCs.
 */
export function createPublicFlowLookupActor(): PgActorContext {
  const ctx: PgActorContext = Object.freeze({
    role: 'PUBLIC_FLOW',
    salonId: null,
    agentId: null,
    userId: null,
  });
  PUBLIC_LOOKUP_CONTEXTS.add(ctx);
  return ctx;
}

/**
 * Trusted server-side constructor for tenant-scoped PUBLIC_FLOW operations after resolving salons.id.
 */
export function createPublicFlowSalonActor(salonId: string): PgActorContext {
  const cleanSalonId = cleanActorId(salonId, 'salonId');
  if (!cleanSalonId) {
    throw new PgContextError(
      'MISSING_IDENTITY',
      'PUBLIC_FLOW salon context requires a non-empty resolved salonId.'
    );
  }
  return Object.freeze({
    role: 'PUBLIC_FLOW',
    salonId: cleanSalonId,
    agentId: null,
    userId: null,
  });
}

async function writePgLocalGucs(
  client: PoolClient,
  normalized: NormalizedPgActorContext
): Promise<void> {
  const scope = ACTIVE_TX_SCOPES.get(client) || emptyPgActorScope();
  const signed = signPgActorContext(normalized, scope);
  await client.query(
    `SELECT
       set_config('app.current_user_role', $1, true),
       set_config('app.current_salon_id', $2, true),
       set_config('app.current_agent_id', $3, true),
       set_config('app.current_user_id', $4, true),
       set_config('app.actor_context_payload', $5, true),
       set_config('app.actor_context_signature', $6, true)`,
    [normalized.role, normalized.salonId, normalized.agentId, normalized.userId, signed.payload, signed.signature]
  );
}

async function setPublicFlowScopedGucs(
  client: PoolClient,
  scope: {
    publicCode?: string | null;
    tokenHash?: string | null;
    bookingId?: string | null;
    clientId?: string | null;
    idempotencyKey?: string | null;
    challengeId?: string | null;
  }
): Promise<void> {
  const activeRole = ACTIVE_TX_ROLES.get(client);
  const actor = ACTIVE_TX_ACTORS.get(client);
  if (activeRole !== 'PUBLIC_FLOW' || !actor || actor.role !== 'PUBLIC_FLOW') {
    throw new PgContextError(
      'PRIVILEGE_ESCALATION',
      'Public-flow scope can only be changed inside a verified PUBLIC_FLOW transaction.'
    );
  }

  const current = ACTIVE_TX_SCOPES.get(client) || emptyPgActorScope();
  const next: PgActorSignedScope = { ...current };
  for (const key of [
    'publicCode',
    'tokenHash',
    'bookingId',
    'clientId',
    'idempotencyKey',
    'challengeId',
  ] as const) {
    if (scope[key] !== undefined) {
      next[key] = cleanActorId(scope[key], key);
    }
  }
  ACTIVE_TX_SCOPES.set(client, next);
  const signed = signPgActorContext(actor, next);
  await client.query(
    `SELECT
       set_config('app.current_public_code', $1, true),
       set_config('app.current_token_hash', $2, true),
       set_config('app.current_booking_id', $3, true),
       set_config('app.current_client_id', $4, true),
       set_config('app.current_idempotency_key', $5, true),
       set_config('app.current_challenge_id', $6, true),
       set_config('app.actor_context_payload', $7, true),
       set_config('app.actor_context_signature', $8, true)`,
    [
      next.publicCode,
      next.tokenHash,
      next.bookingId,
      next.clientId,
      next.idempotencyKey,
      next.challengeId,
      signed.payload,
      signed.signature,
    ]
  );
}

export async function applyPgActorContext(
  client: PoolClient,
  ctx: PgActorContext
): Promise<void> {
  const normalized = validatePgActorContext(ctx);
  const activeRole = ACTIVE_TX_ROLES.get(client);
  if (activeRole && activeRole !== normalized.role) {
    throw new PgContextError(
      'PRIVILEGE_ESCALATION',
      `Cannot switch PostgreSQL transaction role from ${activeRole} to ${normalized.role}.`
    );
  }
  ACTIVE_TX_ACTORS.set(client, normalized);
  if (!ACTIVE_TX_SCOPES.has(client)) ACTIVE_TX_SCOPES.set(client, emptyPgActorScope());
  await writePgLocalGucs(client, normalized);
}

/**
 * Narrows an active PUBLIC_FLOW transaction after resolving salons.id from public_code.
 * Rejects any attempt to invoke from a non-PUBLIC_FLOW transaction or with an empty salonId.
 */
export async function narrowPublicFlowSalonContext(
  client: PoolClient,
  salonId: string
): Promise<void> {
  const activeRole = ACTIVE_TX_ROLES.get(client);
  if (activeRole && activeRole !== 'PUBLIC_FLOW') {
    throw new PgContextError(
      'PRIVILEGE_ESCALATION',
      `narrowPublicFlowSalonContext cannot be called inside a ${activeRole} transaction.`
    );
  }
  const scoped = createPublicFlowSalonActor(salonId);
  const normalized = validatePgActorContext(scoped);
  ACTIVE_TX_ACTORS.set(client, normalized);
  if (!ACTIVE_TX_SCOPES.has(client)) ACTIVE_TX_SCOPES.set(client, emptyPgActorScope());
  await writePgLocalGucs(client, normalized);
}

export async function withPgTransaction<T>(
  ctx: PgActorContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (typeof fn !== 'function') {
    throw new PgContextError('INVALID_CONTEXT', 'withPgTransaction requires a transaction callback.');
  }
  const normalized = validatePgActorContext(ctx);
  const pool = getPgPool();
  if (!pool) {
    throw new Error('PostgreSQL pool unavailable: DATABASE_URL is not configured.');
  }

  const client = await pool.connect();
  let inTx = false;
  try {
    await client.query('BEGIN');
    inTx = true;
    ACTIVE_TX_ROLES.set(client, normalized.role);
    ACTIVE_TX_ACTORS.set(client, normalized);
    ACTIVE_TX_SCOPES.set(client, emptyPgActorScope());
    await writePgLocalGucs(client, normalized);
    const result = await fn(client);
    await client.query('COMMIT');
    inTx = false;
    return result;
  } catch (err) {
    if (inTx) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback errors
      }
      inTx = false;
    }
    throw err;
  } finally {
    ACTIVE_TX_ROLES.delete(client);
    ACTIVE_TX_ACTORS.delete(client);
    ACTIVE_TX_SCOPES.delete(client);
    client.release();
  }
}

export interface PostgresSalonLookupRow {
  id: string;
  publicCode: string;
  salonName: string;
  salonCategory: 'MENS' | 'LADIES';
  ownerAuthPhone: string;
  publicContactPhone: string;
  publicWhatsappPhone?: string;
  timezoneIana: string;
  timezoneOffsetHours: number;
  currencyCode: string;
  currencySymbol: string;
  defaultLang: ClientPreferredLang;
  enabledLangs: ClientPreferredLang[];
  planTier: string;
  monthlyLimit: number;
  billingStatus: string;
  whatsappAddonEnabled: boolean;
  address: string;
  googleMapsUrl: string;
  googleReviewUrl: string;
}

export async function persistPostgresSnapshotMirror(
  params: {
    salonId: string;
    publicCode: string;
    salonName: string;
    ownerName?: string;
    salonCategory?: string;
    ownerAuthPhone: string;
    publicContactPhone: string;
    publicWhatsappPhone?: string;
    timezoneIana: string;
    timezoneOffsetHours?: number;
    currencyCode: string;
    currencySymbol: string;
    defaultLang?: string;
    enabledLangs?: string[];
    planTier: string;
    monthlyLimit: number;
    billingStatus: string;
    address?: string;
    googleMapsUrl?: string;
    googleReviewUrl?: string;
    operatingHours?: Record<string, unknown>;
  },
  actor: PgActorContext,
  options?: { strict?: boolean }
): Promise<void> {
  const normalizedActor = validatePgActorContext(actor);
  if (normalizedActor.role === 'PUBLIC_FLOW') {
    throw new PgContextError(
      'PRIVILEGE_ESCALATION',
      'PUBLIC_FLOW cannot mutate salon settings.'
    );
  }
  if (normalizedActor.role === 'SALON_OWNER' && normalizedActor.salonId !== params.salonId) {
    throw new PgContextError(
      'FORBIDDEN_TENANT',
      `SALON_OWNER (${normalizedActor.salonId}) cannot modify salon ${params.salonId}.`
    );
  }

    const pool = getPgPool();
  if (!pool) {
    throw new Error('PostgreSQL is not configured');
  }

  const packageTier =
    params.planTier === 'STARTER' ||
    params.planTier === 'PRO' ||
    params.planTier === 'PRO++' ||
    params.planTier === 'GROWTH' ||
    params.planTier === 'VIP' ||
    params.planTier === 'CUSTOM'
      ? params.planTier
      : 'PRO++';
  const billingStatus =
    normalizedActor.role === 'FOUNDER'
      ? params.billingStatus === 'ACTIVE' ||
        params.billingStatus === 'PAST_DUE' ||
        params.billingStatus === 'SUSPENDED'
        ? params.billingStatus
        : 'PENDING_ACTIVATION'
      : 'PENDING_ACTIVATION';

  const defaultLang = normalizeClientPreferredLang(params.defaultLang, 'en');
  const normalizedEnabledLangs = normalizeEnabledClientLangs(params.enabledLangs);
  const enabledLangs: ClientPreferredLang[] =
    normalizedEnabledLangs.length > 0 ? normalizedEnabledLangs : ['en', 'roman_ur', 'ur'];

  const operatingHoursJson =
    params.operatingHours && typeof params.operatingHours === 'object'
      ? JSON.stringify(params.operatingHours)
      : null;

  try {
    await withPgTransaction(actor, async (client) => {
      if (normalizedActor.role === 'FOUNDER') {
        await client.query(
          `INSERT INTO salons (
             id, public_code, salon_name, owner_name, whatsapp_phone,
             salon_category, owner_auth_phone, public_contact_phone, public_whatsapp_phone,
             timezone_iana, timezone_offset_hours, currency, currency_code, currency_symbol,
             default_lang, enabled_langs, package_tier, plan_tier, monthly_booking_limit,
             billing_status, whatsapp_addon_enabled, address, google_maps_url, google_review_url,
             operating_hours
           )
           VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, $12, $12, $13,
             $14, $15::text[], $16, $16, $17,
             $18, FALSE, $19, $20, $21,
             COALESCE($22::jsonb, '{}'::jsonb)
           )
           ON CONFLICT (id) DO UPDATE SET
             public_code = COALESCE(salons.public_code, EXCLUDED.public_code),
             salon_name = EXCLUDED.salon_name,
             salon_category = EXCLUDED.salon_category,
             public_contact_phone = EXCLUDED.public_contact_phone,
             public_whatsapp_phone = EXCLUDED.public_whatsapp_phone,
             timezone_iana = EXCLUDED.timezone_iana,
             timezone_offset_hours = EXCLUDED.timezone_offset_hours,
             currency = EXCLUDED.currency,
             currency_code = EXCLUDED.currency_code,
             currency_symbol = EXCLUDED.currency_symbol,
             default_lang = EXCLUDED.default_lang,
             enabled_langs = EXCLUDED.enabled_langs,
             package_tier = EXCLUDED.package_tier,
             plan_tier = EXCLUDED.plan_tier,
             monthly_booking_limit = EXCLUDED.monthly_booking_limit,
             billing_status = EXCLUDED.billing_status,
             address = EXCLUDED.address,
             google_maps_url = EXCLUDED.google_maps_url,
             google_review_url = EXCLUDED.google_review_url,
             operating_hours = CASE
               WHEN $22::jsonb IS NOT NULL THEN $22::jsonb
               ELSE salons.operating_hours
             END,
             updated_at = NOW()`,
          [
            params.salonId,
            params.publicCode,
            params.salonName,
            params.ownerName || 'Salon Owner',
            params.publicContactPhone || params.ownerAuthPhone,
            params.salonCategory === 'LADIES' ? 'LADIES' : 'MENS',
            params.ownerAuthPhone,
            params.publicContactPhone,
            params.publicWhatsappPhone || null,
            params.timezoneIana,
            Number.isFinite(params.timezoneOffsetHours) ? params.timezoneOffsetHours : 5,
            params.currencyCode,
            params.currencySymbol,
            defaultLang,
            enabledLangs,
            packageTier,
            params.monthlyLimit,
            billingStatus,
            params.address || '',
            params.googleMapsUrl || '',
            params.googleReviewUrl || '',
            operatingHoursJson,
          ]
        );
        return;
      }

      if (normalizedActor.role === 'AGENT') {
        await client.query(
          `INSERT INTO salons (
             id, public_code, salon_name, owner_name, whatsapp_phone,
             salon_category, owner_auth_phone, public_contact_phone, public_whatsapp_phone,
             timezone_iana, timezone_offset_hours, currency, currency_code, currency_symbol,
             default_lang, enabled_langs, package_tier, plan_tier, monthly_booking_limit,
             billing_status, whatsapp_addon_enabled, address, google_maps_url, google_review_url,
             assigned_agent_id
           )
           VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, $12, $12, $13,
             $14, $15::text[], $16, $16, $17,
             'PENDING_ACTIVATION', FALSE, $18, $19, $20,
             $21
           )
           ON CONFLICT (id) DO NOTHING`,
          [
            params.salonId,
            params.publicCode,
            params.salonName,
            params.ownerName || 'Salon Owner',
            params.publicContactPhone || params.ownerAuthPhone,
            params.salonCategory === 'LADIES' ? 'LADIES' : 'MENS',
            params.ownerAuthPhone,
            params.publicContactPhone,
            params.publicWhatsappPhone || null,
            params.timezoneIana,
            Number.isFinite(params.timezoneOffsetHours) ? params.timezoneOffsetHours : 5,
            params.currencyCode,
            params.currencySymbol,
            defaultLang,
            enabledLangs,
            'STARTER',
            750,
            params.address || '',
            params.googleMapsUrl || '',
            params.googleReviewUrl || '',
            normalizedActor.agentId,
          ]
        );
        return;
      }

      // SALON_OWNER: Never overwrites billing_status, package_tier, plan_tier, or monthly_booking_limit on UPDATE.
      await client.query(
        `INSERT INTO salons (
           id, public_code, salon_name, owner_name, whatsapp_phone,
           salon_category, owner_auth_phone, public_contact_phone, public_whatsapp_phone,
           timezone_iana, timezone_offset_hours, currency, currency_code, currency_symbol,
           default_lang, enabled_langs, package_tier, plan_tier, monthly_booking_limit,
           billing_status, whatsapp_addon_enabled, address, google_maps_url, google_review_url,
           operating_hours
         )
         VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11, $12, $12, $13,
           $14, $15::text[], $16, $16, $17,
           'PENDING_ACTIVATION', FALSE, $18, $19, $20,
           COALESCE($21::jsonb, '{}'::jsonb)
         )
         ON CONFLICT (id) DO UPDATE SET
           public_code = COALESCE(salons.public_code, EXCLUDED.public_code),
           salon_name = EXCLUDED.salon_name,
           salon_category = EXCLUDED.salon_category,
           public_contact_phone = EXCLUDED.public_contact_phone,
           public_whatsapp_phone = EXCLUDED.public_whatsapp_phone,
           timezone_iana = EXCLUDED.timezone_iana,
           timezone_offset_hours = EXCLUDED.timezone_offset_hours,
           currency = EXCLUDED.currency,
           currency_code = EXCLUDED.currency_code,
           currency_symbol = EXCLUDED.currency_symbol,
           default_lang = EXCLUDED.default_lang,
           enabled_langs = EXCLUDED.enabled_langs,
           address = EXCLUDED.address,
           google_maps_url = EXCLUDED.google_maps_url,
           google_review_url = EXCLUDED.google_review_url,
           operating_hours = CASE
             WHEN $21::jsonb IS NOT NULL THEN $21::jsonb
             ELSE salons.operating_hours
           END,
           updated_at = NOW()`,
        [
          params.salonId,
          params.publicCode,
          params.salonName,
          params.ownerName || 'Salon Owner',
          params.publicContactPhone || params.ownerAuthPhone,
          params.salonCategory === 'LADIES' ? 'LADIES' : 'MENS',
          params.ownerAuthPhone,
          params.publicContactPhone,
          params.publicWhatsappPhone || null,
          params.timezoneIana,
          Number.isFinite(params.timezoneOffsetHours) ? params.timezoneOffsetHours : 5,
          params.currencyCode,
          params.currencySymbol,
          defaultLang,
          enabledLangs,
          'STARTER',
          750,
          params.address || '',
          params.googleMapsUrl || '',
          params.googleReviewUrl || '',
          operatingHoursJson,
        ]
      );
    });
  } catch (err) {
    if (err instanceof PgContextError) {
      throw err;
    }
    console.warn(
      'Postgres salon sync failed (verify migration 003_reconcile_authoritative_schema.sql is applied):',
      err
    );
    if (isProductionEnv() || options?.strict) {
      throw err;
    }
  }
}

export async function syncSalonStylistsInPostgres(
  salonId: string,
  barbers: string[],
  actor: PgActorContext,
  options: {
    activeStylistLimit?: number;
    chairAssignments?: Record<string, string>;
    rename?: { from: string; to: string };
  } = {}
): Promise<void> {
  assertOwnerOrFounderActor(actor, salonId, 'syncSalonStylistsInPostgres');

  const pool = getPgPool();
  if (!pool) {
  throw new Error('PostgreSQL is not configured');
}

  const cleaned = barbers
    .map((b) => (typeof b === 'string' ? b.trim() : ''))
    .filter(Boolean)
    .slice(0, 30);
  // The authenticated owner API rejects an empty roster. Keep this helper
  // tolerant of empty seed/import payloads so existing founder tooling remains compatible.
  if (cleaned.length === 0) return;
  const normalized = cleaned.map((name) => name.toLocaleLowerCase());
  if (new Set(normalized).size !== normalized.length) {
    throw new Error('Stylist names must be unique.');
  }

  await withPgTransaction(actor, async (client) => {
    // Enforce active-stylist caps against the same authoritative PostgreSQL
    // transaction used to save the roster. Downgrades may remove staff while
    // over the new limit, but cannot add further active stylists.
    const salonPlan = await client.query<{ plan_tier: string }>(
      `SELECT plan_tier FROM salons WHERE id = $1 FOR UPDATE`,
      [salonId]
    );
    // The API passes the authenticated salon's tier as a safe fallback for
    // staging seed/import paths where the salons row is not yet materialized.
    const planTier = String(salonPlan.rows[0]?.plan_tier || '').toUpperCase();
    const activeCap = planTier
      ? planTier === 'STARTER' ? 2 : planTier === 'PRO' ? 4 : planTier === 'PRO++' ? 7 : 30
      : Math.max(1, Math.min(30, Number(options.activeStylistLimit || 7)));
    const activeCountResult = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM stylists WHERE salon_id = $1 AND active = TRUE`,
      [salonId]
    );
    const currentActiveCount = Number(activeCountResult.rows[0]?.count || 0);
    if (cleaned.length > activeCap && cleaned.length > currentActiveCount) {
      throw new Error(
        `Your ${planTier === 'PRO' ? 'Growth' : planTier === 'PRO++' ? 'VIP' : planTier === 'STARTER' ? 'Starter' : 'Custom'} package allows ${activeCap} active stylists. Remove an active stylist or upgrade your package to add another.`
      );
    }

    const rename = options.rename;
    if (rename?.from?.trim() && rename?.to?.trim() &&
        rename.from.trim().toLocaleLowerCase() !== rename.to.trim().toLocaleLowerCase()) {
      const oldRes = await client.query<{ id: string }>(
        `SELECT id FROM stylists
         WHERE salon_id = $1 AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
         LIMIT 1 FOR UPDATE`,
        [salonId, rename.from.trim()]
      );
      if (oldRes.rows.length === 0) {
        throw new Error('The stylist being edited could not be found. Refresh the roster and try again.');
      }
      const duplicateRes = await client.query<{ id: string }>(
        `SELECT id FROM stylists
         WHERE salon_id = $1 AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
         LIMIT 1 FOR UPDATE`,
        [salonId, rename.to.trim()]
      );
      if (duplicateRes.rows.some((row) => row.id !== oldRes.rows[0].id)) {
        throw new Error('A stylist with this name already exists.');
      }
      const chairLabel = String(options.chairAssignments?.[rename.to] || '').trim();
      await client.query(
        `UPDATE stylists
            SET name = $3,
                chair_label = CASE WHEN $4 <> '' THEN $4 ELSE chair_label END,
                active = TRUE
          WHERE salon_id = $1 AND id = $2`,
        [salonId, oldRes.rows[0].id, rename.to.trim(), chairLabel]
      );
    }

    const existingChairRes = await client.query<{ chair_label: string }>(
      `SELECT chair_label FROM stylists WHERE salon_id = $1 AND active = TRUE`,
      [salonId]
    );
    const usedChairLabels = new Set(
      existingChairRes.rows
        .map((r) => String(r.chair_label || '').trim().toLowerCase())
        .filter(Boolean)
    );
    for (const val of Object.values(options.chairAssignments || {})) {
      const cleanedLabel = String(val || '').trim().toLowerCase();
      if (cleanedLabel) usedChairLabels.add(cleanedLabel);
    }
    const nextDefaultChairLabel = (): string => {
      let n = 1;
      while (usedChairLabels.has(`chair ${n}`)) {
        n += 1;
      }
      const label = `Chair ${n}`;
      usedChairLabels.add(label.toLowerCase());
      return label;
    };

    for (const name of cleaned) {
      const chairLabel = String(options.chairAssignments?.[name] || '').trim();
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM stylists
         WHERE salon_id = $1 AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
         LIMIT 1 FOR UPDATE`,
        [salonId, name]
      );
      if (existing.rows[0]?.id) {
        await client.query(
          `UPDATE stylists
              SET name = $3,
                  chair_label = CASE WHEN $4 <> '' THEN $4 ELSE chair_label END,
                  active = TRUE
            WHERE salon_id = $1 AND id = $2`,
          [salonId, existing.rows[0].id, name, chairLabel]
        );
      } else {
        const assignedLabel = chairLabel || nextDefaultChairLabel();
        await client.query(
          `INSERT INTO stylists (salon_id, name, chair_label, active)
           VALUES ($1, $2, $3, TRUE)`,
          [salonId, name, assignedLabel]
        );
      }
    }

    // Deactivate missing staff, but retain their rows so historical bookings,
    // service links, and audit records remain intact.
    await client.query(
      `UPDATE stylists
          SET active = FALSE
        WHERE salon_id = $1
          AND active = TRUE
          AND LOWER(BTRIM(name)) <> ALL($2::text[])`,
      [salonId, normalized]
    );
  });
}


export async function listActiveSalonStylistsInPostgres(
  salonId: string,
  actor: PgActorContext
): Promise<string[]> {
  assertOwnerOrFounderActor(
    actor,
    salonId,
    'listActiveSalonStylistsInPostgres'
  );

  const pool = getPgPool();
  if (!pool) {
    throw new Error('PostgreSQL is not configured');
  }

  return withPgTransaction(actor, async (client) => {
    const result = await client.query<{ name: string }>(
      `SELECT name
         FROM stylists
        WHERE salon_id = $1
          AND active = TRUE
        ORDER BY created_at ASC`,
      [salonId]
    );

    return result.rows.map((row) => row.name);
  });
}

export interface PgSalonStylistRecord {
  id: string;
  name: string;
  chairLabel: string;
}

export async function listActiveSalonStylistRecordsInPostgres(
  salonId: string,
  actor: PgActorContext
): Promise<PgSalonStylistRecord[]> {
  assertOwnerOrFounderActor(
    actor,
    salonId,
    'listActiveSalonStylistRecordsInPostgres'
  );

  const pool = getPgPool();
  if (!pool) {
    throw new Error('PostgreSQL is not configured');
  }

  return withPgTransaction(actor, async (client) => {
    const result = await client.query<PgSalonStylistRecord>(
  `SELECT id::text AS id, name, chair_label AS "chairLabel"
     FROM stylists
    WHERE salon_id = $1
      AND active = TRUE
    ORDER BY created_at ASC`,
  [salonId]
);

    return result.rows;
  });
}

export async function findSalonByPublicCodeInPostgres(
  publicCode: string
): Promise<PostgresSalonLookupRow | null> {
  const cleanCode = typeof publicCode === 'string' ? publicCode.trim() : '';
  if (!cleanCode || !cleanCode.startsWith('wc_')) return null;

  const pool = getPgPool();
  if (!pool) return null;
  try {
    return await withPgTransaction(createPublicFlowLookupActor(), async (client) => {
      await setPublicFlowScopedGucs(client, { publicCode: cleanCode });
      const res = await client.query<{
        id: string;
        public_code: string;
        salon_name: string;
        salon_category: string | null;
        owner_auth_phone: string;
        public_contact_phone: string;
        public_whatsapp_phone: string | null;
        timezone_iana: string | null;
        timezone_offset_hours: string | number | null;
        currency_code: string | null;
        currency_symbol: string | null;
        default_lang: string | null;
        enabled_langs: string[] | null;
        plan_tier: string | null;
        monthly_booking_limit: number | null;
        billing_status: string | null;
        whatsapp_addon_enabled: boolean | null;
        address: string | null;
        google_maps_url: string | null;
        google_review_url: string | null;
      }>(
        `SELECT id, public_code, salon_name, salon_category, owner_auth_phone, public_contact_phone,
                public_whatsapp_phone, timezone_iana, timezone_offset_hours, currency_code, currency_symbol,
                default_lang, enabled_langs, plan_tier, monthly_booking_limit, billing_status,
                whatsapp_addon_enabled, address, google_maps_url, google_review_url
         FROM salons
         WHERE public_code = $1
         LIMIT 1`,
        [cleanCode]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      const defaultLang = normalizeClientPreferredLang(row.default_lang, 'en');
      const enabledLangs = Array.isArray(row.enabled_langs)
        ? normalizeEnabledClientLangs(row.enabled_langs)
        : (['en', 'roman_ur', 'ur'] as ClientPreferredLang[]);
      return {
        id: row.id,
        publicCode: row.public_code,
        salonName: row.salon_name,
        salonCategory: row.salon_category === 'LADIES' ? 'LADIES' : 'MENS',
        ownerAuthPhone: row.owner_auth_phone,
        publicContactPhone: row.public_contact_phone,
        publicWhatsappPhone: row.public_whatsapp_phone || undefined,
        timezoneIana: row.timezone_iana || 'Asia/Karachi',
        timezoneOffsetHours: Number(row.timezone_offset_hours ?? 5),
        currencyCode: row.currency_code || 'PKR',
        currencySymbol: row.currency_symbol || 'PKR ',
        defaultLang,
        enabledLangs,
        planTier: row.plan_tier || 'PRO++',
        monthlyLimit: Number(row.monthly_booking_limit ?? 3000),
        billingStatus: row.billing_status || 'ACTIVE',
        whatsappAddonEnabled: Boolean(row.whatsapp_addon_enabled),
        address: row.address || '',
        googleMapsUrl: row.google_maps_url || '',
        googleReviewUrl: row.google_review_url || '',
      };
    });
  } catch (err) {
    if (err instanceof PgContextError) {
      throw err;
    }
    console.warn('Postgres public_code lookup failed:', err);
    throw err;
  }
}

export async function recordBookingInPostgres(params: {
  salonPublicCode: string;
  bookingRef: string;
  clientName: string;
  clientPhoneE164: string;
  preferredLang: string;
  stylistName: string;
  servicesSnapshot: unknown;
  totalPrice: number;
  totalDurationMins: number;
  startsAtIso: string;
  endsAtIso: string;
  source: string;
  idempotencyKey?: string;
  proofHash: string;
  billingMonth: string;
  monthlyLimit: number;
  accessTokenHash: string;
  accessTokenExpiresAtIso: string;
}): Promise<{ ok: true; clientId?: string } | { ok: false; code: 'OVERLAP' | 'DB_UNAVAILABLE'; error: string }> {
  const cleanCode = typeof params.salonPublicCode === 'string' ? params.salonPublicCode.trim() : '';
  if (!cleanCode || !cleanCode.startsWith('wc_')) {
    return {
      ok: false,
      code: 'DB_UNAVAILABLE',
      error: 'Valid salon public booking code is required.',
    };
  }

  const pool = getPgPool();
  if (!pool) {
    if (isProductionEnv()) {
      return {
        ok: false,
        code: 'DB_UNAVAILABLE',
        error: 'Database is not configured. Booking cannot be confirmed without persistent storage.',
      };
    }
    return { ok: true };
  }

  try {
    return await withPgTransaction(createPublicFlowLookupActor(), async (client) => {
      await setPublicFlowScopedGucs(client, { publicCode: cleanCode });
      const salonRes = await client.query<{ id: string }>(
        'SELECT id FROM salons WHERE public_code = $1 LIMIT 1',
        [cleanCode]
      );
      if (salonRes.rows.length === 0) {
        return {
          ok: false as const,
          code: 'DB_UNAVAILABLE' as const,
          error: 'Salon booking record could not be verified in database.',
        };
      }
      const salonId = salonRes.rows[0].id;

      // Narrow transaction RLS context to the resolved salon_id (salons.id TEXT)
      await narrowPublicFlowSalonContext(client, salonId);

      const bookingUuid = crypto.randomUUID();
      await setPublicFlowScopedGucs(client, {
        tokenHash: params.accessTokenHash,
        bookingId: bookingUuid,
        idempotencyKey: params.idempotencyKey || '',
      });

      if (params.idempotencyKey) {
        const dup = await client.query<{ id: string }>(
          `SELECT id FROM bookings WHERE salon_id = $1 AND idempotency_key = $2 LIMIT 1`,
          [salonId, params.idempotencyKey]
        );
        if (dup.rows.length > 0) {
          const existing = await client.query<{ client_id: string }>(
            `SELECT client_id FROM bookings WHERE id = $1 AND salon_id = $2 LIMIT 1`,
            [dup.rows[0].id, salonId]
          );
          return { ok: true as const, clientId: existing.rows[0]?.client_id };
        }
      }

      const generatedClientId = `cli-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      const cliRes = await client.query<{ id: string }>(
        `SELECT upsert_public_booking_client($1, $2, $3, $4, $5) AS id`,
        [
          salonId,
          generatedClientId,
          params.clientName,
          params.clientPhoneE164,
          params.preferredLang,
        ]
      );
      const clientId = cliRes.rows[0].id;
      await setPublicFlowScopedGucs(client, { clientId });

      const styRes = await client.query<{ id: string }>(
        `SELECT id
         FROM stylists
         WHERE salon_id = $1
           AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
           AND active = TRUE
         LIMIT 1`,
        [salonId, params.stylistName]
      );
      if (styRes.rows.length === 0) {
        return {
          ok: false as const,
          code: 'OVERLAP' as const,
          error: 'Selected stylist is not available for booking at this salon.',
        };
      }
      const stylistUuid=styRes.rows[0].id;
      const leaveConflict=await client.query<{id:string}>(`SELECT id FROM stylist_leaves WHERE salon_id=$1 AND stylist_id=$2::uuid AND lock_type='LEAVE' AND starts_at<$4::timestamptz AND ends_at>$3::timestamptz LIMIT 1`,[salonId,stylistUuid,params.startsAtIso,params.endsAtIso]);
      if(leaveConflict.rows.length)return {ok:false as const,code:'OVERLAP' as const,error:'The selected stylist is on leave during this time. Please choose another stylist or time.'};
      const bkRes = await client.query<{ id: string }>(
        `INSERT INTO bookings (
           id, salon_id, client_id, stylist_id, booking_ref, services_snapshot,
           total_price, total_duration_mins, starts_at, ends_at,
           status, source, idempotency_key, proof_hash
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::timestamptz, $10::timestamptz, 'CONFIRMED', $11, $12, $13)
         RETURNING id`,
        [
          bookingUuid,
          salonId,
          clientId,
          stylistUuid,
          params.bookingRef,
          JSON.stringify(params.servicesSnapshot),
          params.totalPrice,
          params.totalDurationMins,
          params.startsAtIso,
          params.endsAtIso,
          params.source,
          params.idempotencyKey || null,
          params.proofHash,
        ]
      );
      const committedBookingUuid = bkRes.rows[0].id;

      await client.query(
        `INSERT INTO booking_access_tokens (token_hash, booking_id, salon_id, expires_at)
         VALUES ($1, $2, $3, $4::timestamptz)`,
        [params.accessTokenHash, committedBookingUuid, salonId, params.accessTokenExpiresAtIso]
      );

      await client.query(
        `SELECT increment_salon_monthly_booking_usage($1, $2, $3) AS billable_bookings`,
        [salonId, committedBookingUuid, params.billingMonth]
      );

      await client.query(
        `INSERT INTO booking_audit_log (salon_id, booking_id, actor_type, action, new_state)
         VALUES ($1, $2, 'CUSTOMER', 'CREATED', $3::jsonb)`,
        [
          salonId,
          committedBookingUuid,
          JSON.stringify({ startsAt: params.startsAtIso, stylist: params.stylistName }),
        ]
      );

      return { ok: true as const, clientId };
    });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23P01') {
      return {
        ok: false,
        code: 'OVERLAP',
        error: 'That stylist was just booked for this time slot. Please choose another open slot.',
      };
    }
    if (pgErr?.code === 'P0002') {
      return {
        ok: false,
        code: 'DB_UNAVAILABLE',
        error: 'This salon has reached its monthly online booking capacity. Please contact the salon directly.',
      };
    }
    console.error('Postgres booking commit failed (fail-closed):', err);
    return {
      ok: false,
      code: 'DB_UNAVAILABLE',
      error: 'Could not commit booking cleanly to database. Please retry.',
    };
  }
}

// =============================================================================
// Phase 0C — PostgreSQL-Authoritative Booking Lifecycle & Availability
// =============================================================================

export type PgBookingStatus = 'CONFIRMED' | 'IN_CHAIR' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW';

export interface PgBookingRecord {
  id: string;
  salonId: string;
  salonPublicCode: string;
  salonName: string;
  publicContactPhone: string;
  publicWhatsappPhone?: string;
  whatsappPhone: string;
  timezoneOffsetHours: number;
  currencySymbol: string;
  defaultLang: string;
  address: string;
  googleMapsUrl: string;
  googleReviewUrl: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  preferredLanguage: string | null;
  stylistId: string;
  stylistName: string;
  bookingRef: string;
  servicesSnapshot: Array<{ id?: string; name: string; price?: number; durationMins?: number }>;
  totalPrice: number;
  totalDurationMins: number;
  startsAtIso: string;
  endsAtIso: string;
  status: PgBookingStatus;
  source: string;
  dealId: string | null;
  idempotencyKey?: string;
  proofHash: string;
  completedAtIso: string | null;
  createdAtIso: string;
}

export interface PgAvailabilitySnapshot {
  salonId: string;
  publicCode: string;
  timezoneOffsetHours: number;
  operatingHours: Record<string, unknown> | null;
  stylists: Array<{ id: string; name: string; chairLabel: string; active: boolean }>;
  services: Array<{
    id: string;
    name: string;
    price: number;
    durationMins: number;
    bufferAfterMins: number;
    active: boolean;
    eligibleStylists: string[];
  }>;
  bookings: Array<{
    id: string;
    bookingRef: string;
    stylistId: string;
    stylistName: string;
    startsAtIso: string;
    endsAtIso: string;
    status: PgBookingStatus;
    totalDurationMins: number;
  }>;
  leaves: Array<{
    id: string;
    stylistId: string;
    stylistName: string;
    lockType: string;
    startsAtIso: string;
    endsAtIso: string;
    reason: string;
  }>;
}

export interface PgClientVisitRecord {
  id: string;
  salonId: string;
  name: string;
  phone: string;
  preferredLanguage: string | null;
  birthDate: string;
  lastCompletedVisitAt: string | null;
  totalVisits: number;
}

export interface PgBookingAuditRow {
  id: string;
  salonId: string;
  bookingId: string;
  actorType: 'CUSTOMER' | 'OWNER' | 'SYSTEM';
  action: 'CREATED' | 'RESCHEDULED' | 'CANCELED' | 'IN_CHAIR' | 'COMPLETED' | 'NO_SHOW';
  note: string;
  createdAt: string;
}

export type SlotResolverFn = (
  snapshot: PgAvailabilitySnapshot,
  currentBooking: PgBookingRecord
) =>
  | {
      ok: true;
      startUtcIso: string;
      endUtcIso: string;
      formattedTime: string;
      barberName: string;
      durationMins: number;
    }
  | { ok: false; statusCode: number; error: string };

export function parseBookingAccessTokenPublicCode(rawToken: string): string | null {
  const clean = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!clean.startsWith('wcbt_')) return null;
  const dotIdx = clean.indexOf('.');
  if (dotIdx <= 5) return null;
  const encodedCode = clean.slice(5, dotIdx);
  const secretPart = clean.slice(dotIdx + 1);
  if (secretPart.length < 16) return null;
  try {
    const decoded = Buffer.from(encodedCode, 'base64url').toString('utf8').trim();
    if (!/^wc_[a-zA-Z0-9_-]{4,64}$/.test(decoded)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function hashAccessToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

function assertOwnerOrFounderActor(
  actor: PgActorContext,
  salonId: string,
  operation: string
): NormalizedPgActorContext {
  const normalized = validatePgActorContext(actor);
  if (normalized.role !== 'FOUNDER' && normalized.role !== 'SALON_OWNER') {
    throw new PgContextError(
      'PRIVILEGE_ESCALATION',
      `${normalized.role} is not authorized to perform ${operation}.`
    );
  }
  if (normalized.role === 'SALON_OWNER' && normalized.salonId !== salonId) {
    throw new PgContextError(
      'FORBIDDEN_TENANT',
      `SALON_OWNER (${normalized.salonId}) cannot access salon ${salonId} during ${operation}.`
    );
  }
  return normalized;
}

function assertAvailabilityActor(
  actor: PgActorContext,
  salonId: string
): NormalizedPgActorContext {
  const normalized = validatePgActorContext(actor);
  if (normalized.role === 'AGENT') {
    throw new PgContextError(
      'PRIVILEGE_ESCALATION',
      'AGENT cannot query public booking availability directly.'
    );
  }
  if (
    (normalized.role === 'SALON_OWNER' || normalized.role === 'PUBLIC_FLOW') &&
    normalized.salonId !== salonId
  ) {
    throw new PgContextError(
      'FORBIDDEN_TENANT',
      `${normalized.role} (${normalized.salonId}) cannot read availability for salon ${salonId}.`
    );
  }
  return normalized;
}

interface RawJoinedBookingRow {
  id: string;
  salon_id: string;
  salon_public_code: string | null;
  salon_name: string;
  public_contact_phone: string | null;
  public_whatsapp_phone: string | null;
  whatsapp_phone: string;
  timezone_offset_hours: string | number | null;
  currency_symbol: string | null;
  default_lang: string | null;
  address: string | null;
  google_maps_url: string | null;
  google_review_url: string | null;
  client_id: string;
  client_name: string;
  client_phone: string;
  preferred_language: string | null;
  stylist_id: string;
  stylist_name: string;
  booking_ref: string;
  services_snapshot: unknown;
  total_price: number;
  total_duration_mins: number;
  starts_at: string | Date;
  ends_at: string | Date;
  status: PgBookingStatus;
  source: string;
  deal_id: string | null;
  idempotency_key: string | null;
  proof_hash: string;
  completed_at: string | Date | null;
  created_at: string | Date;
}

function toIsoString(val: string | Date | null | undefined): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  const parsed = new Date(val);
  return Number.isNaN(parsed.getTime()) ? String(val) : parsed.toISOString();
}

function mapRawBookingRow(row: RawJoinedBookingRow): PgBookingRecord {
  const snapshot = Array.isArray(row.services_snapshot)
    ? (row.services_snapshot as Array<{
        id?: string;
        name: string;
        price?: number;
        durationMins?: number;
      }>)
    : [];
  return {
    id: row.id,
    salonId: row.salon_id,
    salonPublicCode: row.salon_public_code || '',
    salonName: row.salon_name,
    publicContactPhone: row.public_contact_phone || row.whatsapp_phone || '',
    publicWhatsappPhone: row.public_whatsapp_phone || undefined,
    whatsappPhone: row.whatsapp_phone || '',
    timezoneOffsetHours: Number(row.timezone_offset_hours ?? 5),
    currencySymbol: row.currency_symbol || 'PKR ',
    defaultLang: normalizeClientPreferredLang(row.default_lang, 'en'),
    address: row.address || '',
    googleMapsUrl: row.google_maps_url || '',
    googleReviewUrl: row.google_review_url || '',
    clientId: row.client_id,
    clientName: row.client_name,
    clientPhone: row.client_phone,
    preferredLanguage: row.preferred_language
      ? normalizeClientPreferredLang(row.preferred_language, 'en')
      : null,
    stylistId: row.stylist_id,
    stylistName: row.stylist_name,
    bookingRef: row.booking_ref,
    servicesSnapshot: snapshot,
    totalPrice: Number(row.total_price ?? 0),
    totalDurationMins: Number(row.total_duration_mins ?? 35),
    startsAtIso: toIsoString(row.starts_at),
    endsAtIso: toIsoString(row.ends_at),
    status: row.status,
    source: row.source,
    dealId: row.deal_id,
    idempotencyKey: row.idempotency_key || undefined,
    proofHash: row.proof_hash,
    completedAtIso: row.completed_at ? toIsoString(row.completed_at) : null,
    createdAtIso: toIsoString(row.created_at),
  };
}

const JOINED_BOOKING_SELECT = `
  SELECT b.id, b.salon_id, s.public_code AS salon_public_code, s.salon_name,
         s.public_contact_phone, s.public_whatsapp_phone, s.whatsapp_phone,
         s.timezone_offset_hours, s.currency_symbol, s.default_lang,
         s.address, s.google_maps_url, s.google_review_url,
         b.client_id, c.name AS client_name, COALESCE(NULLIF(c.phone_e164, ''), c.phone) AS client_phone,
         COALESCE(NULLIF(c.preferred_lang, ''), c.preferred_language) AS preferred_language,
         b.stylist_id, st.name AS stylist_name, b.booking_ref,
         b.services_snapshot, b.total_price, b.total_duration_mins,
         b.starts_at, b.ends_at, b.status, b.source, b.deal_id,
         b.idempotency_key, b.proof_hash, b.completed_at, b.created_at
  FROM bookings b
  JOIN salons s ON s.id = b.salon_id
  JOIN clients c ON c.id = b.client_id
  JOIN stylists st ON st.id = b.stylist_id
`;

async function queryAvailabilitySnapshotWithClient(
  client: PoolClient,
  params: {
    salonId: string;
    windowStartIso: string;
    windowEndIso: string;
    excludeBookingId?: string;
  }
): Promise<PgAvailabilitySnapshot | null> {
  const salonRes = await client.query<{
    id: string;
    public_code: string | null;
    timezone_offset_hours: string | number | null;
    operating_hours: Record<string, unknown> | null;
  }>(
    `SELECT id, public_code, timezone_offset_hours, operating_hours
     FROM salons
     WHERE id = $1
     LIMIT 1`,
    [params.salonId]
  );
  if (salonRes.rows.length === 0) return null;
  const salonRow = salonRes.rows[0];

  const stylistsRes = await client.query<{
    id: string;
    name: string;
    chair_label: string;
    active: boolean;
  }>(
    `SELECT id, name, chair_label, active
     FROM stylists
     WHERE salon_id = $1
     ORDER BY created_at ASC`,
    [params.salonId]
  );

  const servicesRes = await client.query<{
    id: string;
    name: string;
    price: number;
    duration_mins: number;
    buffer_after_mins: number;
    active: boolean;
    eligible_stylists: string[] | null;
  }>(
    `SELECT sv.id, sv.name, sv.price, sv.duration_mins, sv.buffer_after_mins, sv.active,
            COALESCE(
              array_agg(st.name) FILTER (WHERE st.name IS NOT NULL),
              ARRAY[]::text[]
            ) AS eligible_stylists
     FROM services sv
     LEFT JOIN service_stylists ss ON ss.service_id = sv.id
     LEFT JOIN stylists st ON st.id = ss.stylist_id AND st.active = TRUE
     WHERE sv.salon_id = $1
     GROUP BY sv.id, sv.name, sv.price, sv.duration_mins, sv.buffer_after_mins, sv.active`,
    [params.salonId]
  );

  const isPublicFlow = ACTIVE_TX_ROLES.get(client) === 'PUBLIC_FLOW';
  let availabilityBookings: PgAvailabilitySnapshot['bookings'];
  if (isPublicFlow) {
    const busyRes = await client.query<{
      stylist_id: string;
      stylist_name: string;
      starts_at: string | Date;
      ends_at: string | Date;
      status: PgBookingStatus;
      total_duration_mins: number;
    }>(
      `SELECT stylist_id, stylist_name, starts_at, ends_at, status, total_duration_mins
       FROM get_public_stylist_busy_blocks($1, $2::timestamptz, $3::timestamptz, $4)`,
      [
        params.salonId,
        params.windowStartIso,
        params.windowEndIso,
        params.excludeBookingId || null,
      ]
    );
    availabilityBookings = busyRes.rows.map((r) => ({
      id: '',
      bookingRef: '',
      stylistId: r.stylist_id,
      stylistName: r.stylist_name,
      startsAtIso: toIsoString(r.starts_at),
      endsAtIso: toIsoString(r.ends_at),
      status: r.status,
      totalDurationMins: Number(r.total_duration_mins ?? 35),
    }));
  } else {
    const bookingsRes = await client.query<{
      id: string;
      booking_ref: string;
      stylist_id: string;
      stylist_name: string;
      starts_at: string | Date;
      ends_at: string | Date;
      status: PgBookingStatus;
      total_duration_mins: number;
    }>(
      `SELECT b.id, b.booking_ref, b.stylist_id, st.name AS stylist_name,
              b.starts_at, b.ends_at, b.status, b.total_duration_mins
       FROM bookings b
       JOIN stylists st ON st.id = b.stylist_id
       WHERE b.salon_id = $1
         AND b.status IN ('CONFIRMED', 'IN_CHAIR')
         AND b.ends_at > $2::timestamptz
         AND b.starts_at < $3::timestamptz
         AND ($4::text IS NULL OR (b.id::text <> $4 AND b.booking_ref <> $4))
       ORDER BY b.starts_at ASC`,
      [
        params.salonId,
        params.windowStartIso,
        params.windowEndIso,
        params.excludeBookingId || null,
      ]
    );
    availabilityBookings = bookingsRes.rows.map((r) => ({
      id: r.id,
      bookingRef: r.booking_ref,
      stylistId: r.stylist_id,
      stylistName: r.stylist_name,
      startsAtIso: toIsoString(r.starts_at),
      endsAtIso: toIsoString(r.ends_at),
      status: r.status,
      totalDurationMins: Number(r.total_duration_mins ?? 35),
    }));
  }

  const leavesRes = await client.query<{
    id: string;
    stylist_id: string;
    stylist_name: string;
    lock_type: string;
    starts_at: string | Date;
    ends_at: string | Date;
    reason: string;
  }>(
    `SELECT sl.id, sl.stylist_id, st.name AS stylist_name,
            sl.lock_type, sl.starts_at, sl.ends_at, sl.reason
     FROM stylist_leaves sl
     JOIN stylists st ON st.id = sl.stylist_id
     WHERE sl.salon_id = $1
       AND sl.ends_at > $2::timestamptz
       AND sl.starts_at < $3::timestamptz`,
    [params.salonId, params.windowStartIso, params.windowEndIso]
  );

  return {
    salonId: salonRow.id,
    publicCode: salonRow.public_code || '',
    timezoneOffsetHours: Number(salonRow.timezone_offset_hours ?? 5),
    operatingHours:
      salonRow.operating_hours &&
      typeof salonRow.operating_hours === 'object' &&
      Object.keys(salonRow.operating_hours).length > 0
        ? salonRow.operating_hours
        : null,
    stylists: stylistsRes.rows.map((r) => ({
      id: r.id,
      name: r.name,
      chairLabel: r.chair_label,
      active: Boolean(r.active),
    })),
    services: servicesRes.rows.map((r) => ({
      id: r.id,
      name: r.name,
      price: Number(r.price ?? 0),
      durationMins: Number(r.duration_mins ?? 35),
      bufferAfterMins: Number(r.buffer_after_mins ?? 0),
      active: Boolean(r.active),
      eligibleStylists: Array.isArray(r.eligible_stylists) ? r.eligible_stylists : [],
    })),
    bookings: availabilityBookings,
    leaves: leavesRes.rows.map((r) => ({
      id: r.id,
      stylistId: r.stylist_id,
      stylistName: r.stylist_name,
      lockType: r.lock_type,
      startsAtIso: toIsoString(r.starts_at),
      endsAtIso: toIsoString(r.ends_at),
      reason: r.reason || '',
    })),
  };
}

export async function fetchAvailabilitySnapshotFromPostgres(
  params: {
    salonId: string;
    windowStartIso: string;
    windowEndIso: string;
    excludeBookingId?: string;
  },
  actor: PgActorContext
): Promise<PgAvailabilitySnapshot | null> {
  assertAvailabilityActor(actor, params.salonId);
  const pool = getPgPool();
  if (!pool) {
    if (isProductionEnv()) {
      throw new Error('PostgreSQL pool unavailable for availability query.');
    }
    return null;
  }

  return await withPgTransaction(actor, async (client) => {
    return await queryAvailabilitySnapshotWithClient(client, params);
  });
}

export async function getBookingByAccessTokenFromPostgres(
  rawToken: string
): Promise<PgBookingRecord | null> {
  const publicCode = parseBookingAccessTokenPublicCode(rawToken);
  if (!publicCode) return null;

  const pool = getPgPool();
  if (!pool) {
    if (isProductionEnv()) {
      throw new Error('PostgreSQL pool unavailable for booking lookup.');
    }
    return null;
  }

  const tokenHash = hashAccessToken(rawToken);
  return await withPgTransaction(createPublicFlowLookupActor(), async (client) => {
    await setPublicFlowScopedGucs(client, { publicCode });
    const salonRes = await client.query<{ id: string }>(
      'SELECT id FROM salons WHERE public_code = $1 LIMIT 1',
      [publicCode]
    );
    if (salonRes.rows.length === 0) return null;
    const salonId = salonRes.rows[0].id;

    await narrowPublicFlowSalonContext(client, salonId);
    await setPublicFlowScopedGucs(client, { tokenHash });

    const res = await client.query<
      RawJoinedBookingRow & { revoked_at: string | Date | null; expires_at: string | Date }
    >(
      `SELECT bat.revoked_at, bat.expires_at,
              b.id, b.salon_id, s.public_code AS salon_public_code, s.salon_name,
              s.public_contact_phone, s.public_whatsapp_phone, s.whatsapp_phone,
              s.timezone_offset_hours, s.currency_symbol, s.default_lang,
              s.address, s.google_maps_url, s.google_review_url,
              b.client_id, c.name AS client_name, COALESCE(NULLIF(c.phone_e164, ''), c.phone) AS client_phone,
              COALESCE(NULLIF(c.preferred_lang, ''), c.preferred_language) AS preferred_language,
              b.stylist_id, st.name AS stylist_name, b.booking_ref,
              b.services_snapshot, b.total_price, b.total_duration_mins,
              b.starts_at, b.ends_at, b.status, b.source, b.deal_id,
              b.idempotency_key, b.proof_hash, b.completed_at, b.created_at
       FROM booking_access_tokens bat
       JOIN bookings b ON b.id = bat.booking_id AND b.salon_id = bat.salon_id
       JOIN salons s ON s.id = b.salon_id
       JOIN clients c ON c.id = b.client_id
       JOIN stylists st ON st.id = b.stylist_id
       WHERE bat.token_hash = $1 AND bat.salon_id = $2
       LIMIT 1`,
      [tokenHash, salonId]
    );
    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    if (row.revoked_at || new Date(row.expires_at).getTime() < Date.now()) {
      return null;
    }
    return mapRawBookingRow(row);
  });
}

export async function rescheduleBookingByAccessTokenInPostgres(params: {
  rawToken: string;
  appointmentDate: string;
  windowStartIso: string;
  windowEndIso: string;
  resolveSlot: SlotResolverFn;
}): Promise<
  | { ok: true; booking: PgBookingRecord; oldSummary: string; newSummary: string }
  | { ok: false; statusCode: number; error: string }
> {
  const publicCode = parseBookingAccessTokenPublicCode(params.rawToken);
  if (!publicCode) {
    return {
      ok: false,
      statusCode: 404,
      error: 'This booking management link has expired or been revoked.',
    };
  }

  const pool = getPgPool();
  if (!pool) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Database is not configured. Booking cannot be rescheduled without persistent storage.',
    };
  }

  const tokenHash = hashAccessToken(params.rawToken);
  try {
    return await withPgTransaction(createPublicFlowLookupActor(), async (client) => {
      await setPublicFlowScopedGucs(client, { publicCode });
      const salonRes = await client.query<{ id: string }>(
        'SELECT id FROM salons WHERE public_code = $1 LIMIT 1',
        [publicCode]
      );
      if (salonRes.rows.length === 0) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'This booking management link has expired or been revoked.',
        };
      }
      const salonId = salonRes.rows[0].id;

      await narrowPublicFlowSalonContext(client, salonId);
      await setPublicFlowScopedGucs(client, { tokenHash });

      const lockRes = await client.query<
        RawJoinedBookingRow & {
          token_id: string;
          revoked_at: string | Date | null;
          expires_at: string | Date;
        }
      >(
        `SELECT bat.id AS token_id, bat.revoked_at, bat.expires_at,
                b.id, b.salon_id, s.public_code AS salon_public_code, s.salon_name,
                s.public_contact_phone, s.public_whatsapp_phone, s.whatsapp_phone,
                s.timezone_offset_hours, s.currency_symbol, s.default_lang,
                s.address, s.google_maps_url, s.google_review_url,
                b.client_id, c.name AS client_name, COALESCE(NULLIF(c.phone_e164, ''), c.phone) AS client_phone,
                COALESCE(NULLIF(c.preferred_lang, ''), c.preferred_language) AS preferred_language,
                b.stylist_id, st.name AS stylist_name, b.booking_ref,
                b.services_snapshot, b.total_price, b.total_duration_mins,
                b.starts_at, b.ends_at, b.status, b.source, b.deal_id,
                b.idempotency_key, b.proof_hash, b.completed_at, b.created_at
         FROM booking_access_tokens bat
         JOIN bookings b ON b.id = bat.booking_id AND b.salon_id = bat.salon_id
         JOIN salons s ON s.id = b.salon_id
         JOIN clients c ON c.id = b.client_id
         JOIN stylists st ON st.id = b.stylist_id
         WHERE bat.token_hash = $1 AND bat.salon_id = $2
         FOR UPDATE OF b, bat`,
        [tokenHash, salonId]
      );
      if (lockRes.rows.length === 0) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'This booking management link has expired or been revoked.',
        };
      }
      const row = lockRes.rows[0];
      if (row.revoked_at || new Date(row.expires_at).getTime() < Date.now()) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'This booking management link has expired or been revoked.',
        };
      }
      if (row.status === 'COMPLETED' || row.status === 'CANCELED' || row.status === 'NO_SHOW') {
        return {
          ok: false as const,
          statusCode: 409,
          error: 'Completed or canceled bookings cannot be rescheduled.',
        };
      }

      const currentBooking = mapRawBookingRow(row);
      const snapshot = await queryAvailabilitySnapshotWithClient(client, {
        salonId,
        windowStartIso: params.windowStartIso,
        windowEndIso: params.windowEndIso,
        excludeBookingId: currentBooking.id,
      });
      if (!snapshot) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'Salon configuration not found.',
        };
      }

      const slotChoice = params.resolveSlot(snapshot, currentBooking);
      if (!slotChoice.ok) {
        return {
          ok: false as const,
          statusCode: slotChoice.statusCode,
          error: slotChoice.error,
        };
      }

      const styRes = await client.query<{ id: string }>(
        `SELECT id
         FROM stylists
         WHERE salon_id = $1
           AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
           AND active = TRUE
         LIMIT 1`,
        [salonId, slotChoice.barberName]
      );
      if (styRes.rows.length === 0) {
        return {
          ok: false as const,
          statusCode: 409,
          error: 'Selected stylist is not available at this salon.',
        };
      }
      const nextStylistId = styRes.rows[0].id;

      await client.query(
        `UPDATE bookings
         SET stylist_id = $1,
             starts_at = $2::timestamptz,
             ends_at = $3::timestamptz
         WHERE id = $4 AND salon_id = $5`,
        [nextStylistId, slotChoice.startUtcIso, slotChoice.endUtcIso, currentBooking.id, salonId]
      );

      const nextExpiresIso = new Date(
        new Date(slotChoice.endUtcIso).getTime() + 7 * 86400000
      ).toISOString();
      await client.query(
        `UPDATE booking_access_tokens
         SET expires_at = $1::timestamptz
         WHERE id = $2 AND salon_id = $3`,
        [nextExpiresIso, row.token_id, salonId]
      );

      const oldSummary = `${currentBooking.startsAtIso} (${currentBooking.stylistName})`;
      const newSummary = `${params.appointmentDate} ${slotChoice.formattedTime} (${slotChoice.barberName})`;

      await client.query(
        `INSERT INTO booking_audit_log (salon_id, booking_id, actor_type, action, previous_state, new_state)
         VALUES ($1, $2, 'CUSTOMER', 'RESCHEDULED', $3::jsonb, $4::jsonb)`,
        [
          salonId,
          currentBooking.id,
          JSON.stringify({
            startsAt: currentBooking.startsAtIso,
            endsAt: currentBooking.endsAtIso,
            stylist: currentBooking.stylistName,
          }),
          JSON.stringify({
            startsAt: slotChoice.startUtcIso,
            endsAt: slotChoice.endUtcIso,
            stylist: slotChoice.barberName,
            summary: newSummary,
          }),
        ]
      );

      await client.query(
        `INSERT INTO counter_notifications (salon_id, booking_id, event_type, title, speech_text)
         VALUES ($1, $2, 'RESCHEDULED', $3, $4)`,
        [
          salonId,
          currentBooking.id,
          `Rescheduled: ${currentBooking.clientName}`,
          `${currentBooking.clientName} rescheduled from ${oldSummary} to ${newSummary}.`,
        ]
      );

      const updatedRes = await client.query<RawJoinedBookingRow>(
        `${JOINED_BOOKING_SELECT} WHERE b.id = $1 AND b.salon_id = $2 LIMIT 1`,
        [currentBooking.id, salonId]
      );
      const updatedBooking =
        updatedRes.rows.length > 0
          ? mapRawBookingRow(updatedRes.rows[0])
          : {
              ...currentBooking,
              stylistId: nextStylistId,
              stylistName: slotChoice.barberName,
              startsAtIso: slotChoice.startUtcIso,
              endsAtIso: slotChoice.endUtcIso,
            };

      return {
        ok: true as const,
        booking: updatedBooking,
        oldSummary,
        newSummary,
      };
    });
  } catch (err: unknown) {
    if (err instanceof PgContextError) throw err;
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23P01') {
      return {
        ok: false,
        statusCode: 409,
        error: 'That stylist was just booked for this time slot. Please choose another open slot.',
      };
    }
    console.error('Postgres customer reschedule failed (fail-closed):', err);
    return {
      ok: false,
      statusCode: 503,
      error: 'Could not commit reschedule cleanly to database. Please retry.',
    };
  }
}

export async function cancelBookingByAccessTokenInPostgres(params: {
  rawToken: string;
  reason?: string;
}): Promise<
  | { ok: true; booking: PgBookingRecord; alreadyCanceled: boolean }
  | { ok: false; statusCode: number; error: string }
> {
  const publicCode = parseBookingAccessTokenPublicCode(params.rawToken);
  if (!publicCode) {
    return {
      ok: false,
      statusCode: 404,
      error: 'This booking management link has expired or been revoked.',
    };
  }

  const pool = getPgPool();
  if (!pool) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Database is not configured. Booking cannot be canceled without persistent storage.',
    };
  }

  const tokenHash = hashAccessToken(params.rawToken);
  try {
    return await withPgTransaction(createPublicFlowLookupActor(), async (client) => {
      await setPublicFlowScopedGucs(client, { publicCode });
      const salonRes = await client.query<{ id: string }>(
        'SELECT id FROM salons WHERE public_code = $1 LIMIT 1',
        [publicCode]
      );
      if (salonRes.rows.length === 0) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'This booking management link has expired or been revoked.',
        };
      }
      const salonId = salonRes.rows[0].id;

      await narrowPublicFlowSalonContext(client, salonId);
      await setPublicFlowScopedGucs(client, { tokenHash });

      const lockRes = await client.query<
        RawJoinedBookingRow & {
          revoked_at: string | Date | null;
          expires_at: string | Date;
        }
      >(
        `SELECT bat.revoked_at, bat.expires_at,
                b.id, b.salon_id, s.public_code AS salon_public_code, s.salon_name,
                s.public_contact_phone, s.public_whatsapp_phone, s.whatsapp_phone,
                s.timezone_offset_hours, s.currency_symbol, s.default_lang,
                s.address, s.google_maps_url, s.google_review_url,
                b.client_id, c.name AS client_name, COALESCE(NULLIF(c.phone_e164, ''), c.phone) AS client_phone,
                COALESCE(NULLIF(c.preferred_lang, ''), c.preferred_language) AS preferred_language,
                b.stylist_id, st.name AS stylist_name, b.booking_ref,
                b.services_snapshot, b.total_price, b.total_duration_mins,
                b.starts_at, b.ends_at, b.status, b.source, b.deal_id,
                b.idempotency_key, b.proof_hash, b.completed_at, b.created_at
         FROM booking_access_tokens bat
         JOIN bookings b ON b.id = bat.booking_id AND b.salon_id = bat.salon_id
         JOIN salons s ON s.id = b.salon_id
         JOIN clients c ON c.id = b.client_id
         JOIN stylists st ON st.id = b.stylist_id
         WHERE bat.token_hash = $1 AND bat.salon_id = $2
         FOR UPDATE OF b, bat`,
        [tokenHash, salonId]
      );
      if (lockRes.rows.length === 0) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'This booking management link has expired or been revoked.',
        };
      }
      const row = lockRes.rows[0];
      if (row.revoked_at || new Date(row.expires_at).getTime() < Date.now()) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'This booking management link has expired or been revoked.',
        };
      }
      if (row.status === 'COMPLETED' || row.status === 'NO_SHOW') {
        return {
          ok: false as const,
          statusCode: 409,
          error: 'Completed appointments cannot be canceled.',
        };
      }

      const currentBooking = mapRawBookingRow(row);
      const alreadyCanceled = currentBooking.status === 'CANCELED';

      if (!alreadyCanceled) {
        await client.query(
          `UPDATE bookings
           SET status = 'CANCELED'
           WHERE id = $1 AND salon_id = $2`,
          [currentBooking.id, salonId]
        );

        await client.query(
          `INSERT INTO booking_audit_log (salon_id, booking_id, actor_type, action, previous_state, new_state)
           VALUES ($1, $2, 'CUSTOMER', 'CANCELED', $3::jsonb, $4::jsonb)`,
          [
            salonId,
            currentBooking.id,
            JSON.stringify({ status: currentBooking.status }),
            JSON.stringify({ status: 'CANCELED', reason: params.reason || 'Self-service cancel' }),
          ]
        );

        await client.query(
          `INSERT INTO counter_notifications (salon_id, booking_id, event_type, title, speech_text)
           VALUES ($1, $2, 'CANCELED', $3, $4)`,
          [
            salonId,
            currentBooking.id,
            `Canceled: ${currentBooking.clientName}`,
            `${currentBooking.clientName} canceled booking with ${currentBooking.stylistName}.`,
          ]
        );
      }

      const updatedRes = await client.query<RawJoinedBookingRow>(
        `${JOINED_BOOKING_SELECT} WHERE b.id = $1 AND b.salon_id = $2 LIMIT 1`,
        [currentBooking.id, salonId]
      );
      const updatedBooking =
        updatedRes.rows.length > 0
          ? mapRawBookingRow(updatedRes.rows[0])
          : { ...currentBooking, status: 'CANCELED' as const };

      return { ok: true as const, booking: updatedBooking, alreadyCanceled };
    });
  } catch (err) {
    if (err instanceof PgContextError) throw err;
    console.error('Postgres customer cancel failed (fail-closed):', err);
    return {
      ok: false,
      statusCode: 503,
      error: 'Could not commit cancellation cleanly to database. Please retry.',
    };
  }
}

export async function rescheduleBookingByOwnerInPostgres(
  params: {
    salonId: string;
    bookingId: string;
    appointmentDate: string;
    windowStartIso: string;
    windowEndIso: string;
    resolveSlot: SlotResolverFn;
  },
  actor: PgActorContext
): Promise<
  | { ok: true; booking: PgBookingRecord; oldSummary: string; newSummary: string }
  | { ok: false; statusCode: number; error: string }
> {
  assertOwnerOrFounderActor(actor, params.salonId, 'rescheduleAppointmentByOwner');

  const pool = getPgPool();
  if (!pool) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Database is not configured. Reschedule cannot be committed without persistent storage.',
    };
  }

  try {
    return await withPgTransaction(actor, async (client) => {
      const lockRes = await client.query<RawJoinedBookingRow>(
        `${JOINED_BOOKING_SELECT}
         WHERE b.salon_id = $1 AND (b.booking_ref = $2 OR b.id::text = $2)
         FOR UPDATE OF b`,
        [params.salonId, params.bookingId]
      );
      if (lockRes.rows.length === 0) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'Appointment not found for this salon.',
        };
      }
      const currentBooking = mapRawBookingRow(lockRes.rows[0]);
      if (
        currentBooking.status === 'COMPLETED' ||
        currentBooking.status === 'CANCELED' ||
        currentBooking.status === 'NO_SHOW'
      ) {
        return {
          ok: false as const,
          statusCode: 409,
          error: 'Completed or canceled appointments cannot be rescheduled.',
        };
      }

      const snapshot = await queryAvailabilitySnapshotWithClient(client, {
        salonId: params.salonId,
        windowStartIso: params.windowStartIso,
        windowEndIso: params.windowEndIso,
        excludeBookingId: currentBooking.id,
      });
      if (!snapshot) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'Salon configuration not found.',
        };
      }

      const slotChoice = params.resolveSlot(snapshot, currentBooking);
      if (!slotChoice.ok) {
        return {
          ok: false as const,
          statusCode: slotChoice.statusCode,
          error: slotChoice.error,
        };
      }

      const styRes = await client.query<{ id: string }>(
        `INSERT INTO stylists (salon_id, name)
         VALUES ($1, $2)
         ON CONFLICT (salon_id, name) DO UPDATE SET active = TRUE
         RETURNING id`,
        [params.salonId, slotChoice.barberName]
      );
      const nextStylistId = styRes.rows[0].id;

      await client.query(
        `UPDATE bookings
         SET stylist_id = $1,
             starts_at = $2::timestamptz,
             ends_at = $3::timestamptz
         WHERE id = $4 AND salon_id = $5`,
        [
          nextStylistId,
          slotChoice.startUtcIso,
          slotChoice.endUtcIso,
          currentBooking.id,
          params.salonId,
        ]
      );

      const oldSummary = `${currentBooking.startsAtIso} (${currentBooking.stylistName})`;
      const newSummary = `${params.appointmentDate} ${slotChoice.formattedTime} (${slotChoice.barberName})`;

      await client.query(
        `INSERT INTO booking_audit_log (salon_id, booking_id, actor_type, action, previous_state, new_state)
         VALUES ($1, $2, 'OWNER', 'RESCHEDULED', $3::jsonb, $4::jsonb)`,
        [
          params.salonId,
          currentBooking.id,
          JSON.stringify({
            startsAt: currentBooking.startsAtIso,
            endsAt: currentBooking.endsAtIso,
            stylist: currentBooking.stylistName,
          }),
          JSON.stringify({
            startsAt: slotChoice.startUtcIso,
            endsAt: slotChoice.endUtcIso,
            stylist: slotChoice.barberName,
            summary: newSummary,
          }),
        ]
      );

      await client.query(
        `INSERT INTO counter_notifications (salon_id, booking_id, event_type, title, speech_text)
         VALUES ($1, $2, 'RESCHEDULED', $3, $4)`,
        [
          params.salonId,
          currentBooking.id,
          `Owner Rescheduled: ${currentBooking.clientName}`,
          `${currentBooking.clientName} moved to ${newSummary}.`,
        ]
      );

      const updatedRes = await client.query<RawJoinedBookingRow>(
        `${JOINED_BOOKING_SELECT} WHERE b.id = $1 AND b.salon_id = $2 LIMIT 1`,
        [currentBooking.id, params.salonId]
      );
      const updatedBooking =
        updatedRes.rows.length > 0
          ? mapRawBookingRow(updatedRes.rows[0])
          : {
              ...currentBooking,
              stylistId: nextStylistId,
              stylistName: slotChoice.barberName,
              startsAtIso: slotChoice.startUtcIso,
              endsAtIso: slotChoice.endUtcIso,
            };

      return { ok: true as const, booking: updatedBooking, oldSummary, newSummary };
    });
  } catch (err: unknown) {
    if (err instanceof PgContextError) throw err;
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23P01') {
      return {
        ok: false,
        statusCode: 409,
        error: 'That stylist was just booked for this time slot. Please choose another open slot.',
      };
    }
    console.error('Postgres owner reschedule failed (fail-closed):', err);
    return {
      ok: false,
      statusCode: 503,
      error: 'Could not commit reschedule cleanly to database. Please retry.',
    };
  }
}

export async function updateBookingStatusInPostgres(
  params: {
    salonId: string;
    bookingId: string;
    nextStatus: 'CONFIRMED' | 'IN_CHAIR' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW';
  },
  actor: PgActorContext
): Promise<
  | { ok: true; booking: PgBookingRecord; changed: boolean }
  | { ok: false; statusCode: number; error: string }
> {
  assertOwnerOrFounderActor(actor, params.salonId, 'updateAppointmentStatus');

  const pool = getPgPool();
  if (!pool) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Database is not configured. Status update cannot be committed without persistent storage.',
    };
  }

  try {
    return await withPgTransaction(actor, async (client) => {
      const lockRes = await client.query<RawJoinedBookingRow>(
        `${JOINED_BOOKING_SELECT}
         WHERE b.salon_id = $1 AND (b.booking_ref = $2 OR b.id::text = $2)
         FOR UPDATE OF b`,
        [params.salonId, params.bookingId]
      );
      if (lockRes.rows.length === 0) {
        return {
          ok: false as const,
          statusCode: 404,
          error: 'Appointment not found for this salon.',
        };
      }

      const currentBooking = mapRawBookingRow(lockRes.rows[0]);
      const prevStatus = currentBooking.status;
            if (params.nextStatus === 'NO_SHOW') {
        const offsetMs = currentBooking.timezoneOffsetHours * 60 * 60 * 1000;
        const bookingLocalDate = new Date(
          new Date(currentBooking.startsAtIso).getTime() + offsetMs
        ).toISOString().slice(0, 10);
        const todayLocalDate = new Date(Date.now() + offsetMs)
          .toISOString()
          .slice(0, 10);

        if (bookingLocalDate !== todayLocalDate) {
          return {
            ok: false as const,
            statusCode: 409,
            error: 'An appointment can only be marked Not Visited on its scheduled day.',
          };
        }
      }

      if (
        prevStatus === 'COMPLETED' &&
        params.nextStatus !== 'COMPLETED' &&
        params.nextStatus !== 'NO_SHOW'
      ) {
        return {
          ok: false as const,
          statusCode: 409,
          error: `Completed appointments cannot transition to ${params.nextStatus}.`,
        };
      }
      if (params.nextStatus === 'NO_SHOW' && prevStatus !== 'COMPLETED') {
        return {
          ok: false as const,
          statusCode: 409,
          error: 'Only completed appointments can be corrected to Not Visited.',
        };
      }
      if (prevStatus === 'CANCELED' && params.nextStatus !== 'CANCELED') {
        return {
          ok: false as const,
          statusCode: 409,
          error: 'Canceled appointments cannot be reopened.',
        };
      }
      if (prevStatus === 'NO_SHOW') {
        return {
          ok: false as const,
          statusCode: 409,
          error: 'No-show appointments cannot transition.',
        };
      }

      if (prevStatus === params.nextStatus) {
        return { ok: true as const, booking: currentBooking, changed: false };
      }

      const nowIso = new Date().toISOString();
      await client.query(
        `UPDATE bookings
         SET status = $1,
             completed_at = CASE WHEN $1 = 'COMPLETED' THEN COALESCE(completed_at, $2::timestamptz) ELSE completed_at END
         WHERE id = $3 AND salon_id = $4`,
        [params.nextStatus, nowIso, currentBooking.id, params.salonId]
      );

      if (params.nextStatus === 'COMPLETED') {
        await client.query(
          `UPDATE clients
           SET last_completed_visit_at = $1::timestamptz,
               total_visits = COALESCE(total_visits, 0) + 1,
               updated_at = NOW()
           WHERE id = $2 AND salon_id = $3`,
          [nowIso, currentBooking.clientId, params.salonId]
        );
      } else if (prevStatus === 'COMPLETED' && params.nextStatus === 'NO_SHOW') {
        await client.query(
          `UPDATE clients c
           SET total_visits = GREATEST(COALESCE(c.total_visits, 0) - 1, 0),
               last_completed_visit_at = (
                 SELECT MAX(b.completed_at)
                 FROM bookings b
                 WHERE b.client_id = c.id
                   AND b.salon_id = c.salon_id
                   AND b.status = 'COMPLETED'
                   AND b.id <> $2
               ),
               updated_at = NOW()
           WHERE c.id = $1 AND c.salon_id = $3`,
          [currentBooking.clientId, currentBooking.id, params.salonId]
        );
      }

      const auditAction: PgBookingAuditRow['action'] =
        params.nextStatus === 'NO_SHOW'
          ? 'NO_SHOW'
          : params.nextStatus === 'CANCELED'
          ? 'CANCELED'
          : params.nextStatus === 'COMPLETED'
          ? 'COMPLETED'
          : params.nextStatus === 'IN_CHAIR'
          ? 'IN_CHAIR'
          : 'CREATED';

      await client.query(
        `INSERT INTO booking_audit_log (salon_id, booking_id, actor_type, action, previous_state, new_state)
         VALUES ($1, $2, 'OWNER', $3, $4::jsonb, $5::jsonb)`,
        [
          params.salonId,
          currentBooking.id,
          auditAction,
          JSON.stringify({ status: prevStatus }),
          JSON.stringify({
            status: params.nextStatus,
            completedAt: params.nextStatus === 'COMPLETED' ? nowIso : null,
          }),
        ]
      );

      if (params.nextStatus === 'CANCELED') {
        await client.query(
          `INSERT INTO counter_notifications (salon_id, booking_id, event_type, title, speech_text)
           VALUES ($1, $2, 'CANCELED', $3, $4)`,
          [
            params.salonId,
            currentBooking.id,
            `Canceled: ${currentBooking.clientName}`,
            `Appointment for ${currentBooking.clientName} marked canceled.`,
          ]
        );
      }

      const updatedRes = await client.query<RawJoinedBookingRow>(
        `${JOINED_BOOKING_SELECT} WHERE b.id = $1 AND b.salon_id = $2 LIMIT 1`,
        [currentBooking.id, params.salonId]
      );
      const updatedBooking =
        updatedRes.rows.length > 0
          ? mapRawBookingRow(updatedRes.rows[0])
          : {
              ...currentBooking,
              status: params.nextStatus,
              completedAtIso: params.nextStatus === 'COMPLETED' ? nowIso : currentBooking.completedAtIso,
            };

      return { ok: true as const, booking: updatedBooking, changed: true };
    });
  } catch (err: unknown) {
    if (err instanceof PgContextError) throw err;
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23P01') {
      return {
        ok: false,
        statusCode: 409,
        error: 'Stylist already has an active overlapping appointment.',
      };
    }
    console.error('Postgres status update failed (fail-closed):', err);
    return {
      ok: false,
      statusCode: 503,
      error: 'Could not update appointment status in database.',
    };
  }
}

export async function completeAppointmentAndRecordVisitInPostgres(
  params: {
    salonId: string;
    appointmentId: string;
    clientName: string;
    clientPhone: string;
    barberName: string;
    service: string;
    price: number;
    birthDate?: string;
    preferredLanguage: string;
    startsAtIso: string;
    endsAtIso: string;
    proofHash: string;
  },
  actor: PgActorContext
): Promise<
  | { ok: true; booking: PgBookingRecord; client: PgClientVisitRecord }
  | { ok: false; statusCode: number; error: string }
> {
  assertOwnerOrFounderActor(actor, params.salonId, 'completeAppointmentAndRecordVisit');

  const pool = getPgPool();
  if (!pool) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Database is not configured. Completion cannot be recorded without persistent storage.',
    };
  }

  try {
    return await withPgTransaction(actor, async (client) => {
      const lockRes = await client.query<RawJoinedBookingRow>(
        `${JOINED_BOOKING_SELECT}
         WHERE b.salon_id = $1 AND (b.booking_ref = $2 OR b.id::text = $2)
         FOR UPDATE OF b`,
        [params.salonId, params.appointmentId]
      );

      const existing = lockRes.rows.length > 0 ? mapRawBookingRow(lockRes.rows[0]) : null;
      if (existing && (existing.status === 'CANCELED' || existing.status === 'NO_SHOW')) {
        return {
          ok: false as const,
          statusCode: 409,
          error: 'Canceled appointments cannot be completed.',
        };
      }

      const alreadyCompleted = existing?.status === 'COMPLETED';
      const nowIso = new Date().toISOString();
      const cleanBirthDate = (params.birthDate || '').trim();
      let clientRow: PgClientVisitRecord;
      let bookingUuid: string;

      if (existing) {
        const cliUpdateRes = await client.query<{
          id: string;
          salon_id: string;
          name: string;
          phone: string;
          preferred_language: string | null;
          birth_date: string;
          last_completed_visit_at: string | Date | null;
          total_visits: number;
        }>(
          `UPDATE clients
           SET name = COALESCE(NULLIF($1, ''), name),
               birth_date = CASE WHEN $2 <> '' THEN $2 ELSE birth_date END,
               birth_day_month = CASE WHEN $2 <> '' THEN $2 ELSE birth_day_month END,
               last_completed_visit_at = CASE WHEN $3 THEN last_completed_visit_at ELSE $4::timestamptz END,
               total_visits = CASE WHEN $3 THEN total_visits ELSE total_visits + 1 END,
               updated_at = NOW()
           WHERE id = $5 AND salon_id = $6
           RETURNING id, salon_id, name, COALESCE(NULLIF(phone_e164, ''), phone) AS phone,
                     COALESCE(NULLIF(preferred_lang, ''), preferred_language) AS preferred_language,
                     birth_date, last_completed_visit_at, total_visits`,
          [
            params.clientName,
            cleanBirthDate,
            alreadyCompleted,
            nowIso,
            existing.clientId,
            params.salonId,
          ]
        );
        const cRow = cliUpdateRes.rows[0];
        clientRow = {
          id: cRow.id,
          salonId: cRow.salon_id,
          name: cRow.name,
          phone: cRow.phone,
          preferredLanguage: cRow.preferred_language,
          birthDate: cRow.birth_date || '',
          lastCompletedVisitAt: cRow.last_completed_visit_at
            ? toIsoString(cRow.last_completed_visit_at)
            : null,
          totalVisits: Number(cRow.total_visits ?? 0),
        };

        if (!alreadyCompleted) {
          await client.query(
            `UPDATE bookings
             SET status = 'COMPLETED',
                 completed_at = COALESCE(completed_at, $1::timestamptz)
             WHERE id = $2 AND salon_id = $3`,
            [nowIso, existing.id, params.salonId]
          );
        }
        bookingUuid = existing.id;
      } else {
        const generatedClientId = `cli-${Date.now().toString(36)}-${crypto
          .randomBytes(3)
          .toString('hex')}`;
        const cliUpsertRes = await client.query<{
          id: string;
          salon_id: string;
          name: string;
          phone: string;
          preferred_language: string | null;
          birth_date: string;
          last_completed_visit_at: string | Date | null;
          total_visits: number;
        }>(
          `INSERT INTO clients (
             id, salon_id, name, phone, phone_e164, preferred_language, preferred_lang,
             awaiting_language_selection, birth_date, birth_day_month,
             last_completed_visit_at, total_visits
           )
           VALUES ($1, $2, $3, $4, $4, $5, $5, FALSE, $6, $6, $7::timestamptz, 1)
           ON CONFLICT (salon_id, phone_e164) DO UPDATE SET
             name = COALESCE(NULLIF(EXCLUDED.name, ''), clients.name),
             birth_date = CASE WHEN EXCLUDED.birth_date <> '' THEN EXCLUDED.birth_date ELSE clients.birth_date END,
             birth_day_month = CASE WHEN EXCLUDED.birth_day_month <> '' THEN EXCLUDED.birth_day_month ELSE clients.birth_day_month END,
             last_completed_visit_at = EXCLUDED.last_completed_visit_at,
             total_visits = clients.total_visits + 1,
             updated_at = NOW()
           RETURNING id, salon_id, name, COALESCE(NULLIF(phone_e164, ''), phone) AS phone,
                     COALESCE(NULLIF(preferred_lang, ''), preferred_language) AS preferred_language,
                     birth_date, last_completed_visit_at, total_visits`,
          [
            generatedClientId,
            params.salonId,
            params.clientName,
            params.clientPhone,
            params.preferredLanguage,
            cleanBirthDate,
            nowIso,
          ]
        );
        const cRow = cliUpsertRes.rows[0];
        clientRow = {
          id: cRow.id,
          salonId: cRow.salon_id,
          name: cRow.name,
          phone: cRow.phone,
          preferredLanguage: cRow.preferred_language,
          birthDate: cRow.birth_date || '',
          lastCompletedVisitAt: cRow.last_completed_visit_at
            ? toIsoString(cRow.last_completed_visit_at)
            : null,
          totalVisits: Number(cRow.total_visits ?? 1),
        };

        const styRes = await client.query<{ id: string }>(
          `INSERT INTO stylists (salon_id, name)
           VALUES ($1, $2)
           ON CONFLICT (salon_id, name) DO UPDATE SET active = TRUE
           RETURNING id`,
          [params.salonId, params.barberName]
        );
        const stylistUuid = styRes.rows[0].id;

        const bkInsertRes = await client.query<{ id: string }>(
          `INSERT INTO bookings (
             salon_id, client_id, stylist_id, booking_ref, services_snapshot,
             total_price, total_duration_mins, starts_at, ends_at,
             status, source, proof_hash, completed_at
           )
           VALUES (
             $1, $2, $3, $4, $5::jsonb,
             $6, 35, $7::timestamptz, $8::timestamptz,
             'COMPLETED', 'OWNER_WALKIN', $9, $10::timestamptz
           )
           RETURNING id`,
          [
            params.salonId,
            clientRow.id,
            stylistUuid,
            params.appointmentId,
            JSON.stringify([{ name: params.service, price: params.price, durationMins: 35 }]),
            params.price,
            params.startsAtIso,
            params.endsAtIso,
            params.proofHash,
            nowIso,
          ]
        );
        bookingUuid = bkInsertRes.rows[0].id;
      }

      if (!alreadyCompleted) {
        await client.query(
          `INSERT INTO booking_audit_log (salon_id, booking_id, actor_type, action, previous_state, new_state)
           VALUES ($1, $2, 'OWNER', 'COMPLETED', $3::jsonb, $4::jsonb)`,
          [
            params.salonId,
            bookingUuid,
            JSON.stringify({ status: existing?.status || 'NONE' }),
            JSON.stringify({ status: 'COMPLETED', completedAt: nowIso, clientId: clientRow.id }),
          ]
        );
      }

      const finalBookingRes = await client.query<RawJoinedBookingRow>(
        `${JOINED_BOOKING_SELECT} WHERE b.id = $1 AND b.salon_id = $2 LIMIT 1`,
        [bookingUuid, params.salonId]
      );
      const booking =
        finalBookingRes.rows.length > 0
          ? mapRawBookingRow(finalBookingRes.rows[0])
          : ({
              id: bookingUuid,
              salonId: params.salonId,
              salonPublicCode: '',
              salonName: '',
              publicContactPhone: '',
              whatsappPhone: '',
              timezoneOffsetHours: 5,
              currencySymbol: 'PKR ',
              defaultLang: 'en',
              address: '',
              googleMapsUrl: '',
              googleReviewUrl: '',
              clientId: clientRow.id,
              clientName: clientRow.name,
              clientPhone: clientRow.phone,
              preferredLanguage: clientRow.preferredLanguage,
              stylistId: '',
              stylistName: params.barberName,
              bookingRef: params.appointmentId,
              servicesSnapshot: [{ name: params.service, price: params.price, durationMins: 35 }],
              totalPrice: params.price,
              totalDurationMins: 35,
              startsAtIso: params.startsAtIso,
              endsAtIso: params.endsAtIso,
              status: 'COMPLETED',
              source: 'OWNER_WALKIN',
              dealId: null,
              proofHash: params.proofHash,
              completedAtIso: nowIso,
              createdAtIso: nowIso,
            } satisfies PgBookingRecord);

      return { ok: true as const, booking, client: clientRow };
    });
  } catch (err) {
    if (err instanceof PgContextError) throw err;
    console.error('Postgres completeAppointmentAndRecordVisit failed (fail-closed):', err);
    return {
      ok: false,
      statusCode: 503,
      error: 'Could not complete appointment and record visit in database.',
    };
  }
}

export async function listSalonBookingsFromPostgres(
  salonId: string,
  actor: PgActorContext
): Promise<{
  bookings: PgBookingRecord[];
  auditLog: PgBookingAuditRow[];
  timezoneIana: string;
} | null> {
  assertOwnerOrFounderActor(actor, salonId, 'listSalonBookings');
  const pool = getPgPool();
  if (!pool) return null;

  return await withPgTransaction(actor, async (client) => {
        const salonRes = await client.query<{ timezone_iana: string | null }>(
      `SELECT timezone_iana
       FROM salons
       WHERE id = $1
       LIMIT 1`,
      [salonId]
    );

    if (salonRes.rows.length === 0) return null;

    const timezoneIana = salonRes.rows[0].timezone_iana || 'Asia/Karachi';
    const bkRes = await client.query<RawJoinedBookingRow>(
      `${JOINED_BOOKING_SELECT}
       WHERE b.salon_id = $1
       ORDER BY b.starts_at DESC
       LIMIT 200`,
      [salonId]
    );
    const auditRes = await client.query<{
      id: string;
      salon_id: string;
      booking_id: string;
      actor_type: 'CUSTOMER' | 'OWNER' | 'SYSTEM';
      action: 'CREATED' | 'RESCHEDULED' | 'CANCELED' | 'IN_CHAIR' | 'COMPLETED' | 'NO_SHOW';
      new_state: Record<string, unknown> | null;
      created_at: string | Date;
    }>(
      `SELECT id, salon_id, booking_id, actor_type, action, new_state, created_at
       FROM booking_audit_log
       WHERE salon_id = $1
       ORDER BY created_at DESC
       LIMIT 80`,
      [salonId]
    );

   return {
  bookings: bkRes.rows.map(mapRawBookingRow),
  auditLog: auditRes.rows.map((r) => ({
    id: r.id,
    salonId: r.salon_id,
    bookingId: r.booking_id,
    actorType: r.actor_type,
    action: r.action,
    note:
      typeof r.new_state?.summary === 'string'
        ? r.new_state.summary
        : `${r.action} (${r.actor_type})`,
    createdAt: toIsoString(r.created_at),
  })),
  timezoneIana,
};
  });
}

export interface PgOffHoursAuditEventRow {
  id: string;
  bookingId: string;
  bookingRef: string;
  action: 'CREATED' | 'RESCHEDULED' | 'CANCELED';
  actorType: 'CUSTOMER' | 'OWNER' | 'SYSTEM';
  clientName: string;
  stylistName: string;
  servicesSnapshot: Array<{ name: string; price?: number; durationMins?: number }>;
  startsAtIso: string;
  timezoneOffsetHours: number;
  note: string;
  createdAt: string;
}

export async function listBookingsForVerifiedClientFromPostgres(params: {
  salonId: string;
  clientId: string;
  buildAccessToken: (publicCode: string) => { rawToken: string; tokenHash: string };
}): Promise<{
  publicCode: string;
  clientName: string;
  clientPhone: string;
  timezoneIana: string;
  bookings: Array<PgBookingRecord & { rawAccessToken: string | null }>;
} | null> {
  const pool = getPgPool();
  if (!pool) return null;

  return await withPgTransaction(createPublicFlowSalonActor(params.salonId), async (client) => {
    const salonRes = await client.query<{
      id: string;
      public_code: string | null;
      timezone_iana: string | null;
    }>(
      `SELECT id, public_code, timezone_iana FROM salons WHERE id = $1 LIMIT 1`,
      [params.salonId]
    );
    if (salonRes.rows.length === 0) return null;
    const publicCode = salonRes.rows[0].public_code || '';
    const timezoneIana = salonRes.rows[0].timezone_iana || 'Asia/Karachi';

    const clientRes = await client.query<{
      id: string;
      name: string;
      phone: string;
    }>(
      `SELECT id, name, COALESCE(NULLIF(phone_e164, ''), phone) AS phone
       FROM clients
       WHERE salon_id = $1 AND id = $2
       LIMIT 1`,
      [params.salonId, params.clientId]
    );
    if (clientRes.rows.length === 0) return null;

    const bkRes = await client.query<RawJoinedBookingRow>(
      `${JOINED_BOOKING_SELECT}
       WHERE b.salon_id = $1 AND b.client_id = $2
       ORDER BY b.starts_at DESC
       LIMIT 25`,
      [params.salonId, params.clientId]
    );

    const bookings: Array<PgBookingRecord & { rawAccessToken: string | null }> = [];
    for (const row of bkRes.rows) {
      const mapped = mapRawBookingRow(row);
      const canManage = mapped.status === 'CONFIRMED' && Boolean(publicCode);
      let rawAccessToken: string | null = null;
      if (canManage) {
        const { rawToken, tokenHash } = params.buildAccessToken(publicCode);
        const endsMs = Date.parse(mapped.endsAtIso);
        const expiresAtIso = new Date(
          Math.max(Date.now() + 7 * 86400000, (Number.isFinite(endsMs) ? endsMs : Date.now()) + 7 * 86400000)
        ).toISOString();
        await client.query(
          `INSERT INTO booking_access_tokens (token_hash, booking_id, salon_id, expires_at)
           VALUES ($1, $2, $3, $4::timestamptz)`,
          [tokenHash, mapped.id, params.salonId, expiresAtIso]
        );
        rawAccessToken = rawToken;
      }
      bookings.push({ ...mapped, rawAccessToken });
    }

    return {
      publicCode,
      clientName: clientRes.rows[0].name,
      clientPhone: clientRes.rows[0].phone,
      timezoneIana,
      bookings,
    };
  });
}

export async function listRecentOffHoursAuditEventsFromPostgres(
  salonId: string,
  sinceIso: string,
  actor: PgActorContext
): Promise<{
  timezoneIana: string;
  defaultLang: string;
  events: PgOffHoursAuditEventRow[];
} | null> {
  assertOwnerOrFounderActor(actor, salonId, 'listRecentOffHoursAuditEvents');
  const pool = getPgPool();
  if (!pool) return null;

  return await withPgTransaction(actor, async (client) => {
    const salonRes = await client.query<{
      timezone_iana: string | null;
      default_lang: string | null;
    }>(
      `SELECT timezone_iana, default_lang
       FROM salons
       WHERE id = $1
       LIMIT 1`,
      [salonId]
    );
    if (salonRes.rows.length === 0) return null;

    const res = await client.query<{
      id: string;
      booking_id: string;
      booking_ref: string;
      action: 'CREATED' | 'RESCHEDULED' | 'CANCELED';
      actor_type: 'CUSTOMER' | 'OWNER' | 'SYSTEM';
      client_name: string;
      stylist_name: string;
      services_snapshot: Array<{ name: string; price?: number; durationMins?: number }> | null;
      starts_at: string | Date;
      timezone_offset_hours: string | number | null;
      new_state: Record<string, unknown> | null;
      created_at: string | Date;
    }>(
      `SELECT bal.id, bal.booking_id, b.booking_ref, bal.action, bal.actor_type,
              c.name AS client_name, st.name AS stylist_name,
              b.services_snapshot, b.starts_at, s.timezone_offset_hours,
              bal.new_state, bal.created_at
       FROM booking_audit_log bal
       JOIN bookings b ON b.id = bal.booking_id AND b.salon_id = bal.salon_id
       JOIN salons s ON s.id = bal.salon_id
       JOIN clients c ON c.id = b.client_id
       JOIN stylists st ON st.id = b.stylist_id
       WHERE bal.salon_id = $1
         AND bal.action IN ('CREATED', 'RESCHEDULED', 'CANCELED')
         AND bal.created_at >= $2::timestamptz
       ORDER BY bal.created_at ASC
       LIMIT 50`,
      [salonId, sinceIso]
    );

    return {
      timezoneIana: salonRes.rows[0].timezone_iana || 'Asia/Karachi',
      defaultLang: salonRes.rows[0].default_lang || 'en',
      events: res.rows.map((r) => ({
        id: r.id,
        bookingId: r.booking_id,
        bookingRef: r.booking_ref || r.booking_id,
        action: r.action,
        actorType: r.actor_type,
        clientName: r.client_name || 'Guest',
        stylistName: r.stylist_name || 'Stylist',
        servicesSnapshot: Array.isArray(r.services_snapshot) ? r.services_snapshot : [],
        startsAtIso: toIsoString(r.starts_at),
        timezoneOffsetHours: Number(r.timezone_offset_hours ?? 5),
        note:
          typeof r.new_state?.summary === 'string'
            ? r.new_state.summary
            : `${r.action} (${r.actor_type})`,
        createdAt: toIsoString(r.created_at),
      })),
    };
  });
}

export async function listSalonBookingHistoryFromPostgres(
  salonId: string,
  actor: PgActorContext,
  cursor?: { startsAtIso: string; id: string }
): Promise<{
  bookings: PgBookingRecord[];
  timezoneIana: string;
  hasMore: boolean;
  nextCursor: { startsAtIso: string; id: string } | null;
} | null> {
  assertOwnerOrFounderActor(actor, salonId, 'listSalonBookingHistory');

  const pool = getPgPool();
  if (!pool) return null;

  return await withPgTransaction(actor, async (client) => {
    const salonRes = await client.query<{ timezone_iana: string | null }>(
      `SELECT timezone_iana
       FROM salons
       WHERE id = $1
       LIMIT 1`,
      [salonId]
    );

    if (salonRes.rows.length === 0) return null;

    const timezoneIana = salonRes.rows[0].timezone_iana || 'Asia/Karachi';

    const query = cursor
      ? await client.query<RawJoinedBookingRow>(
          `${JOINED_BOOKING_SELECT}
           WHERE b.salon_id = $1
             AND (b.starts_at, b.id::text) < ($2::timestamptz, $3::text)
           ORDER BY b.starts_at DESC, b.id DESC
           LIMIT 51`,
          [salonId, cursor.startsAtIso, cursor.id]
        )
      : await client.query<RawJoinedBookingRow>(
          `${JOINED_BOOKING_SELECT}
           WHERE b.salon_id = $1
           ORDER BY b.starts_at DESC, b.id DESC
           LIMIT 51`,
          [salonId]
        );

    const hasMore = query.rows.length > 50;
    const pageRows = query.rows.slice(0, 50);
    const lastRow = pageRows[pageRows.length - 1];

    return {
      bookings: pageRows.map(mapRawBookingRow),
      timezoneIana,
      hasMore,
      nextCursor:
        hasMore && lastRow
          ? {
              startsAtIso: toIsoString(lastRow.starts_at),
              id: lastRow.id,
            }
          : null,
    };
  });
}

export async function syncSalonServicesInPostgres(
  salonId: string,
  services: Array<{
    name: string;
    price: number;
    durationMins?: number;
    bufferAfterMins?: number;
    active?: boolean;
    eligibleStylists?: string[];
    translations?: Record<string, string>;
  }>,
  actor: PgActorContext,
  options: { deactivateMissing?: boolean } = {}
): Promise<void> {
  assertOwnerOrFounderActor(actor, salonId, 'syncSalonServicesInPostgres');

  const pool = getPgPool();
  if (!pool || !Array.isArray(services) || services.length === 0) return;

  try {
    await withPgTransaction(actor, async (client) => {
      for (const svc of services.slice(0, 30)) {
        const cleanName = typeof svc?.name === 'string' ? svc.name.trim() : '';
        if (!cleanName) continue;
        const price = Math.max(0, Math.round(Number(svc.price) || 0));
        const durationMins = Math.min(480, Math.max(5, Math.round(Number(svc.durationMins) || 35)));
        const bufferAfterMins = Math.min(120, Math.max(0, Math.round(Number(svc.bufferAfterMins) || 0)));
        const isActive = svc.active !== false;
        const translationsJson = JSON.stringify(svc.translations || {});

        const existingRes = await client.query<{ id: string }>(
          `SELECT id
           FROM services
           WHERE salon_id = $1
             AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
           LIMIT 1`,
          [salonId, cleanName]
        );

        let serviceId = existingRes.rows[0]?.id || '';
        if (serviceId) {
          await client.query(
            `UPDATE services
             SET price = $2,
                 duration_mins = $3,
                 buffer_after_mins = $4,
                 active = $5,
                 is_active = $5,
                 translations = CASE
                   WHEN $6::jsonb <> '{}'::jsonb THEN $6::jsonb
                   ELSE translations
                 END
             WHERE id = $1 AND salon_id = $7`,
            [serviceId, price, durationMins, bufferAfterMins, isActive, translationsJson, salonId]
          );
        } else {
          const insRes = await client.query<{ id: string }>(
            `INSERT INTO services (
               salon_id, name, price, duration_mins, buffer_after_mins,
               translations, active, is_active
             )
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $7)
             RETURNING id`,
            [salonId, cleanName, price, durationMins, bufferAfterMins, translationsJson, isActive]
          );
          serviceId = insRes.rows[0]?.id || '';
        }

        if (serviceId && Array.isArray(svc.eligibleStylists)) {
          await client.query(`DELETE FROM service_stylists WHERE service_id = $1`, [serviceId]);
          for (const stylistName of svc.eligibleStylists.slice(0, 20)) {
            const stRes = await client.query<{ id: string }>(
              `SELECT id
               FROM stylists
               WHERE salon_id = $1
                 AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
                 AND active = TRUE
               LIMIT 1`,
              [salonId, stylistName]
            );
            const stylistId = stRes.rows[0]?.id;
            if (stylistId) {
              await client.query(
                `INSERT INTO service_stylists (service_id, stylist_id)
                 VALUES ($1, $2)
                 ON CONFLICT (service_id, stylist_id) DO NOTHING`,
                [serviceId, stylistId]
              );
            }
          }
        }
      }
      if (options.deactivateMissing) {
        // Only for callers that send the owner's complete service list: a service the owner removed
        // stops being bookable. Rows are kept so past bookings keep their service.
        const keepNames = services
          .slice(0, 30)
          .map((s) => (typeof s?.name === 'string' ? s.name.trim().toLowerCase() : ''))
          .filter(Boolean);
        if (keepNames.length > 0) {
          await client.query(
            `UPDATE services
                SET active = FALSE, is_active = FALSE
              WHERE salon_id = $1
                AND COALESCE(active, is_active, TRUE) = TRUE
                AND LOWER(BTRIM(name)) <> ALL($2::text[])`,
            [salonId, keepNames]
          );
        }
      }
    });
  } catch (err) {
    if (err instanceof PgContextError) throw err;
    console.warn('Postgres service sync warning (non-fatal):', err);
    if (isProductionEnv()) {
      throw err;
    }
  }
}

export async function upsertPublicClientProfileInPostgres(params: {
  salonId: string;
  generatedId: string;
  name: string;
  phoneE164: string;
  preferredLang: ClientPreferredLang;
}): Promise<{ ok: true; clientId: string } | { ok: false }> {
  const pool = getPgPool();
  if (!pool) return { ok: false };

  try {
    return await withPgTransaction(createPublicFlowSalonActor(params.salonId), async (client) => {
      const res = await client.query<{ id: string }>(
        `SELECT upsert_public_booking_client($1, $2, $3, $4, $5) AS id`,
        [
          params.salonId,
          params.generatedId,
          params.name,
          params.phoneE164,
          params.preferredLang,
        ]
      );
      const id = res.rows[0]?.id;
      return id ? { ok: true as const, clientId: id } : { ok: false as const };
    });
  } catch (err) {
    if (err instanceof PgContextError) throw err;
    console.warn('Postgres public client profile upsert fallback:', err);
    return { ok: false };
  }
}

export async function fetchPublicClientByIdFromPostgres(
  salonId: string,
  clientId: string
): Promise<PgClientVisitRecord | null> {
  if (!salonId || !clientId) return null;
  const pool = getPgPool();
  if (!pool) {
    if (isPostgresConfigured()) {
      throw new Error('PostgreSQL pool unavailable for public client lookup.');
    }
    return null;
  }

  try {
    return await withPgTransaction(createPublicFlowSalonActor(salonId), async (client) => {
      await setPublicFlowScopedGucs(client, { clientId });
      const res = await client.query<{
        id: string;
        salon_id: string;
        name: string;
        phone: string;
        preferred_language: string | null;
        birth_day_month: string | null;
        last_completed_visit_at: string | Date | null;
        total_visits: number | null;
      }>(
        `SELECT id, salon_id, name,
                COALESCE(NULLIF(phone_e164, ''), phone) AS phone,
                COALESCE(NULLIF(preferred_lang, ''), preferred_language) AS preferred_language,
                COALESCE(birth_day_month, birth_date, '') AS birth_day_month,
                last_completed_visit_at,
                COALESCE(total_visits, 0) AS total_visits
         FROM clients
         WHERE salon_id = $1 AND id = $2
         LIMIT 1`,
        [salonId, clientId]
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        salonId: r.salon_id,
        name: r.name,
        phone: r.phone,
        preferredLanguage: r.preferred_language
          ? normalizeClientPreferredLang(r.preferred_language, 'en')
          : 'en',
        birthDate: r.birth_day_month || '',
        lastCompletedVisitAt: r.last_completed_visit_at
          ? toIsoString(r.last_completed_visit_at)
          : null,
        totalVisits: Number(r.total_visits ?? 0),
      };
    });
  } catch (err) {
    if (err instanceof PgContextError) throw err;
    console.warn('Postgres public client lookup failed:', err);
    throw err;
  }
}

export interface PgPublicSalonConfigSnapshot {
  salonId: string;
  publicCode: string;
  operatingHours: Record<string, unknown> | null;
  stylists: Array<{ id: string; name: string; chairLabel: string; active: boolean }>;
  services: Array<{
    id: string;
    name: string;
    price: number;
    durationMins: number;
    bufferAfterMins: number;
    active: boolean;
    eligibleStylists: string[];
    translations: Record<string, string>;
  }>;
  deals: Array<{
    id: string;
    salonId: string;
    title: string;
    description: string;
    discountType: 'PCT' | 'FIXED' | 'BUNDLE_PRICE';
    discountValue: number;
    serviceIds: string[];
    startsAt: string;
    expiresAt: string;
    active: boolean;
    createdAt: string;
  }>;
}

export async function fetchPublicSalonConfigSnapshotFromPostgres(
  salonId: string
): Promise<PgPublicSalonConfigSnapshot | null> {
  const pool = getPgPool();
  if (!pool || !salonId) return null;

  try {
    return await withPgTransaction(createPublicFlowSalonActor(salonId), async (client) => {
      const salonRes = await client.query<{
        id: string;
        public_code: string | null;
        operating_hours: Record<string, unknown> | null;
      }>(
        `SELECT id, public_code, operating_hours
         FROM salons
         WHERE id = $1
         LIMIT 1`,
        [salonId]
      );
      if (salonRes.rows.length === 0) return null;
      const sRow = salonRes.rows[0];

      const stylistsRes = await client.query<{
        id: string;
        name: string;
        chair_label: string;
        active: boolean;
      }>(
        `SELECT id, name, chair_label, active
         FROM stylists
         WHERE salon_id = $1 AND active = TRUE
         ORDER BY created_at ASC`,
        [salonId]
      );

      const servicesRes = await client.query<{
        id: string;
        name: string;
        price: number;
        duration_mins: number;
        buffer_after_mins: number;
        active: boolean;
        translations: Record<string, string> | null;
        eligible_stylists: string[] | null;
      }>(
        `SELECT sv.id, sv.name, sv.price, sv.duration_mins, sv.buffer_after_mins,
                COALESCE(sv.active, sv.is_active, TRUE) AS active,
                sv.translations,
                COALESCE(
                  array_agg(st.name) FILTER (WHERE st.name IS NOT NULL),
                  ARRAY[]::text[]
                ) AS eligible_stylists
         FROM services sv
         LEFT JOIN service_stylists ss ON ss.service_id = sv.id
         LEFT JOIN stylists st ON st.id = ss.stylist_id AND st.active = TRUE
         WHERE sv.salon_id = $1
           AND COALESCE(sv.active, sv.is_active, TRUE) = TRUE
         GROUP BY sv.id, sv.name, sv.price, sv.duration_mins, sv.buffer_after_mins, sv.active, sv.is_active, sv.translations, sv.created_at
         ORDER BY sv.created_at ASC`,
        [salonId]
      );

      const dealsRes = await client.query<{
        id: string;
        salon_id: string;
        title: string;
        description: string;
        discount_type: 'PCT' | 'FIXED' | 'BUNDLE_PRICE';
        discount_value: number;
        service_ids: string[] | null;
        starts_at: string | Date;
        expires_at: string | Date;
        active: boolean;
        created_at: string | Date;
      }>(
        `SELECT id, salon_id, title, description, discount_type, discount_value,
                service_ids::text[] AS service_ids, starts_at, expires_at, active, created_at
         FROM deals
         WHERE salon_id = $1
           AND active = TRUE
           AND expires_at > NOW()
         ORDER BY created_at DESC`,
        [salonId]
      );

      return {
        salonId: sRow.id,
        publicCode: sRow.public_code || '',
        operatingHours:
          sRow.operating_hours &&
          typeof sRow.operating_hours === 'object' &&
          Object.keys(sRow.operating_hours).length > 0
            ? sRow.operating_hours
            : null,
        stylists: stylistsRes.rows.map((r) => ({
          id: r.id,
          name: r.name,
          chairLabel: r.chair_label,
          active: Boolean(r.active),
        })),
        services: servicesRes.rows.map((r) => ({
          id: r.id,
          name: r.name,
          price: Number(r.price ?? 0),
          durationMins: Number(r.duration_mins ?? 35),
          bufferAfterMins: Number(r.buffer_after_mins ?? 0),
          active: Boolean(r.active),
          eligibleStylists: Array.isArray(r.eligible_stylists) ? r.eligible_stylists : [],
          translations:
            r.translations && typeof r.translations === 'object' ? r.translations : {},
        })),
        deals: dealsRes.rows.map((d) => ({
          id: d.id,
          salonId: d.salon_id,
          title: d.title,
          description: d.description || '',
          discountType: d.discount_type,
          discountValue: Number(d.discount_value ?? 0),
          serviceIds: Array.isArray(d.service_ids) ? d.service_ids : [],
          startsAt: toIsoString(d.starts_at),
          expiresAt: toIsoString(d.expires_at),
          active: Boolean(d.active),
          createdAt: toIsoString(d.created_at),
        })),
      };
    });
  } catch (err) {
    if (err instanceof PgContextError) throw err;
    console.warn('Postgres public salon config snapshot fallback:', err);
    return null;
  }
}

export async function seedStagingSalonInPostgres(params: {
  salonId: string;
  publicCode: string;
  salonName: string;
  ownerName: string;
  ownerAuthPhone: string;
  publicContactPhone: string;
  publicWhatsappPhone?: string;
  salonCategory: 'MENS' | 'LADIES';
  timezoneIana: string;
  timezoneOffsetHours: number;
  currencyCode: string;
  currencySymbol: string;
  defaultLang: string;
  enabledLangs: string[];
  address: string;
  googleMapsUrl: string;
  googleReviewUrl: string;
  operatingHours: Record<string, unknown>;
  stylists: string[];
  services: Array<{
    name: string;
    price: number;
    durationMins: number;
    bufferAfterMins?: number;
    translations?: Record<string, string>;
  }>;
}): Promise<{ ok: boolean; reason?: string }> {
  // Strictly prohibited in live production Vercel/runtime environments.
  if (process.env.VERCEL_ENV === 'production' || (isProductionEnv() && process.env.WORKCRAFT_STAGING_SEED_ALLOWED !== 'true')) {
    return { ok: false, reason: 'Staging salon seeder is blocked in production.' };
  }

  const pool = getPgPool();
  if (!pool) return { ok: false, reason: 'PostgreSQL pool is not configured.' };

  const founderActor: PgActorContext = { role: 'FOUNDER', userId: 'staging-seed-founder' };
  await persistPostgresSnapshotMirror(
    {
      salonId: params.salonId,
      publicCode: params.publicCode,
      salonName: params.salonName,
      ownerName: params.ownerName,
      ownerAuthPhone: params.ownerAuthPhone,
      publicContactPhone: params.publicContactPhone,
      publicWhatsappPhone: params.publicWhatsappPhone,
      salonCategory: params.salonCategory,
      timezoneIana: params.timezoneIana,
      timezoneOffsetHours: params.timezoneOffsetHours,
      currencyCode: params.currencyCode,
      currencySymbol: params.currencySymbol,
      defaultLang: params.defaultLang,
      enabledLangs: params.enabledLangs,
      planTier: 'PRO++',
      monthlyLimit: 3000,
      billingStatus: 'ACTIVE',
      address: params.address,
      googleMapsUrl: params.googleMapsUrl,
      googleReviewUrl: params.googleReviewUrl,
      operatingHours: params.operatingHours,
    },
    founderActor
  );
  await syncSalonStylistsInPostgres(params.salonId, params.stylists, founderActor);
  await syncSalonServicesInPostgres(params.salonId, params.services, founderActor);
  return { ok: true };
}



// ---------------------------------------------------------------------------
// Review requests (migration 007): rating card for a returning customer.
// The Google review link is offered to EVERY customer; stars never decide who sees it.
// ---------------------------------------------------------------------------
const REVIEW_GRACE_MINS_AFTER_END = 15;
const REVIEW_WINDOW_DAYS = 14;
const REVIEW_MAX_SKIPS = 2;
const REVIEW_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PgPendingReview {
  bookingId: string;
  bookingRef: string;
  salonName: string;
  serviceSummary: string;
  stylistName: string;
  visitEndedAt: string;
  googleReviewUrl: string;
}

export type ReviewAction = 'RATE' | 'SKIP' | 'DIDNT_VISIT' | 'GOOGLE_CLICK';

export interface PgReviewFeedbackItem {
  bookingId: string;
  bookingRef: string;
  rating: number;
  feedbackText: string;
  ratedAt: string;
  clientName: string;
  clientPhone: string;
  clickedGoogle: boolean;
}

async function withPublicClientReviewScope<T>(
  publicCode: string,
  clientId: string,
  fn: (client: PoolClient, salonId: string) => Promise<T>
): Promise<T | null> {
  if (!getPgPool()) return null;
  return await withPgTransaction(createPublicFlowLookupActor(), async (client) => {
    await setPublicFlowScopedGucs(client, { publicCode });
    const salonRes = await client.query<{ id: string }>(
      'SELECT id FROM salons WHERE public_code = $1 LIMIT 1',
      [publicCode]
    );
    if (salonRes.rows.length === 0) return null;
    const salonId = salonRes.rows[0].id;
    await narrowPublicFlowSalonContext(client, salonId);
    await setPublicFlowScopedGucs(client, { clientId });
    return await fn(client, salonId);
  });
}

/** The customer's latest finished visit, if it still needs a rating. Only that one visit is considered. */
export async function getPendingReviewFromPostgres(
  publicCode: string,
  clientId: string
): Promise<PgPendingReview | null> {
  const out = await withPublicClientReviewScope(publicCode, clientId, async (client, salonId) => {
    const res = await client.query<{
      id: string;
      booking_ref: string;
      services_snapshot: unknown;
      stylist_name: string | null;
      ends_at: string | Date;
      google_review_url: string | null;
      salon_name: string;
    }>(
      `WITH last_visit AS (
         SELECT b.id, b.booking_ref, b.services_snapshot, b.stylist_id, b.ends_at
         FROM bookings b
         WHERE b.salon_id = $1 AND b.client_id = $2
           AND b.status NOT IN ('CANCELED', 'NO_SHOW')
           AND (b.status = 'COMPLETED' OR b.ends_at + ($3::int * INTERVAL '1 minute') < NOW())
         ORDER BY b.ends_at DESC
         LIMIT 1
       )
       SELECT lv.id, lv.booking_ref, lv.services_snapshot, st.name AS stylist_name, lv.ends_at,
              s.google_review_url, s.salon_name
       FROM last_visit lv
       JOIN salons s ON s.id = $1
       LEFT JOIN stylists st ON st.id = lv.stylist_id
       LEFT JOIN reviews_log r ON r.booking_id = lv.id
       WHERE lv.ends_at > NOW() - ($4::int * INTERVAL '1 day')
         AND (r.id IS NULL OR (r.rated_at IS NULL AND r.didnt_visit = FALSE AND r.skip_count < $5))`,
      [salonId, clientId, REVIEW_GRACE_MINS_AFTER_END, REVIEW_WINDOW_DAYS, REVIEW_MAX_SKIPS]
    );
    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    const names = Array.isArray(row.services_snapshot)
      ? (row.services_snapshot as Array<{ name?: string }>)
          .map((s) => String(s?.name || '').trim())
          .filter(Boolean)
      : [];
    return {
      bookingId: row.id,
      bookingRef: row.booking_ref,
      salonName: row.salon_name,
      serviceSummary: names.join(', '),
      stylistName: row.stylist_name || '',
      visitEndedAt: new Date(row.ends_at).toISOString(),
      googleReviewUrl: row.google_review_url || '',
    } satisfies PgPendingReview;
  });
  return out ?? null;
}

export async function recordReviewResponseInPostgres(params: {
  publicCode: string;
  clientId: string;
  bookingId: string;
  action: ReviewAction;
  rating?: number;
  feedback?: string;
}): Promise<{ ok: true } | { ok: false; statusCode: number; error: string }> {
  if (!getPgPool()) {
    return { ok: false, statusCode: 503, error: 'Database is not configured.' };
  }
  if (!REVIEW_UUID_RE.test(params.bookingId)) {
    return { ok: false, statusCode: 400, error: 'Invalid booking.' };
  }
  const feedback = (params.feedback || '').slice(0, 600);
  const result = await withPublicClientReviewScope(
    params.publicCode,
    params.clientId,
    async (client, salonId) => {
      const bk = await client.query<{ id: string; google_review_url: string | null }>(
        `SELECT b.id, s.google_review_url
         FROM bookings b JOIN salons s ON s.id = b.salon_id
         WHERE b.id = $1::uuid AND b.salon_id = $2 AND b.client_id = $3
           AND b.status NOT IN ('CANCELED', 'NO_SHOW')
         LIMIT 1`,
        [params.bookingId, salonId, params.clientId]
      );
      if (bk.rows.length === 0) {
        return { ok: false as const, statusCode: 404, error: 'Visit not found.' };
      }
      const url = bk.rows[0].google_review_url || '';
      if (params.action === 'RATE') {
        await client.query(
          `INSERT INTO reviews_log (salon_id, booking_id, review_url, rating, feedback_text, rated_at, didnt_visit)
           VALUES ($1, $2::uuid, $3, $4, $5, NOW(), FALSE)
           ON CONFLICT (booking_id) DO UPDATE
             SET rating = EXCLUDED.rating, feedback_text = EXCLUDED.feedback_text,
                 rated_at = NOW(), didnt_visit = FALSE, updated_at = NOW()`,
          [salonId, params.bookingId, url, params.rating, feedback]
        );
      } else if (params.action === 'SKIP') {
        await client.query(
          `INSERT INTO reviews_log (salon_id, booking_id, review_url, skip_count)
           VALUES ($1, $2::uuid, $3, 1)
           ON CONFLICT (booking_id) DO UPDATE
             SET skip_count = reviews_log.skip_count + 1, updated_at = NOW()`,
          [salonId, params.bookingId, url]
        );
      } else if (params.action === 'DIDNT_VISIT') {
        await client.query(
          `INSERT INTO reviews_log (salon_id, booking_id, review_url, didnt_visit)
           VALUES ($1, $2::uuid, $3, TRUE)
           ON CONFLICT (booking_id) DO UPDATE SET didnt_visit = TRUE, updated_at = NOW()`,
          [salonId, params.bookingId, url]
        );
      } else {
        await client.query(
          `INSERT INTO reviews_log (salon_id, booking_id, review_url, clicked_at)
           VALUES ($1, $2::uuid, $3, NOW())
           ON CONFLICT (booking_id) DO UPDATE
             SET clicked_at = COALESCE(reviews_log.clicked_at, NOW()), updated_at = NOW()`,
          [salonId, params.bookingId, url]
        );
      }
      return { ok: true as const };
    }
  );
  return result ?? { ok: false, statusCode: 404, error: 'Salon not found.' };
}

export type PgStylistPerformancePeriod = 'MONTHLY' | 'YEARLY' | 'LIFETIME';

export interface PgStylistPerformance {
  completedCount: number;
  revenue: number;
  uniqueCustomers: number;
  repeatCustomers: number;
  repeatRate: number | null;
  topServices: Array<{
    name: string;
    count: number;
  }>;
}

export async function getStylistPerformanceFromPostgres(
  salonId: string,
  actor: PgActorContext,
  period: PgStylistPerformancePeriod,
  stylistId?: string | null
): Promise<PgStylistPerformance | null> {
  assertOwnerOrFounderActor(actor, salonId, 'getStylistPerformance');

  if (!getPgPool()) return null;

  if (!['MONTHLY', 'YEARLY', 'LIFETIME'].includes(period)) {
    throw new PgContextError('INVALID_CONTEXT', 'Invalid stylist performance period.');
  }

  const selectedStylistId = stylistId?.trim() || null;

  return await withPgTransaction(actor, async (client) => {
    const salonRes = await client.query<{ timezone_iana: string | null }>(
      `SELECT timezone_iana
       FROM salons
       WHERE id = $1
       LIMIT 1`,
      [salonId]
    );

    if (salonRes.rows.length === 0) return null;

    const timezone = salonRes.rows[0].timezone_iana || 'Asia/Karachi';

    const completedCte = `
      WITH period_context AS (
        SELECT
          $4::text AS timezone_name,
          CASE
            WHEN $2::text = 'MONTHLY'
              THEN date_trunc('month', NOW() AT TIME ZONE $4::text)
            WHEN $2::text = 'YEARLY'
              THEN date_trunc('year', NOW() AT TIME ZONE $4::text)
            ELSE NULL
          END AS local_period_start
      ),
      completed AS (
        SELECT
          b.id,
          b.client_id,
          b.stylist_id,
          b.total_price,
          b.services_snapshot
        FROM bookings b
        CROSS JOIN period_context p
        WHERE b.salon_id = $1
          AND b.status = 'COMPLETED'
          AND COALESCE(b.completed_at, b.starts_at) <= NOW()
          AND (
            $2::text = 'LIFETIME'
            OR COALESCE(b.completed_at, b.starts_at)
              >= (p.local_period_start AT TIME ZONE p.timezone_name)
          )
          AND (
            $3::text IS NULL
            OR b.stylist_id::text = $3::text
          )
      )
    `;

    const summaryRes = await client.query<{
      completed_count: string;
      revenue: string;
      unique_customers: string;
      repeat_customers: string;
    }>(
      `${completedCte}
       SELECT
         COUNT(*)::text AS completed_count,
         COALESCE(SUM(total_price), 0)::text AS revenue,
         COUNT(DISTINCT client_id)::text AS unique_customers,
         (
           SELECT COUNT(*)::text
           FROM (
             SELECT client_id
             FROM completed
             WHERE client_id IS NOT NULL
             GROUP BY client_id
             HAVING COUNT(*) > 1
           ) repeat_clients
         ) AS repeat_customers
       FROM completed`,
      [salonId, period, selectedStylistId, timezone]
    );

    const servicesRes = await client.query<{
      name: string;
      service_count: string;
    }>(
      `${completedCte}
       SELECT
         BTRIM(service_item.value ->> 'name') AS name,
         COUNT(*)::text AS service_count
       FROM completed b
       CROSS JOIN LATERAL jsonb_array_elements(
         CASE
           WHEN jsonb_typeof(b.services_snapshot) = 'array'
             THEN b.services_snapshot
           ELSE '[]'::jsonb
         END
       ) AS service_item(value)
       WHERE NULLIF(BTRIM(service_item.value ->> 'name'), '') IS NOT NULL
       GROUP BY BTRIM(service_item.value ->> 'name')
       ORDER BY COUNT(*) DESC, name ASC
       LIMIT 3`,
      [salonId, period, selectedStylistId, timezone]
    );

    const summary = summaryRes.rows[0];

    const completedCount = Number(summary?.completed_count || 0);
    const revenue = Number(summary?.revenue || 0);
    const uniqueCustomers = Number(summary?.unique_customers || 0);
    const repeatCustomers = Number(summary?.repeat_customers || 0);

    return {
      completedCount,
      revenue,
      uniqueCustomers,
      repeatCustomers,
      repeatRate:
        uniqueCustomers > 0
          ? Math.round((repeatCustomers / uniqueCustomers) * 100)
          : null,
      topServices: servicesRes.rows.map((row) => ({
        name: row.name,
        count: Number(row.service_count),
      })),
    };
  });
}
/** Owner view: private ratings and comments, newest first, plus the average over everything rated. */
export async function listReviewFeedbackFromPostgres(
  salonId: string,
  actor: PgActorContext
): Promise<{ items: PgReviewFeedbackItem[]; count: number; average: number | null } | null> {
  assertOwnerOrFounderActor(actor, salonId, 'listReviewFeedback');
  if (!getPgPool()) return null;
  return await withPgTransaction(actor, async (client) => {
    const itemsRes = await client.query<{
      booking_id: string;
      booking_ref: string;
      rating: number;
      feedback_text: string;
      rated_at: string | Date;
      client_name: string | null;
      client_phone: string | null;
      clicked_at: string | Date | null;
    }>(
      `SELECT r.booking_id, b.booking_ref, r.rating, r.feedback_text, r.rated_at,
              c.name AS client_name, COALESCE(NULLIF(c.phone_e164, ''), c.phone) AS client_phone,
              r.clicked_at
       FROM reviews_log r
       JOIN bookings b ON b.id = r.booking_id AND b.salon_id = r.salon_id
       LEFT JOIN clients c ON c.id = b.client_id
       WHERE r.salon_id = $1 AND r.rated_at IS NOT NULL
       ORDER BY r.rated_at DESC
       LIMIT 50`,
      [salonId]
    );
    const sumRes = await client.query<{ n: string; avg: string | null }>(
      `SELECT COUNT(*)::text AS n, AVG(rating)::numeric(4,2)::text AS avg
       FROM reviews_log WHERE salon_id = $1 AND rated_at IS NOT NULL`,
      [salonId]
    );
    return {
      items: itemsRes.rows.map((r) => ({
        bookingId: r.booking_id,
        bookingRef: r.booking_ref,
        rating: Number(r.rating),
        feedbackText: r.feedback_text || '',
        ratedAt: new Date(r.rated_at).toISOString(),
        clientName: r.client_name || '',
        clientPhone: r.client_phone || '',
        clickedGoogle: Boolean(r.clicked_at),
      })),
      count: Number(sumRes.rows[0]?.n || 0),
      average: sumRes.rows[0]?.avg ? Number(sumRes.rows[0].avg) : null,
    };
  });
}

export interface PgStylistPerformanceRow {
  stylistName:string; completedBookings:number; completedRevenue:number;
  averageRating:number|null; repeatCustomerRate:number|null;
  topServices:Array<{name:string;count:number;percentage:number}>;
}

export async function getAllStylistPerformanceFromPostgres(
  salonId: string,
  actor: PgActorContext,
  period: PgStylistPerformancePeriod = 'LIFETIME'
): Promise<PgStylistPerformanceRow[] | null> {
  assertOwnerOrFounderActor(actor, salonId, 'getStylistPerformance');
  if (!getPgPool()) return null;

  if (!['MONTHLY', 'YEARLY', 'LIFETIME'].includes(period)) {
    throw new PgContextError('INVALID_CONTEXT', 'Invalid stylist performance period.');
  }

  return withPgTransaction(actor, async (client) => {
    const salonRes = await client.query<{ timezone_iana: string | null }>(
      `SELECT timezone_iana FROM salons WHERE id = $1 LIMIT 1`,
      [salonId]
    );

    if (salonRes.rows.length === 0) return null;

    const timezone = salonRes.rows[0].timezone_iana || 'Asia/Karachi';

    const result = await client.query<any>(
      `WITH period_context AS (
        SELECT
          $2::text AS period,
          $3::text AS timezone_name,
          CASE
            WHEN $2::text = 'MONTHLY'
              THEN date_trunc('month', NOW() AT TIME ZONE $3::text)
            WHEN $2::text = 'YEARLY'
              THEN date_trunc('year', NOW() AT TIME ZONE $3::text)
            ELSE NULL
          END AS local_period_start
      ), completed AS (
        SELECT
          b.id,
          b.stylist_id,
          b.client_id,
          b.total_price,
          b.completed_at,
          b.starts_at,
          b.services_snapshot
        FROM bookings b
        CROSS JOIN period_context p
        WHERE b.salon_id = $1
          AND b.status = 'COMPLETED'
          AND COALESCE(b.completed_at, b.starts_at) <= NOW()
          AND (
            p.period = 'LIFETIME'
            OR COALESCE(b.completed_at, b.starts_at)
              >= (p.local_period_start AT TIME ZONE p.timezone_name)
          )
      ), totals AS (
        SELECT
          stylist_id,
          COUNT(*) AS completed_bookings,
          COALESCE(SUM(total_price), 0) AS completed_revenue,
          COUNT(DISTINCT client_id) AS unique_customers,
          COUNT(DISTINCT client_id) FILTER (
            WHERE client_id IN (
              SELECT client_id
              FROM completed x
              WHERE x.stylist_id = completed.stylist_id
              GROUP BY client_id
              HAVING COUNT(*) > 1
            )
          ) AS repeat_customers
        FROM completed
        GROUP BY stylist_id
      ), ratings AS (
        SELECT
          b.stylist_id,
          AVG(r.rating)::numeric(4,2) AS avg_rating
        FROM reviews_log r
        JOIN completed b ON b.id = r.booking_id
        WHERE r.salon_id = $1
          AND r.rated_at IS NOT NULL
        GROUP BY b.stylist_id
      ), svc AS (
        SELECT
          c.stylist_id,
          COALESCE(
            NULLIF(BTRIM(x->>'name'), ''),
            'Unnamed service'
          ) AS service_name,
          COUNT(*) AS n
        FROM completed c
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE
            WHEN jsonb_typeof(c.services_snapshot) = 'array'
              THEN c.services_snapshot
            ELSE '[]'::jsonb
          END
        ) x
        GROUP BY
          c.stylist_id,
          COALESCE(NULLIF(BTRIM(x->>'name'), ''), 'Unnamed service')
      ), ranked AS (
        SELECT
          *,
          ROW_NUMBER() OVER (
            PARTITION BY stylist_id
            ORDER BY n DESC, service_name
          ) rn,
          SUM(n) OVER (PARTITION BY stylist_id) all_services
        FROM svc
      )
      SELECT
        st.name AS stylist_name,
        t.completed_bookings,
        t.completed_revenue,
        r.avg_rating,
        CASE
          WHEN t.unique_customers > 0
          THEN ROUND(t.repeat_customers::numeric * 100 / t.unique_customers, 1)
        END AS repeat_rate,
        COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'name', q.service_name,
              'count', q.n,
              'percentage', ROUND(q.n::numeric * 100 / NULLIF(q.all_services, 0), 1)
            )
            ORDER BY q.rn
          )
          FROM ranked q
          WHERE q.stylist_id = st.id
            AND q.rn <= 2
        ), '[]'::jsonb) AS top_services
      FROM totals t
      JOIN stylists st ON st.id = t.stylist_id
      LEFT JOIN ratings r ON r.stylist_id = t.stylist_id
      ORDER BY st.name`,
      [salonId, period, timezone]
    );

    return result.rows.map((r: any) => ({
      stylistName: r.stylist_name,
      completedBookings: Number(r.completed_bookings),
      completedRevenue: Number(r.completed_revenue),
      averageRating: r.avg_rating === null ? null : Number(r.avg_rating),
      repeatCustomerRate: r.repeat_rate === null ? null : Number(r.repeat_rate),
      topServices: Array.isArray(r.top_services) ? r.top_services : [],
    }));
  });
}

export interface UpsertStylistBlockInput {
  id?: string;
  salonId: string;
  stylistId: string;
  lockType: 'CHAIR_LOCK' | 'LEAVE' | 'BREAK';
  startsAtIso: string;
  endsAtIso: string;
  reason: string;
}

export async function upsertStylistBlockInPostgres(
  ctx: { role: 'SALON_OWNER' | 'FOUNDER'; salonId: string; userId?: string },
  input: UpsertStylistBlockInput
): Promise<{ id: string }> {
  if (!REVIEW_UUID_RE.test(input.stylistId)) {
    throw new Error('Invalid stylistId UUID');
  }
  if (input.id && !REVIEW_UUID_RE.test(input.id)) {
    throw new Error('Invalid block id UUID');
  }
  return withPgTransaction(
    {
      role: ctx.role,
      salonId: input.salonId,
      userId: ctx.userId,
    },
    async (client) => {
      if (input.id) {
        const updated = await client.query<{ id: string }>(
          `UPDATE stylist_leaves
           SET stylist_id = $3::uuid,
               lock_type = $4,
               starts_at = $5::timestamptz,
               ends_at = $6::timestamptz,
               reason = $7
           WHERE id = $1::uuid AND salon_id = $2
           RETURNING id`,
          [
            input.id,
            input.salonId,
            input.stylistId,
            input.lockType,
            input.startsAtIso,
            input.endsAtIso,
            input.reason,
          ]
        );
        if (updated.rows[0]) {
          return { id: updated.rows[0].id };
        }
      }

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO stylist_leaves (
           salon_id, stylist_id, lock_type, starts_at, ends_at, reason
         )
         VALUES ($1, $2::uuid, $3, $4::timestamptz, $5::timestamptz, $6)
         RETURNING id`,
        [
          input.salonId,
          input.stylistId,
          input.lockType,
          input.startsAtIso,
          input.endsAtIso,
          input.reason,
        ]
      );
      return { id: inserted.rows[0].id };
    }
  );
}

export async function deleteStylistBlockInPostgres(
  ctx: { role: 'SALON_OWNER' | 'FOUNDER'; salonId: string; userId?: string },
  salonId: string,
  blockId: string
): Promise<boolean> {
  if (!REVIEW_UUID_RE.test(blockId)) {
    return false;
  }
  return withPgTransaction(
    {
      role: ctx.role,
      salonId,
      userId: ctx.userId,
    },
    async (client) => {
      const res = await client.query(
        `DELETE FROM stylist_leaves
         WHERE id = $1::uuid AND salon_id = $2`,
        [blockId, salonId]
      );
      return (res.rowCount ?? 0) > 0;
    }
  );
}

export interface InsertWalkInQueueInput {
  salonId: string;
  clientName: string;
  clientPhone?: string;
  serviceName?: string;
  preferredStylistId?: string | null;
  status?: 'WAITING' | 'IN_CHAIR' | 'COMPLETED' | 'LEFT';
  queuePosition?: number;
}

export async function insertWalkInQueueInPostgres(
  ctx: { role: 'SALON_OWNER' | 'FOUNDER'; salonId: string; userId?: string },
  input: InsertWalkInQueueInput
): Promise<{
  id: string;
  status: string;
  queuePosition: number;
  createdAt: string;
}> {
  if (input.preferredStylistId && !REVIEW_UUID_RE.test(input.preferredStylistId)) {
    throw new Error('Invalid preferredStylistId UUID');
  }
  return withPgTransaction(
    {
      role: ctx.role,
      salonId: input.salonId,
      userId: ctx.userId,
    },
    async (client) => {
      const posRes = await client.query<{ next_pos: number }>(
        `SELECT COALESCE(MAX(queue_position), 0) + 1 AS next_pos
         FROM walk_in_queue
         WHERE salon_id = $1 AND status IN ('WAITING', 'IN_CHAIR')`,
        [input.salonId]
      );
      const computedPos =
        typeof input.queuePosition === 'number' && input.queuePosition >= 1
          ? Math.floor(input.queuePosition)
          : Number(posRes.rows[0]?.next_pos ?? 1);

      const inserted = await client.query<{
        id: string;
        status: string;
        queue_position: number;
        created_at: string | Date;
      }>(
        `INSERT INTO walk_in_queue (
           salon_id, client_name, client_phone, service_name,
           preferred_stylist_id, status, queue_position
         )
         VALUES ($1, $2, $3, $4, $5::uuid, $6, $7)
         RETURNING id, status, queue_position, created_at`,
        [
          input.salonId,
          input.clientName,
          input.clientPhone ?? '',
          input.serviceName ?? 'Classic Service',
          input.preferredStylistId ?? null,
          input.status ?? 'WAITING',
          computedPos,
        ]
      );

      const row = inserted.rows[0];
      return {
        id: row.id,
        status: row.status,
        queuePosition: Number(row.queue_position),
        createdAt:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : String(row.created_at),
      };
    }
  );
}

export async function updateWalkInQueueStatusInPostgres(
  ctx: { role: 'SALON_OWNER' | 'FOUNDER'; salonId: string; userId?: string },
  salonId: string,
  itemId: string,
  status: 'WAITING' | 'IN_CHAIR' | 'COMPLETED' | 'LEFT'
): Promise<boolean> {
  if (!REVIEW_UUID_RE.test(itemId)) {
    return false;
  }
  return withPgTransaction(
    {
      role: ctx.role,
      salonId,
      userId: ctx.userId,
    },
    async (client) => {
      const res = await client.query(
        `UPDATE walk_in_queue
         SET status = $3, updated_at = NOW()
         WHERE id = $1::uuid AND salon_id = $2`,
        [itemId, salonId, status]
      );
      return (res.rowCount ?? 0) > 0;
    }
  );
}


/**
 * Finds an active stylist's UUID by name.
 * Inactive stylists remain in the database for historical bookings,
 * but cannot receive new chair locks, leave assignments or walk-ins.
 */
export async function searchSalonClientsInPostgres(
  salonId: string,
  actor: PgActorContext,
  { query, phone }: { query?: string; phone?: string }
): Promise<{ clients: { id: string; name: string; phone: string; totalAppointments: number }[]; timezoneIana: string } | null> {
  assertOwnerOrFounderActor(actor, salonId, 'searchSalonClients');
  const pool = getPgPool();
  if (!pool) return null;

  return await withPgTransaction(actor, async (client) => {
    const salonRes = await client.query<{ timezone_iana: string | null }>(
      `SELECT timezone_iana FROM salons WHERE id = $1 LIMIT 1`,
      [salonId]
    );

    if (salonRes.rows.length === 0) return null;

    const timezoneIana = salonRes.rows[0].timezone_iana || 'Asia/Karachi';

    if (phone) {
      const normalizedPhone = phone.replace(/\D/g, '');
      if (!normalizedPhone) return { clients: [], timezoneIana };

      // Search by phone (primary): exact match on phone_e164
      const res = await client.query<any>(
        `SELECT c.id, c.name, COALESCE(NULLIF(c.phone_e164, ''), c.phone) AS phone
         FROM clients c
         WHERE c.salon_id = $1
  AND regexp_replace(
    COALESCE(NULLIF(c.phone_e164, ''), c.phone),
    '[^0-9]',
    '',
    'g'
  ) = $2
         ORDER BY c.name ASC`,
        [salonId, normalizedPhone]
      );

      // Count total appointments (bookings) for each found client
      const clients = await Promise.all(
        res.rows.map(async (row: any) => {
          const countRes = await client.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM bookings b WHERE b.salon_id = $1 AND b.client_id = $2`,
            [salonId, row.id]
          );
          return {
            id: row.id,
            name: row.name,
            phone: row.phone,
            totalAppointments: Number(countRes.rows[0].count) || 0,
          };
        })
      );

      return { clients, timezoneIana };
    }

    if (query) {
      // Search by name (secondary): case-insensitive contains
      const res = await client.query<any>(
        `SELECT c.id, c.name, COALESCE(NULLIF(c.phone_e164, ''), c.phone) AS phone
         FROM clients c
         WHERE c.salon_id = $1 AND LOWER(c.name) LIKE LOWER($2)
         ORDER BY c.name ASC`,
        [salonId, `%${query}%`]
      );

      // Count total appointments (bookings) for each found client
      const clients = await Promise.all(
        res.rows.map(async (row: any) => {
          const countRes = await client.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM bookings b WHERE b.salon_id = $1 AND b.client_id = $2`,
            [salonId, row.id]
          );
          return {
            id: row.id,
            name: row.name,
            phone: row.phone,
            totalAppointments: Number(countRes.rows[0].count) || 0,
          };
        })
      );

      return { clients, timezoneIana };
    }

    return { clients: [], timezoneIana };
  });
}

export async function listClientBookingsInPostgres(
  salonId: string,
  actor: PgActorContext,
  clientId: string
): Promise<{ bookings: PgBookingRecord[]; auditLog: { id: string; action: string; createdAt: string }[]; timezoneIana: string } | null> {
  assertOwnerOrFounderActor(actor, salonId, 'listClientBookings');
  const pool = getPgPool();
  if (!pool) return null;

  return await withPgTransaction(actor, async (client) => {
    const salonRes = await client.query<{ timezone_iana: string | null }>(
      `SELECT timezone_iana FROM salons WHERE id = $1 LIMIT 1`,
      [salonId]
    );

    if (salonRes.rows.length === 0) return null;

    const timezoneIana = salonRes.rows[0].timezone_iana || 'Asia/Karachi';

    const bkRes = await client.query<RawJoinedBookingRow>(
      `${JOINED_BOOKING_SELECT}
       WHERE b.salon_id = $1 AND b.client_id = $2
       ORDER BY b.starts_at DESC, b.id DESC`,
      [salonId, clientId]
    );

    const bookingIds = bkRes.rows.map((r) => r.id);

    const auditRes = await client.query<{
      id: string;
      salon_id: string;
      booking_id: string;
      actor_type: 'CUSTOMER' | 'OWNER' | 'SYSTEM';
      action: 'CREATED' | 'RESCHEDULED' | 'CANCELED' | 'IN_CHAIR' | 'COMPLETED' | 'NO_SHOW';
      new_state: Record<string, unknown> | null;
      created_at: string | Date;
    }>(
      `SELECT id, salon_id, booking_id, actor_type, action, new_state, created_at
       FROM booking_audit_log
       WHERE salon_id = $1 AND booking_id = ANY($2)
       ORDER BY created_at DESC`,
      [salonId, bookingIds]
    );

    return {
      bookings: bkRes.rows.map(mapRawBookingRow),
      auditLog: auditRes.rows.map((r) => ({
        id: r.id,
        action: r.action,
        createdAt: toIsoString(r.created_at),
      })),
      timezoneIana,
    };
  });
}

export async function findStylistIdByNameInPostgres(
  ctx: { role: 'SALON_OWNER' | 'FOUNDER'; salonId: string; userId?: string },
  salonId: string,
  stylistName: string
): Promise<string | null> {
  const wanted = normalizeStylistName(stylistName);
  if (!wanted) return null;

  return withPgTransaction(
    {
      role: ctx.role,
      salonId,
      userId: ctx.userId,
    },
    async (client) => {
      const res = await client.query<{ id: string; name: string }>(
        `SELECT id, name
         FROM stylists
         WHERE salon_id = $1 AND active = TRUE`,
        [salonId]
      );

      const hit = res.rows.find(
        (row) => normalizeStylistName(row.name) === wanted
      );

      return hit ? hit.id : null;
    }
  );
}

export interface PgQrRegistrationRecord {
  id: string;
  name: string;
  phone: string;
  registeredAt: string;
  publicCode: string;
}

export async function listRecentQrRegistrationsFromPostgres(
  salonId: string,
  actor: PgActorContext,
  limit = 50
): Promise<PgQrRegistrationRecord[] | null> {
  assertOwnerOrFounderActor(actor, salonId, 'listRecentQrRegistrationsFromPostgres');
  const pool = getPgPool();
  if (!pool) return null;

  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  return withPgTransaction(actor, async (client) => {
    const res = await client.query<{
      id: string;
      name: string | null;
      phone: string | null;
      phone_e164: string | null;
      public_qr_registered_at: Date | string;
      public_code: string;
    }>(
      `SELECT c.id,
              c.name,
              c.phone,
              c.phone_e164,
              c.public_qr_registered_at,
              s.public_code
         FROM public.clients c
         JOIN public.salons s ON s.id = c.salon_id
        WHERE c.salon_id = $1
          AND c.public_qr_registered_at IS NOT NULL
        ORDER BY c.public_qr_registered_at DESC
        LIMIT $2`,
      [salonId, safeLimit]
    );
    return res.rows.map((row) => ({
      id: row.id,
      name: String(row.name || 'Customer'),
      phone: String(row.phone_e164 || row.phone || ''),
      registeredAt: toIsoString(row.public_qr_registered_at),
      publicCode: String(row.public_code || ''),
    }));
  });
}
