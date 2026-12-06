import crypto from 'node:crypto';
import { promisify } from 'node:util';
import {
  createPublicFlowLookupActor,
  derivePgActorFromAuthUser,
  withPgTransaction,
} from './postgresRepo.js';
import type { AuthUser } from '../src/types/auth.js';

/**
 * Salon owner onboarding by one-time invite link, then phone number + 6-digit PIN.
 * The database only ever receives one-way fingerprints: the hash of the link token and a salted
 * scrypt hash of the PIN. The raw link and the raw PIN are never stored.
 */

const scryptAsync = promisify(crypto.scrypt) as (
  password: crypto.BinaryLike,
  salt: crypto.BinaryLike,
  keylen: number,
  options: crypto.ScryptOptions
) => Promise<Buffer>;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;

export const OWNER_PIN_PATTERN = /^\d{6}$/;
export const OWNER_INVITE_TTL_HOURS = 48;

export type OwnerAccessErrorCode =
  | 'INVITE_INVALID'
  | 'PHONE_IN_USE'
  | 'FORBIDDEN'
  | 'SALON_NOT_FOUND'
  | 'INVALID_INPUT';

export class OwnerAccessError extends Error {
  readonly code: OwnerAccessErrorCode;
  constructor(code: OwnerAccessErrorCode, message: string) {
    super(message);
    this.name = 'OwnerAccessError';
    this.code = code;
  }
}

export function isValidOwnerPin(pin: unknown): pin is string {
  return typeof pin === 'string' && OWNER_PIN_PATTERN.test(pin);
}

/** A PIN made of one repeated digit or a plain run is too easy to guess. */
export function isWeakOwnerPin(pin: string): boolean {
  if (/^(\d)\1{5}$/.test(pin)) return true;
  return pin === '123456' || pin === '654321' || pin === '012345' || pin === '123123';
}

export function generateInviteToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashInviteToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isPlausibleInviteToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{40,64}$/.test(token);
}

