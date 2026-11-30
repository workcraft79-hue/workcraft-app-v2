import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import type { AuthRole, AuthUser } from '../src/types/auth.js';
import { kvGetJson, kvSetJson } from './kvBridge.js';
import {
  deleteDistributedCounter,
  getDistributedCounter,
  incrementDistributedCounter,
} from './rateLimiter.js';

export const SESSION_COOKIE_NAME = 'wc_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days persistent session
const CUSTOMER_COOKIE_TTL_SECONDS = 60 * 60 * 24 * 180; // 180 days for weeks-later QR returning recognition
const AGENT_INVITE_TTL_MS = 1000 * 60 * 60 * 72; // 72 hours single-use invite expiry

function isProdRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

const AUTH_DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'workcraft-data')
  : path.resolve(process.cwd(), '.data');
const AUTH_USERS_FILE = path.join(AUTH_DATA_DIR, 'auth-users.json');
const FOUNDER_CRED_FILE = path.join(AUTH_DATA_DIR, 'founder-cred.json');
const DEV_JWT_KEY_FILE = path.join(AUTH_DATA_DIR, 'dev-jwt.key');

let cachedDevJwtSecret = '';

// In production, JWT_SECRET (>= 32 chars) MUST be explicitly configured (fail closed if missing).
export function isJwtSecretConfigured(): boolean {
  const configured = (process.env.JWT_SECRET || '').trim();
  if (isProdRuntime()) {
    return configured.length >= 32;
  }
  return true;
}