export async function hashOwnerPin(pin: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(pin, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyOwnerPin(pin: string, stored: string): Promise<boolean> {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltHex, hashHex] = parts;
  const N = Number(n);
  const R = Number(r);
  const P = Number(p);
  if (![N, R, P].every((v) => Number.isInteger(v) && v > 0) || N > 1 << 20) return false;
  if (!/^[0-9a-f]+$/.test(saltHex) || !/^[0-9a-f]+$/.test(hashHex)) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const derived = await scryptAsync(pin, Buffer.from(saltHex, 'hex'), expected.length, { N, r: R, p: P });
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

/** Burn the same time as a real check so unknown phone numbers cannot be told apart. */
let dummyHashPromise: Promise<string> | null = null;
export async function burnDummyPinCheck(pin: string): Promise<void> {
  dummyHashPromise ??= hashOwnerPin('000000');
  await verifyOwnerPin(pin, await dummyHashPromise);
}

interface PgErrorLike {
  code?: string;
  message?: string;
}

function mapPgError(err: unknown): never {
  const e = err as PgErrorLike;
  if (e?.code === 'P0002' && /invite/i.test(e.message || '')) {
    throw new OwnerAccessError('INVITE_INVALID', 'This invite link is invalid or has expired.');
  }
  if (e?.code === 'P0002') {
    throw new OwnerAccessError('SALON_NOT_FOUND', 'Salon not found.');
  }
  if (e?.code === '23505') {
    throw new OwnerAccessError('PHONE_IN_USE', 'This phone number is already used by another account.');
  }
  if (e?.code === '42501') {
    throw new OwnerAccessError('FORBIDDEN', 'Only the Founder can create owner invites.');
  }
  if (e?.code === '22023') {
    throw new OwnerAccessError('INVALID_INPUT', 'Invalid invite details.');
  }
  throw err;
}

export interface CreatedOwnerInvite {
  inviteId: string;
  token: string;
  expiresAt: Date;
}

export async function createOwnerInvite(params: {
  founder: AuthUser;
  salonId: string;
  ownerName: string;
  ownerPhoneE164: string;
  ttlHours?: number;
}): Promise<CreatedOwnerInvite> {
  const token = generateInviteToken();
  const expiresAt = new Date(Date.now() + (params.ttlHours ?? OWNER_INVITE_TTL_HOURS) * 3600 * 1000);
  const actor = derivePgActorFromAuthUser(params.founder);
  try {
    const inviteId = await withPgTransaction(actor, async (client) => {
      // The Founder may type either the salon code or the internal salon id.
      const found = await client.query<{ id: string }>(
        'SELECT id FROM public.salons WHERE id = $1 OR public_code = $1 LIMIT 1',
        [params.salonId]
      );
      if (!found.rows[0]) throw new OwnerAccessError('SALON_NOT_FOUND', 'Salon not found.');
      const res = await client.query<{ id: string }>(
        'SELECT public.create_owner_invite($1, $2, $3, $4, $5, $6) AS id',
        [
          found.rows[0].id,
          params.ownerName,
          params.ownerPhoneE164,
          hashInviteToken(token),
          expiresAt.toISOString(),
          params.founder.userId,
        ]
      );
      return res.rows[0].id;
    });
    return { inviteId, token, expiresAt };
  } catch (err) {
    return mapPgError(err);
  }
}

export interface OwnerInviteSummary {
  salonId: string;
  salonName: string;
  publicCode: string;
  ownerName: string;
}

export async function inspectOwnerInvite(token: string): Promise<OwnerInviteSummary | null> {
  const actor = createPublicFlowLookupActor();
  const row = await withPgTransaction(actor, async (client) => {
    const res = await client.query<{
      salon_id: string;
      salon_name: string;
      public_code: string;
      owner_name: string;
    }>('SELECT salon_id, salon_name, public_code, owner_name FROM public.inspect_owner_invite($1)', [
      hashInviteToken(token),
    ]);
    return res.rows[0] ?? null;
  });
  if (!row) return null;
  return {
    salonId: row.salon_id,
    salonName: row.salon_name,
    publicCode: row.public_code,
    ownerName: row.owner_name,
  };
}

function toOwnerAuthUser(row: {
  user_id: string;
  salon_id: string;
  display_name: string;
  phone: string;
}): AuthUser {
  return {
    userId: row.user_id,
    userRole: 'SALON_OWNER',
    displayName: row.display_name,
    email: '',
    phone: row.phone,
    salonId: row.salon_id,
    allowedSalonIds: [row.salon_id],
    agentId: null,
  };
}

export async function redeemOwnerInvite(token: string, pin: string): Promise<AuthUser> {
  const pinHash = await hashOwnerPin(pin);
  const actor = createPublicFlowLookupActor();
  try {
    const row = await withPgTransaction(actor, async (client) => {
      const res = await client.query<{
        user_id: string;
        salon_id: string;
        display_name: string;
        phone: string;
      }>('SELECT user_id, salon_id, display_name, phone FROM public.redeem_owner_invite($1, $2)', [
        hashInviteToken(token),
        pinHash,
      ]);
      return res.rows[0];
    });
    if (!row) throw new OwnerAccessError('INVITE_INVALID', 'This invite link is invalid or has expired.');
    return toOwnerAuthUser(row);
  } catch (err) {
    if (err instanceof OwnerAccessError) throw err;
    return mapPgError(err);
  }
}

export type OwnerPinLoginResult =
  | { ok: true; user: AuthUser }
  | { ok: false; reason: 'INVALID' }
  | { ok: false; reason: 'LOCKED'; lockedUntil: Date };

export async function ownerPinLogin(phoneE164: string, pin: string): Promise<OwnerPinLoginResult> {
  const actor = createPublicFlowLookupActor();
  const row = await withPgTransaction(actor, async (client) => {
    const res = await client.query<{
      user_id: string;
      salon_id: string;
      display_name: string;
      pin_hash: string;
      locked_until: Date | null;
    }>(
      'SELECT user_id, salon_id, display_name, pin_hash, locked_until FROM public.owner_login_lookup($1)',
      [phoneE164]
    );
    return res.rows[0] ?? null;
  });

  if (!row) {
    await burnDummyPinCheck(pin);
    return { ok: false, reason: 'INVALID' };
  }

  if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
    return { ok: false, reason: 'LOCKED', lockedUntil: new Date(row.locked_until) };
  }

  const good = await verifyOwnerPin(pin, row.pin_hash);
  const lockedUntil = await withPgTransaction(createPublicFlowLookupActor(), async (client) => {
    const res = await client.query<{ locked_until: Date | null }>(
      'SELECT public.owner_login_record($1, $2) AS locked_until',
      [row.user_id, good]
    );
    return res.rows[0]?.locked_until ?? null;
  });

  if (good) {
    return {
      ok: true,
      user: toOwnerAuthUser({
        user_id: row.user_id,
        salon_id: row.salon_id,
        display_name: row.display_name,
        phone: phoneE164,
      }),
    };
  }
  if (lockedUntil && new Date(lockedUntil).getTime() > Date.now()) {
    return { ok: false, reason: 'LOCKED', lockedUntil: new Date(lockedUntil) };
  }
  return { ok: false, reason: 'INVALID' };
}

/** The public booking code of a salon, read with the caller's own (owner or Founder) identity. */
export async function getSalonPublicProfile(
  salonId: string,
  actor: Parameters<typeof withPgTransaction>[0]
): Promise<{ publicCode: string; salonName: string } | null> {
  return withPgTransaction(actor, async (client) => {
    const res = await client.query<{ public_code: string; salon_name: string }>(
      'SELECT public_code, salon_name FROM public.salons WHERE id = $1',
      [salonId]
    );
    const row = res.rows[0];
    return row ? { publicCode: row.public_code, salonName: row.salon_name } : null;
  });
}