function getRuntimeJwtSecret(): string {
  const configured = (process.env.JWT_SECRET || '').trim();
  if (configured.length >= 32) return configured;
  if (isProdRuntime()) {
    console.error(
      'CRITICAL SECURITY CONFIG: JWT_SECRET (>= 32 chars) is missing in production. Auth endpoints will fail closed.'
    );
    return '';
  }
  if (cachedDevJwtSecret.length >= 32) return cachedDevJwtSecret;
  // Dev/preview local convenience: persist random dev secret in .data/ so restarts keep dev cookies valid
  try {
    if (fs.existsSync(DEV_JWT_KEY_FILE)) {
      const saved = fs.readFileSync(DEV_JWT_KEY_FILE, 'utf8').trim();
      if (saved.length >= 32) {
        cachedDevJwtSecret = saved;
        return saved;
      }
    }
    if (!fs.existsSync(AUTH_DATA_DIR)) {
      fs.mkdirSync(AUTH_DATA_DIR, { recursive: true });
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(DEV_JWT_KEY_FILE, generated, { mode: 0o600 });
    cachedDevJwtSecret = generated;
    return generated;
  } catch {
    cachedDevJwtSecret = configured || crypto.randomBytes(32).toString('hex');
    return cachedDevJwtSecret;
  }
}

function getRuntimeCookieSigningSecret(): string {
  const dedicated = (process.env.COOKIE_SIGNING_SECRET || '').trim();
  if (dedicated.length >= 32) return dedicated;
  return getRuntimeJwtSecret();
}

const DEV_EPHEMERAL_WEBHOOK_SECRET = crypto.randomBytes(24).toString('hex');
function getRuntimeWebhookSecret(): string {
  const configured = (process.env.WORKCRAFT_WEBHOOK_SECRET || '').trim();
  if (configured) return configured;
  if (isProdRuntime()) return '';
  return DEV_EPHEMERAL_WEBHOOK_SECRET;
}

// -----------------------------------------------------------------------------
// Founder PIN / Salted Scrypt Credential & Fail-Closed Status
// -----------------------------------------------------------------------------

interface PersistedFounderCred {
  salt: string;
  hash: string;
  createdAt: string;
}

function readStoredFounderCred(): PersistedFounderCred | null {
  try {
    if (!fs.existsSync(FOUNDER_CRED_FILE)) return null;
    const raw = fs.readFileSync(FOUNDER_CRED_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedFounderCred>;
    if (typeof parsed?.salt === 'string' && typeof parsed?.hash === 'string') {
      return {
        salt: parsed.salt,
        hash: parsed.hash,
        createdAt: parsed.createdAt || new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function getFounderAuthStatus(): {
  configured: boolean;
  setupRequired: boolean;
  productionMisconfigured: boolean;
  founderPinConfigured: boolean;
  jwtSecretConfigured: boolean;
  missingEnvVars: string[];
} {
  const envPin = (process.env.FOUNDER_PIN || process.env.FOUNDER_ACCESS_KEY || '').trim();
  const hasEnvPin = envPin.length >= 4;
  const hasJwt = isJwtSecretConfigured();
  if (isProdRuntime()) {
    const missingEnvVars: string[] = [];
    if (!hasJwt) missingEnvVars.push('JWT_SECRET');
    if (!hasEnvPin) missingEnvVars.push('FOUNDER_PIN');
    const prodReady = hasEnvPin && hasJwt;
    return {
      configured: prodReady,
      setupRequired: false,
      productionMisconfigured: !prodReady,
      founderPinConfigured: hasEnvPin,
      jwtSecretConfigured: hasJwt,
      missingEnvVars,
    };
  }
  if (hasEnvPin) {
    return {
      configured: true,
      setupRequired: false,
      productionMisconfigured: false,
      founderPinConfigured: true,
      jwtSecretConfigured: true,
      missingEnvVars: [],
    };
  }
  const stored = readStoredFounderCred();
  if (stored) {
    return {
      configured: true,
      setupRequired: false,
      productionMisconfigured: false,
      founderPinConfigured: true,
      jwtSecretConfigured: true,
      missingEnvVars: [],
    };
  }
  return {
    configured: false,
    setupRequired: true,
    productionMisconfigured: false,
    founderPinConfigured: false,
    jwtSecretConfigured: true,
    missingEnvVars: [],
  };
}

export function claimInitialFounderPin(rawPin: string): { ok: true } | { ok: false; error: string } {
  if (isProdRuntime()) {
    return {
      ok: false,
      error: 'Initial PIN setup via UI is disabled in production. Configure FOUNDER_PIN in server environment.',
    };
  }
  const status = getFounderAuthStatus();
  if (!status.setupRequired) {
    return { ok: false, error: 'Founder PIN is already configured.' };
  }
  const clean = (rawPin || '').trim().toUpperCase();
  if (clean.length < 6 || clean.length > 24 || !/^[A-Z0-9!@#$%^&*_-]+$/.test(clean)) {
    return {
      ok: false,
      error: 'Choose a Founder PIN of 6–24 alphanumeric characters.',
    };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(clean, salt, 64).toString('hex');
  try {
    if (!fs.existsSync(AUTH_DATA_DIR)) {
      fs.mkdirSync(AUTH_DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(
      FOUNDER_CRED_FILE,
      JSON.stringify({ salt, hash, createdAt: new Date().toISOString() }, null, 2),
      { mode: 0o600 }
    );
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not persist Founder PIN credential on disk.' };
  }
}

export function verifyFounderPin(candidate: string): boolean {
  const clean = (candidate || '').trim().toUpperCase();
  if (!clean) return false;

  const envPin = (process.env.FOUNDER_PIN || process.env.FOUNDER_ACCESS_KEY || '').trim().toUpperCase();
  if (envPin) {
    const a = crypto.createHash('sha256').update(clean).digest();
    const b = crypto.createHash('sha256').update(envPin).digest();
    return crypto.timingSafeEqual(a, b);
  }

  if (isProdRuntime()) {
    return false;
  }

  const stored = readStoredFounderCred();
  if (!stored) return false;
  try {
    const derived = crypto.scryptSync(clean, stored.salt, 64);
    const expected = Buffer.from(stored.hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export async function checkFounderPinAttemptAllowed(
  clientKey: string
): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }> {
  const rec = await getDistributedCounter(`founder-fail:${clientKey}`);
  if (rec && rec.count >= 5) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, rec.ttlSec || 60),
    };
  }
  return { allowed: true };
}

export async function recordFounderPinFailure(clientKey: string): Promise<void> {
  await incrementDistributedCounter(`founder-fail:${clientKey}`, 60);
}

export async function clearFounderPinFailures(clientKey: string): Promise<void> {
  await deleteDistributedCounter(`founder-fail:${clientKey}`);
}

// -----------------------------------------------------------------------------
// Auth Directory, Multi-Branch Binding & Session Version Rotation
// -----------------------------------------------------------------------------

export interface AuthJwtClaims {
  sub: string;
  user_role: AuthRole;
  salon_id: string | null;
  allowed_salon_ids?: string[];
  agent_id: string | null;
  display_name: string;
  email: string;
  phone: string;
  salon_name?: string;
  sv: number;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

interface StoredUserRecord extends AuthUser {
  badge: string;
}

let currentSessionVersion = 1;

const USER_DIRECTORY: StoredUserRecord[] = [
  {
    userId: 'usr-founder-1',
    userRole: 'FOUNDER',
    displayName: 'Farhan Abid',
    email: 'farhanabidraja1979@gmail.com',
    phone: '+92 300 0000001',
    salonId: null,
    agentId: null,
    badge: 'Founder · All Tenants',
  },
  {
    userId: 'usr-agent-pk-1',
    userRole: 'AGENT',
    displayName: 'Kamran Sheikh',
    email: 'kamran@workcraft.local',
    phone: '+92 301 7788990',
    salonId: null,
    agentId: 'agent-pk-1',
    badge: 'Field Agent · PK (Lahore / Karachi)',
  },
  {
    userId: 'usr-agent-ae-1',
    userRole: 'AGENT',
    displayName: 'Tariq Al-Mansoor',
    email: 'tariq.uae@workcraft.local',
    phone: '+971 50 4455667',
    salonId: null,
    agentId: 'agent-ae-1',
    badge: 'Field Agent · UAE / MENA',
  },
  {
    userId: 'usr-salon-1',
    userRole: 'SALON_OWNER',
    displayName: 'Hamza Malik',
    email: 'hamza@sevencuts.pk',
    phone: '+92 321 8472910',
    salonId: '1',
    allowedSalonIds: ['1'],
    agentId: 'agent-pk-1',
    salonName: 'Seven Cuts Studio',
    badge: 'Salon #1 · Seven Cuts Studio (PRO++)',
  },
  {
    userId: 'usr-salon-2',
    userRole: 'SALON_OWNER',
    displayName: 'Tariq Butt',
    email: 'tariq@royalfade.pk',
    phone: '+92 300 9876543',
    salonId: '2',
    allowedSalonIds: ['2'],
    agentId: 'agent-pk-1',
    salonName: 'Royal Fade Lounge',
    badge: 'Salon #2 · Royal Fade Lounge (STARTER)',
  },
  {
    userId: 'usr-salon-3',
    userRole: 'SALON_OWNER',
    displayName: 'Aslam Khan',
    email: 'aslam@alnoor.ae',
    phone: '+971 50 8923411',
    salonId: '3',
    allowedSalonIds: ['3'],
    agentId: 'agent-ae-1',
    salonName: 'Al-Noor Executive Grooming',
    badge: 'Salon #3 · Al-Noor Grooming (UAE PRO++)',
  },
  {
    userId: 'usr-salon-4',
    userRole: 'SALON_OWNER',
    displayName: 'Oliver Bennett',
    email: 'oliver@mayfairblade.co.uk',
    phone: '+44 7911 123456',
    salonId: '4',
    allowedSalonIds: ['4'],
    agentId: 'agent-uk-1',
    salonName: 'Mayfair Blade & Beard',
    badge: 'Salon #4 · Mayfair Blade (UK STARTER)',
  },
  {
    userId: 'usr-salon-5',
    userRole: 'SALON_OWNER',
    displayName: 'Ayesha Siddiqui',
    email: 'ayesha@noorbeauty.pk',
    phone: '+92 333 4412345',
    salonId: '5',
    allowedSalonIds: ['5'],
    agentId: 'agent-pk-1',
    salonName: 'Noor Beauty Lounge (Ladies Parlor)',
    badge: 'Salon #5 · Noor Beauty Lounge (PRO)',
  },
];

const SALON_AGENT_ASSIGNMENTS = new Map<string, string>([
  ['1', 'agent-pk-1'],
  ['2', 'agent-pk-1'],
  ['3', 'agent-ae-1'],
  ['4', 'agent-uk-1'],
  ['5', 'agent-pk-1'],
]);

function loadPersistedDynamicUsers() {
  try {
    if (!fs.existsSync(AUTH_USERS_FILE)) return;
    const raw = fs.readFileSync(AUTH_USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as {
      users?: StoredUserRecord[];
      assignments?: Array<[string, string]>;
      sessionVersion?: number;
    };
    if (typeof parsed.sessionVersion === 'number' && parsed.sessionVersion >= 1) {
      currentSessionVersion = parsed.sessionVersion;
    }
    if (Array.isArray(parsed.users)) {
      for (const u of parsed.users) {
        if (u?.userId) {
          const idx = USER_DIRECTORY.findIndex((e) => e.userId === u.userId);
          if (idx >= 0) {
            USER_DIRECTORY[idx] = { ...USER_DIRECTORY[idx], ...u };
          } else {
            USER_DIRECTORY.push(u);
          }
        }
      }
    }
    if (Array.isArray(parsed.assignments)) {
      for (const [salonId, agentId] of parsed.assignments) {
        if (salonId && agentId) {
          SALON_AGENT_ASSIGNMENTS.set(salonId, agentId);
        }
      }
    }
  } catch {
    // boot cleanly
  }
}

function persistDynamicUsers() {
  const dynamicUsers = USER_DIRECTORY.filter(
    (u) => u.userId.startsWith('usr-onboard-') || (u.allowedSalonIds && u.allowedSalonIds.length > 1)
  );
  const assignments = Array.from(SALON_AGENT_ASSIGNMENTS.entries());
  try {
    if (!fs.existsSync(AUTH_DATA_DIR)) {
      fs.mkdirSync(AUTH_DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(
      AUTH_USERS_FILE,
      JSON.stringify(
        { users: dynamicUsers, assignments, sessionVersion: currentSessionVersion },
        null,
        2
      ),
      'utf8'
    );
  } catch (err) {
    console.warn('Could not persist dynamic auth users:', err);
  }
  void kvSetJson('wc:auth:v1', {
    users: dynamicUsers,
    assignments,
    sessionVersion: currentSessionVersion,
  });
}

export async function hydrateSecurityStoreFromKv(): Promise<void> {
  const parsed = await kvGetJson<{
    users?: StoredUserRecord[];
    assignments?: Array<[string, string]>;
    sessionVersion?: number;
  }>('wc:auth:v1');
  if (!parsed) return;
  if (typeof parsed.sessionVersion === 'number' && parsed.sessionVersion > currentSessionVersion) {
    currentSessionVersion = parsed.sessionVersion;
  }
  if (Array.isArray(parsed.users)) {
    for (const u of parsed.users) {
      if (u?.userId) {
        const idx = USER_DIRECTORY.findIndex((e) => e.userId === u.userId);
        if (idx >= 0) {
          USER_DIRECTORY[idx] = { ...USER_DIRECTORY[idx], ...u };
        } else {
          USER_DIRECTORY.push(u);
        }
      }
    }
  }
  if (Array.isArray(parsed.assignments)) {
    for (const [salonId, agentId] of parsed.assignments) {
      if (salonId && agentId) {
        SALON_AGENT_ASSIGNMENTS.set(salonId, agentId);
      }
    }
  }
}

loadPersistedDynamicUsers();

export function rotateAllSessions(): number {
  currentSessionVersion += 1;
  persistDynamicUsers();
  return currentSessionVersion;
}

export function getSessionVersion(): number {
  return currentSessionVersion;
}

export function registerSalonAssignment(salonId: string, agentId: string | null) {
  if (salonId && agentId) {
    SALON_AGENT_ASSIGNMENTS.set(salonId, agentId);
    persistDynamicUsers();
  }
}

export function registerSalonOwnerAccount(params: {
  salonId: string;
  salonName: string;
  ownerName: string;
  phone: string;
  agentId?: string | null;
  allowMultiBranch?: boolean;
}): { ok: true; user: AuthUser } | { ok: false; error: string } {
  const cleanPhone = sanitizePhone(params.phone);
  const digits = normalizePhoneDigits(cleanPhone);
  if (digits.length < 7) {
    return { ok: false, error: 'A valid owner contact phone number is required.' };
  }

  const existing = findUserByIdentifier(cleanPhone);
  if (existing) {
    if (params.allowMultiBranch && existing.userRole === 'SALON_OWNER') {
      const nextAllowed = Array.from(
        new Set([...(existing.allowedSalonIds || (existing.salonId ? [existing.salonId] : [])), params.salonId])
      );
      existing.allowedSalonIds = nextAllowed;
      if (params.agentId) {
        SALON_AGENT_ASSIGNMENTS.set(params.salonId, params.agentId);
      }
      persistDynamicUsers();
      return {
        ok: true,
        user: {
          userId: existing.userId,
          userRole: existing.userRole,
          displayName: existing.displayName,
          email: existing.email,
          phone: existing.phone,
          salonId: existing.salonId,
          allowedSalonIds: nextAllowed,
          agentId: existing.agentId,
          salonName: existing.salonName,
          sessionVersion: currentSessionVersion,
        },
      };
    }
    return {
      ok: false,
      error: 'This mobile number is already registered. Please sign in to add another branch.',
    };
  }

  const cleanSalonName = sanitizePlainText(params.salonName, 100) || 'Partner Salon';
  const cleanOwnerName = sanitizePlainText(params.ownerName, 80) || 'Salon Owner';
  const newUser: StoredUserRecord = {
    userId: `usr-onboard-${params.salonId}`,
    userRole: 'SALON_OWNER',
    displayName: cleanOwnerName,
    email: `${params.salonId}@salon.workcraft.local`,
    phone: cleanPhone,
    salonId: params.salonId,
    allowedSalonIds: [params.salonId],
    agentId: params.agentId ?? null,
    salonName: cleanSalonName,
    badge: `Onboarded · ${cleanSalonName}`,
  };
  USER_DIRECTORY.push(newUser);
  if (params.agentId) {
    SALON_AGENT_ASSIGNMENTS.set(params.salonId, params.agentId);
  }
  persistDynamicUsers();

  return {
    ok: true,
    user: {
      userId: newUser.userId,
      userRole: newUser.userRole,
      displayName: newUser.displayName,
      email: newUser.email,
      phone: newUser.phone,
      salonId: newUser.salonId,
      allowedSalonIds: newUser.allowedSalonIds,
      agentId: newUser.agentId,
      salonName: newUser.salonName,
      sessionVersion: currentSessionVersion,
    },
  };
}

export function getSalonsAssignedToAgent(agentId: string): string[] {
  const ids: string[] = [];
  for (const [salonId, assigned] of SALON_AGENT_ASSIGNMENTS.entries()) {
    if (assigned === agentId) ids.push(salonId);
  }
  return ids;
}

export function isSalonAssignedToAgent(salonId: string, agentId: string | null): boolean {
  if (!agentId) return false;
  return SALON_AGENT_ASSIGNMENTS.get(salonId) === agentId;
}

// -----------------------------------------------------------------------------
// Input Sanitization & Masking Helpers
// -----------------------------------------------------------------------------

export function sanitizePlainText(value: unknown, maxLength = 500): string {
  if (typeof value !== 'string') return '';
  let cleaned = value
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\b(?:javascript|vbscript|data):/gi, '')
    .trim();

  if (cleaned.length > maxLength) {
    cleaned = cleaned.slice(0, maxLength).trim();
  }
  return cleaned;
}

export function sanitizeMultilineTemplate(value: unknown, maxLength = 600): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\b(?:javascript|vbscript|data):/gi, '')
    .trim()
    .slice(0, maxLength);
}

export function sanitizePhone(value: unknown, maxLength = 24): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[^\d+\-\s()]/g, '').trim().slice(0, maxLength);
}

export function normalizePhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

// Sorted longest-first so +971 matches before +9 / +97, +44 before +4, etc.
const KNOWN_DIAL_CODES = [
  '971', '974', '973', '968', '966', '965', '962', '961', '880',
  '92', '91', '90', '86', '81', '65', '63', '62', '61', '60',
  '49', '44', '39', '34', '33', '27', '20', '7', '1',
] as const;

export type NormalizedE164Result =
  | {
      ok: true;
      e164: string;
      countryDial: string;
      nationalNumber: string;
    }
  | {
      ok: false;
      error: string;
    };

export function normalizePhoneToE164(
  value: unknown,
  countryCodeHint?: unknown
): NormalizedE164Result {
  const rawInput = typeof value === 'string' ? value.trim() : '';
  const rawDialHint = typeof countryCodeHint === 'string' ? countryCodeHint.trim() : '';

  if (rawInput && !/^\+?[0-9\s().-]+$/.test(rawInput)) {
    return {
      ok: false,
      error: 'Please enter a valid international phone number using digits and a country code.',
    };
  }

  if (!rawInput && !rawDialHint) {
    return {
      ok: false,
      error: 'Please select your country code and enter a valid WhatsApp number.',
    };
  }

  let compact = rawInput.replace(/[\s\-().]/g, '');
  if (compact.startsWith('00')) {
    compact = `+${compact.slice(2)}`;
  }

  if (rawDialHint && !compact.startsWith('+')) {
    const cleanDialDigits = rawDialHint.replace(/\D/g, '');
    if (!cleanDialDigits || cleanDialDigits.startsWith('0') || cleanDialDigits.length > 4) {
      return {
        ok: false,
        error: 'Please select a valid country code (e.g. +971, +92, +44).',
      };
    }
    const localDigits = compact.replace(/\D/g, '').replace(/^0+/, '');
    if (!localDigits) {
      return {
        ok: false,
        error: 'Please enter your mobile number after the country code.',
      };
    }
    compact = `+${cleanDialDigits}${localDigits}`;
  }

  if (!compact.startsWith('+')) {
    return {
      ok: false,
      error: 'Country code is required (e.g. +971 50 123 4567).',
    };
  }

  let digits = compact.slice(1).replace(/\D/g, '');
  let matchedDial = '';

  if (rawDialHint) {
    const hintDigits = rawDialHint.replace(/\D/g, '');
    if (hintDigits && digits.startsWith(hintDigits)) {
      matchedDial = hintDigits;
    }
  }
  if (!matchedDial) {
    matchedDial = KNOWN_DIAL_CODES.find((code) => digits.startsWith(code)) || '';
  }

  if (matchedDial) {
    let national = digits.slice(matchedDial.length);
    // Strip redundant trunk 0 right after country code (e.g. +971050... -> +97150...)
    if (national.startsWith('0')) {
      national = national.replace(/^0+/, '');
    }
    digits = `${matchedDial}${national}`;
  }

  if (!/^[1-9]\d{7,14}$/.test(digits)) {
    return {
      ok: false,
      error: 'Please enter a valid international WhatsApp number with country code (8–15 digits).',
    };
  }

  const countryDial = matchedDial || digits.slice(0, Math.min(3, digits.length - 6));
  const nationalNumber = matchedDial ? digits.slice(matchedDial.length) : digits.slice(countryDial.length);
  if (nationalNumber.length < 6) {
    return {
      ok: false,
      error: 'Please enter your complete mobile number after the country code.',
    };
  }
  if (matchedDial === '92' && !/^3\d{9}$/.test(nationalNumber)) {
    return {
      ok: false,
      error: 'Please enter a valid Pakistani mobile number after +92.',
    };
  }

  return {
    ok: true,
    e164: `+${digits}`,
    countryDial: `+${countryDial}`,
    nationalNumber,
  };
}

export function canonicalPhoneKey(phone: string): string {
  const res = normalizePhoneToE164(phone);
  if (res.ok) return res.e164;
  return (phone || '').replace(/[\s\-().]/g, '');
}

export function maskPhoneNumber(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 4) return '•••';
  const last4 = digits.slice(-4);
  const trimmed = (phone || '').trim();
  const prefixMatch = trimmed.match(/^\+\d{1,3}/);
  const cc = prefixMatch ? prefixMatch[0] : '';
  return cc ? `${cc} ••• •••${last4}` : `••• •••${last4}`;
}

export function sanitizeBirthDate(value: unknown): string {
  if (typeof value !== 'string') return '';
  const match = value.trim().match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!match) return '';
  const day = Number(match[1]);
  const month = Number(match[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return '';
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
}

export function sanitizeHttpUrl(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    return parsed.toString().slice(0, 300);
  } catch {
    return fallback;
  }
}

export function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

// -----------------------------------------------------------------------------
// HS256 Signed JWT Session & Returning Client Token Helpers
// -----------------------------------------------------------------------------

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64');
}

export function signSessionToken(user: AuthUser): string {
  const secret = getRuntimeJwtSecret();
  if (!secret) {
    throw new Error('JWT_SECRET is not configured in production.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: AuthJwtClaims = {
    sub: user.userId,
    user_role: user.userRole,
    salon_id: user.salonId,
    allowed_salon_ids: user.allowedSalonIds,
    agent_id: user.agentId,
    display_name: user.displayName,
    email: user.email,
    phone: user.phone,
    salon_name: user.salonName,
    sv: currentSessionVersion,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const data = `${header}.${payload}`;
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(data).digest()
  );
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): AuthUser | null {
  try {
    const secret = getRuntimeJwtSecret();
    if (!secret) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const data = `${headerB64}.${payloadB64}`;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', secret).update(data).digest()
    );
    const sigBuf = Buffer.from(sigB64);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const claims = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as AuthJwtClaims;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!claims.sub || !claims.user_role || !claims.exp || claims.exp < nowSec) {
      return null;
    }
    if (typeof claims.sv === 'number' && claims.sv !== currentSessionVersion) {
      return null;
    }

    return {
      userId: claims.sub,
      userRole: claims.user_role,
      displayName: claims.display_name,
      email: claims.email,
      phone: claims.phone,
      salonId: claims.salon_id ?? null,
      allowedSalonIds: claims.allowed_salon_ids,
      agentId: claims.agent_id ?? null,
      salonName: claims.salon_name,
      sessionVersion: claims.sv,
    };
  } catch {
    return null;
  }
}

export function signServerBlob<T extends Record<string, unknown>>(payload: T): string {
  const secret = getRuntimeCookieSigningSecret();
  if (!secret) {
    throw new Error('COOKIE_SIGNING_SECRET / JWT_SECRET is not configured in production.');
  }
  const data = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`wc-blob:${data}`).digest()
  );
  return `${data}.${sig}`;
}

export function verifyServerBlob<T extends Record<string, unknown>>(blob: string): T | null {
  try {
    const secret = getRuntimeCookieSigningSecret();
    if (!secret) return null;
    const parts = (blob || '').split('.');
    if (parts.length !== 2) return null;
    const [data, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', secret).update(`wc-blob:${data}`).digest()
    );
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return JSON.parse(base64UrlDecode(data).toString('utf8')) as T;
  } catch {
    return null;
  }
}

export interface CustomerRecognizeTokenClaims extends Record<string, unknown> {
  kind: 'wc-client-recognize';
  salonId: string;
  publicCode: string;
  clientId: string;
  exp: number;
}

export function signCustomerRecognizeToken(params: {
  salonId: string;
  publicCode: string;
  clientId: string;
  ttlSeconds?: number;
}): string {
  const exp = Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? CUSTOMER_COOKIE_TTL_SECONDS);
  return signServerBlob<CustomerRecognizeTokenClaims>({
    kind: 'wc-client-recognize',
    salonId: params.salonId,
    publicCode: params.publicCode,
    clientId: params.clientId,
    exp,
  });
}

export function verifyCustomerRecognizeToken(
  token: string,
  expectedSalonId?: string
): CustomerRecognizeTokenClaims | null {
  const claims = verifyServerBlob<CustomerRecognizeTokenClaims>(token);
  if (!claims || claims.kind !== 'wc-client-recognize') return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!claims.exp || claims.exp < nowSec) return null;
  if (expectedSalonId && claims.salonId !== expectedSalonId) return null;
  return claims;
}

export function getCustomerCookieName(publicCode: string): string {
  const safe = (publicCode || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return `wc_cli_${safe}`;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function appendSetCookie(res: Response, cookieStr: string) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

function buildCookieAttributes(req?: Request, maxAge = SESSION_TTL_SECONDS): string[] {
  const isHttps =
    Boolean(req?.secure) || req?.header('x-forwarded-proto') === 'https' || isProdRuntime();
  if (isHttps) {
    return ['Path=/', 'HttpOnly', 'SameSite=None', 'Secure', 'Partitioned', `Max-Age=${maxAge}`];
  }
  return ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
}

export function setSessionCookie(res: Response, token: string, req?: Request) {
  const attrs = buildCookieAttributes(req, SESSION_TTL_SECONDS);
  appendSetCookie(res, `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${attrs.join('; ')}`);
}

export function clearSessionCookie(res: Response, req?: Request) {
  const attrs = buildCookieAttributes(req, 0);
  appendSetCookie(res, `${SESSION_COOKIE_NAME}=; ${attrs.join('; ')}`);
}

export function setCustomerBrowserCookie(
  res: Response,
  publicCode: string,
  token: string,
  req?: Request
) {
  const cookieName = getCustomerCookieName(publicCode);
  const attrs = buildCookieAttributes(req, CUSTOMER_COOKIE_TTL_SECONDS);
  appendSetCookie(res, `${cookieName}=${encodeURIComponent(token)}; ${attrs.join('; ')}`);
}

export function clearCustomerBrowserCookie(res: Response, publicCode: string, req?: Request) {
  const cookieName = getCustomerCookieName(publicCode);
  const attrs = buildCookieAttributes(req, 0);
  appendSetCookie(res, `${cookieName}=; ${attrs.join('; ')}`);
}

export function verifySameOriginMutation(req: Request): boolean {
  const origin = req.header('origin');
  if (!origin) return true;
  const host = req.header('x-forwarded-host') || req.header('host') || '';
  if (!host) return true;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === host.split(',')[0].trim().toLowerCase();
  } catch {
    return false;
  }
}

// -----------------------------------------------------------------------------
// Standalone Owner / Agent Login Challenge Store (No hardcoded secret bypass)
// -----------------------------------------------------------------------------

interface LoginChallengeRecord {
  challengeId: string;
  userId: string;
  codeHash: string;
  expiresAtMs: number;
  attempts: number;
}

const ownerLoginChallenges = new Map<string, LoginChallengeRecord>();

export function issueOwnerLoginChallenge(rawIdentifier: string):
  | {
      ok: true;
      challengeId: string;
      maskedPhone: string;
      role: AuthRole;
      displayName: string;
      devPreviewCode?: string;
    }
  | { ok: false; error: string } {
  const user = findUserByIdentifier(rawIdentifier);
  if (!user || (user.userRole !== 'SALON_OWNER' && user.userRole !== 'AGENT')) {
    return {
      ok: false,
      error: 'No Salon Owner or Field Agent account matched that phone or email.',
    };
  }

  const code = String(crypto.randomInt(100000, 999999));
  const challengeId = `chl_${crypto.randomBytes(12).toString('hex')}`;
  const codeHash = crypto.createHash('sha256').update(`${challengeId}:${code}`).digest('hex');

  if (ownerLoginChallenges.size > 500) {
    const now = Date.now();
    for (const [k, v] of ownerLoginChallenges.entries()) {
      if (v.expiresAtMs < now) ownerLoginChallenges.delete(k);
    }
  }

  ownerLoginChallenges.set(challengeId, {
    challengeId,
    userId: user.userId,
    codeHash,
    expiresAtMs: Date.now() + 5 * 60_000,
    attempts: 0,
  });

  return {
    ok: true,
    challengeId,
    maskedPhone: maskPhoneNumber(user.phone),
    role: user.userRole,
    displayName: user.displayName,
    devPreviewCode: isProdRuntime() ? undefined : code,
  };
}

export function verifyOwnerLoginChallenge(
  challengeId: string,
  candidateCode: string
): { ok: true; user: AuthUser } | { ok: false; error: string } {
  const rec = ownerLoginChallenges.get((challengeId || '').trim());
  if (!rec) {
    return { ok: false, error: 'Login verification session expired or not found.' };
  }
  if (rec.expiresAtMs < Date.now()) {
    ownerLoginChallenges.delete(rec.challengeId);
    return { ok: false, error: 'Verification code expired. Request a new code.' };
  }
  if (rec.attempts >= 5) {
    ownerLoginChallenges.delete(rec.challengeId);
    return { ok: false, error: 'Too many invalid code attempts. Request a new code.' };
  }
  rec.attempts += 1;

  const cleanCode = (candidateCode || '').trim();
  const candidateHash = crypto.createHash('sha256').update(`${rec.challengeId}:${cleanCode}`).digest();
  const expectedHash = Buffer.from(rec.codeHash, 'hex');
  if (candidateHash.length !== expectedHash.length || !crypto.timingSafeEqual(candidateHash, expectedHash)) {
    return { ok: false, error: 'Incorrect 6-digit verification code.' };
  }

  ownerLoginChallenges.delete(rec.challengeId);
  const userRec = findUserById(rec.userId);
  if (!userRec) {
    return { ok: false, error: 'Account record no longer exists.' };
  }
  return {
    ok: true,
    user: {
      userId: userRec.userId,
      userRole: userRec.userRole,
      displayName: userRec.displayName,
      email: userRec.email,
      phone: userRec.phone,
      salonId: userRec.salonId,
      allowedSalonIds: userRec.allowedSalonIds,
      agentId: userRec.agentId,
      salonName: userRec.salonName,
      sessionVersion: currentSessionVersion,
    },
  };
}

// -----------------------------------------------------------------------------
// Direct Persistent Founder Session + Single-Use Agent Invite Token Store
// -----------------------------------------------------------------------------

export function getFounderSessionUser(): AuthUser {
  const f = USER_DIRECTORY[0];
  return {
    userId: f.userId,
    userRole: f.userRole,
    displayName: f.displayName,
    email: f.email,
    phone: f.phone,
    salonId: f.salonId,
    agentId: f.agentId,
    salonName: f.salonName,
    sessionVersion: currentSessionVersion,
  };
}

export function findUserByIdentifier(rawIdentifier: string): StoredUserRecord | null {
  const cleaned = sanitizePlainText(rawIdentifier, 120);
  if (!cleaned) return null;

  const lowerEmail = cleaned.toLowerCase();
  if (lowerEmail.includes('@')) {
    return USER_DIRECTORY.find((u) => u.email.toLowerCase() === lowerEmail) || null;
  }

  const digits = normalizePhoneDigits(cleaned);
  if (digits.length < 7) return null;

  return (
    USER_DIRECTORY.find((u) => {
      const uDigits = normalizePhoneDigits(u.phone);
      return (
        uDigits === digits ||
        (digits.length >= 9 && uDigits.endsWith(digits.slice(-9)))
      );
    }) || null
  );
}

export function findUserById(userId: string): StoredUserRecord | null {
  return USER_DIRECTORY.find((u) => u.userId === userId) || null;
}

export interface AgentInviteRecord {
  tokenHash: string;
  agentId: string;
  name: string;
  phone: string;
  city: string;
  countryName: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
}

const AGENT_INVITES_FILE = path.join(AUTH_DATA_DIR, 'agent-invites.json');
const agentInvites = new Map<string, AgentInviteRecord>();

function hashInviteToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

function loadPersistedAgentInvites() {
  try {
    if (!fs.existsSync(AGENT_INVITES_FILE)) return;
    const raw = fs.readFileSync(AGENT_INVITES_FILE, 'utf8');
    const list = JSON.parse(raw) as AgentInviteRecord[];
    if (Array.isArray(list)) {
      for (const rec of list) {
        if (rec?.tokenHash) {
          agentInvites.set(rec.tokenHash, rec);
        }
      }
    }
  } catch {
    // Ignore corrupt cache cleanly
  }
}

function persistAgentInvites() {
  try {
    if (!fs.existsSync(AUTH_DATA_DIR)) {
      fs.mkdirSync(AUTH_DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(
      AGENT_INVITES_FILE,
      JSON.stringify(Array.from(agentInvites.values()), null, 2),
      'utf8'
    );
  } catch (err) {
    console.warn('Could not persist agent invites:', err);
  }
}

loadPersistedAgentInvites();

export function createAgentInviteToken(params: {
  agentId?: string;
  name: string;
  phone: string;
  city: string;
  countryName?: string;
}): {
  token: string;
  agentId: string;
  name: string;
  phone: string;
  city: string;
  countryName: string;
  expiresAt: string;
} {
  const cleanName = sanitizePlainText(params.name, 80) || 'Field Agent';
  const cleanPhone = sanitizePhone(params.phone);
  const cleanCity = sanitizePlainText(params.city, 120) || 'Assigned Territory';
  const cleanCountry = sanitizePlainText(params.countryName, 60) || 'Pakistan';
  const agentId =
    sanitizePlainText(params.agentId, 40) ||
    `agent-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = hashInviteToken(rawToken);
  const now = Date.now();
  const expiresAt = new Date(now + AGENT_INVITE_TTL_MS).toISOString();

  agentInvites.set(tokenHash, {
    tokenHash,
    agentId,
    name: cleanName,
    phone: cleanPhone,
    city: cleanCity,
    countryName: cleanCountry,
    createdAt: new Date(now).toISOString(),
    expiresAt,
    usedAt: null,
  });
  persistAgentInvites();

  return {
    token: rawToken,
    agentId,
    name: cleanName,
    phone: cleanPhone,
    city: cleanCity,
    countryName: cleanCountry,
    expiresAt,
  };
}

export function inspectAgentInviteToken(rawToken: string):
  | { valid: true; invite: Omit<AgentInviteRecord, 'tokenHash'> }
  | { valid: false; status: 400 | 404 | 410; error: string } {
  const cleaned = sanitizePlainText(rawToken, 128);
  if (!cleaned || cleaned.length < 16) {
    return { valid: false, status: 400, error: 'Missing or invalid agent invite token.' };
  }
  const tokenHash = hashInviteToken(cleaned);
  const rec = agentInvites.get(tokenHash);
  if (!rec) {
    return { valid: false, status: 404, error: 'Agent invite link not found.' };
  }
  if (rec.usedAt) {
    return {
      valid: false,
      status: 410,
      error: 'This single-use agent invite link has already been used and is permanently locked.',
    };
  }
  if (new Date(rec.expiresAt).getTime() < Date.now()) {
    return { valid: false, status: 410, error: 'This agent invite link has expired.' };
  }
  return {
    valid: true,
    invite: {
      agentId: rec.agentId,
      name: rec.name,
      phone: rec.phone,
      city: rec.city,
      countryName: rec.countryName,
      createdAt: rec.createdAt,
      expiresAt: rec.expiresAt,
      usedAt: rec.usedAt,
    },
  };
}

export function consumeAgentInviteTokenAndRegisterAgent(params: {
  rawToken: string;
  name?: string;
  phone?: string;
  city?: string;
}):
  | { ok: true; user: AuthUser }
  | { ok: false; status: 400 | 404 | 410; error: string } {
  const check = inspectAgentInviteToken(params.rawToken);
  if (!check.valid) {
    return { ok: false, status: check.status, error: check.error };
  }
  const tokenHash = hashInviteToken(params.rawToken);
  const rec = agentInvites.get(tokenHash)!;
  rec.usedAt = new Date().toISOString();
  persistAgentInvites();

  const finalName = sanitizePlainText(params.name, 80) || rec.name;
  const finalPhone = sanitizePhone(params.phone) || rec.phone;
  const finalCity = sanitizePlainText(params.city, 120) || rec.city;

  const userId = `usr-onboard-${rec.agentId}`;
  const existingIdx = USER_DIRECTORY.findIndex(
    (u) => u.userId === userId || (u.userRole === 'AGENT' && u.agentId === rec.agentId)
  );

  const agentRecord: StoredUserRecord = {
    userId,
    userRole: 'AGENT',
    displayName: finalName,
    email: `${rec.agentId}@agent.workcraft.local`,
    phone: finalPhone,
    salonId: null,
    agentId: rec.agentId,
    badge: `Field Agent · ${finalCity}`,
  };

  if (existingIdx >= 0) {
    USER_DIRECTORY[existingIdx] = agentRecord;
  } else {
    USER_DIRECTORY.push(agentRecord);
  }
  persistDynamicUsers();

  return {
    ok: true,
    user: {
      userId: agentRecord.userId,
      userRole: 'AGENT',
      displayName: agentRecord.displayName,
      email: agentRecord.email,
      phone: agentRecord.phone,
      salonId: null,
      agentId: rec.agentId,
      sessionVersion: currentSessionVersion,
    },
  };
}

// -----------------------------------------------------------------------------
// Express Auth & Tenant Isolation Middleware
// -----------------------------------------------------------------------------

export function extractAuthUserFromRequest(req: Request): AuthUser | null {
  const authHeader = req.header('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    const verified = verifySessionToken(bearer);
    if (verified) return verified;
  }

  const cookies = parseCookieHeader(req.header('cookie'));
  const sessionCookie = cookies[SESSION_COOKIE_NAME];
  if (sessionCookie) {
    return verifySessionToken(sessionCookie);
  }
  return null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!isJwtSecretConfigured()) {
    return res.status(503).json({
      error: 'Server authentication is not configured (missing JWT_SECRET).',
    });
  }
  const user = extractAuthUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required. Please open your portal link.' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && !req.header('authorization')) {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Cross-origin cookie mutation rejected.' });
    }
  }
  req.authUser = user;
  return next();
}

export function requireRole(...allowedRoles: AuthRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowedRoles.includes(user.userRole)) {
      return res.status(403).json({ error: 'Forbidden: insufficient role privileges.' });
    }
    return next();
  };
}

export function requireSalonTenantAccess(allowAgentReadOnly = false) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const requestedSalonId = String(req.params.salonId || '').trim();
    if (!requestedSalonId) {
      return res.status(400).json({ error: 'salonId is required.' });
    }

    if (user.userRole === 'FOUNDER') {
      return next();
    }

    if (user.userRole === 'SALON_OWNER') {
      const allowed = new Set<string>([
        ...(user.salonId ? [user.salonId] : []),
        ...(Array.isArray(user.allowedSalonIds) ? user.allowedSalonIds : []),
      ]);
      if (!allowed.has(requestedSalonId)) {
        return res.status(403).json({
          error: 'Forbidden: tenant isolation blocks cross-salon access.',
        });
      }
      return next();
    }

    if (user.userRole === 'AGENT') {
      if (!allowAgentReadOnly) {
        return res.status(403).json({
          error: 'Forbidden: field agents cannot mutate live salon owner operational tables.',
        });
      }
      if (!isSalonAssignedToAgent(requestedSalonId, user.agentId)) {
        return res.status(403).json({
          error: 'Forbidden: salon is not assigned to your agent_id.',
        });
      }
      return next();
    }

    return res.status(403).json({ error: 'Forbidden.' });
  };
}

export function requireWebhookSecret(req: Request, res: Response, next: NextFunction) {
  const expectedSecret = getRuntimeWebhookSecret();
  if (!expectedSecret) {
    return res.status(503).json({
      error: 'Webhook secret not configured on server (WORKCRAFT_WEBHOOK_SECRET).',
    });
  }

  const provided = (req.header('x-workcraft-webhook-secret') || '').trim();
  if (!provided) {
    return res.status(401).json({
      error: 'Unauthorized: missing x-workcraft-webhook-secret header.',
    });
  }

  const providedHash = crypto.createHash('sha256').update(provided).digest();
  const expectedHash = crypto.createHash('sha256').update(expectedSecret).digest();
  if (!crypto.timingSafeEqual(providedHash, expectedHash)) {
    return res.status(401).json({
      error: 'Unauthorized: invalid x-workcraft-webhook-secret header.',
    });
  }

  return next();
}
