import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { Pool, PoolClient } from 'pg';

delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.STAGING_DATABASE_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase0c-offline-test-jwt-secret-key-32bytes';
process.env.PG_ACTOR_CONTEXT_SECRET = process.env.PG_ACTOR_CONTEXT_SECRET || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

import { createApiApp } from '../server/app.js';
import {
  createCustomerFlowBooking,
  getAvailableSlotsAndBarbers,
  getCustomerExperienceConfigAsync,
  updateRetentionSettings,
} from '../server/conciergeEngine.js';
import {
  createPublicFlowSalonActor,
  recordBookingInPostgres,
  seedStagingSalonInPostgres,
  setPgPoolOverrideForTests,
} from '../server/postgresRepo.js';
import { canonicalPhoneKey, normalizePhoneToE164 } from '../server/security.js';

interface MockSalon {
  id: string;
  public_code: string;
  salon_name: string;
  owner_name: string;
  whatsapp_phone: string;
  salon_category: 'MENS' | 'LADIES';
  owner_auth_phone: string;
  public_contact_phone: string;
  public_whatsapp_phone: string;
  timezone_iana: string;
  timezone_offset_hours: number;
  currency: string;
  currency_code: string;
  currency_symbol: string;
  default_lang: string;
  enabled_langs: string[];
  package_tier: string;
  plan_tier: string;
  monthly_booking_limit: number;
  billing_status: string;
  address: string;
  google_maps_url: string;
  google_review_url: string;
  operating_hours: Record<string, unknown>;
}

interface MockStylist {
  id: string;
  salon_id: string;
  name: string;
  chair_label: string;
  active: boolean;
}

interface MockService {
  id: string;
  salon_id: string;
  name: string;
  price: number;
  duration_mins: number;
  buffer_after_mins: number;
  active: boolean;
  is_active: boolean;
  translations: Record<string, string>;
}

interface MockClient {
  id: string;
  salon_id: string;
  name: string;
  phone: string;
  phone_e164: string;
  preferred_language: string;
  preferred_lang: string;
  birth_day_month: string;
  birth_date: string;
  last_completed_visit_at: string | null;
  total_visits: number;
}

interface MockDeal {
  id: string;
  salon_id: string;
  title: string;
  description: string;
  discount_type: 'PCT' | 'FIXED' | 'BUNDLE_PRICE';
  discount_value: number;
  service_ids: string[];
  starts_at: string;
  expires_at: string;
  active: boolean;
  created_at: string;
}

interface MockBooking {
  id: string;
  salon_id: string;
  client_id: string;
  stylist_id: string;
  booking_ref: string;
  services_snapshot: unknown[];
  total_price: number;
  total_duration_mins: number;
  starts_at: string;
  ends_at: string;
  status: 'CONFIRMED' | 'IN_CHAIR' | 'COMPLETED' | 'CANCELED';
  source: string;
  idempotency_key: string | null;
  proof_hash: string;
}

function createRepairMockPgPool(seed?: {
  salons?: MockSalon[];
  stylists?: MockStylist[];
  services?: MockService[];
  deals?: MockDeal[];
  clients?: MockClient[];
}) {
  let state = {
    salons: structuredClone(seed?.salons || []),
    stylists: structuredClone(seed?.stylists || []),
    services: structuredClone(seed?.services || []),
    serviceStylists: [] as Array<{ service_id: string; stylist_id: string }>,
    deals: structuredClone(seed?.deals || []),
    clients: structuredClone(seed?.clients || []),
    bookings: [] as MockBooking[],
    bookingAccessTokens: [] as Array<{
      id: string;
      token_hash: string;
      booking_id: string;
      salon_id: string;
      expires_at: string;
      revoked_at: string | null;
    }>,
    bookingAuditLog: [] as Array<{ salon_id: string; booking_id: string; action: string }>,
    counterNotifications: [] as Array<{ salon_id: string; booking_id: string; title: string }>,
  };

  let txBackup: typeof state | null = null;
  let inTx = false;
  let seq = 1;
  let gucs: Record<string, string> = {};
  let scopedGucs: Record<string, string> = {};

  const canSeeSalon = (salonId: string): boolean => {
    const role = gucs['app.current_user_role'];
    const scopedSalon = gucs['app.current_salon_id'];
    if (role === 'FOUNDER') return true;
    return Boolean(scopedSalon) && salonId === scopedSalon;
  };

  const client = {
    async query(text: string, params: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();

      if (sql === 'BEGIN') {
        inTx = true;
        txBackup = structuredClone(state);
        return { rows: [], rowCount: 0 };
      }
      if (sql === 'COMMIT') {
        inTx = false;
        txBackup = null;
        gucs = {};
        scopedGucs = {};
        return { rows: [], rowCount: 0 };
      }
      if (sql === 'ROLLBACK') {
        if (txBackup) state = txBackup;
        inTx = false;
        txBackup = null;
        gucs = {};
        scopedGucs = {};
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("set_config('app.current_user_role'")) {
        assert.equal(inTx, true);
        gucs['app.current_user_role'] = String(params[0] ?? '');
        gucs['app.current_salon_id'] = String(params[1] ?? '');
        gucs['app.current_agent_id'] = String(params[2] ?? '');
        gucs['app.current_user_id'] = String(params[3] ?? '');
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("set_config('app.current_")) {
        assert.equal(inTx, true);
        const matches = [...sql.matchAll(/set_config\('(app\.current_[a-z_]+)', \$(\d+), true\)/g)];
        for (const m of matches) {
          scopedGucs[m[1]] = String(params[Number(m[2]) - 1] ?? '');
        }
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith('SELECT id FROM salons WHERE public_code = $1')) {
        const code = String(params[0]);
        const found = state.salons.find((s) => s.public_code === code);
        return found ? { rows: [{ id: found.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (sql.includes('FROM salons WHERE public_code = $1')) {
        const code = String(params[0]);
        const found = state.salons.find((s) => s.public_code === code);
        return found ? { rows: [found], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (sql.startsWith('SELECT id, public_code, operating_hours FROM salons WHERE id = $1')) {
        const salonId = String(params[0]);
        const found = state.salons.find((s) => s.id === salonId && canSeeSalon(s.id));
        return found ? { rows: [found], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (
        sql.startsWith(
          'SELECT id, public_code, timezone_offset_hours, operating_hours FROM salons WHERE id = $1'
        )
      ) {
        const salonId = String(params[0]);
        const found = state.salons.find((s) => s.id === salonId && canSeeSalon(s.id));
        return found ? { rows: [found], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (sql.startsWith('INSERT INTO salons (')) {
        const salonId = String(params[0]);
        const operatingHours = params[21] ? JSON.parse(String(params[21])) : {};
        const existingIdx = state.salons.findIndex((s) => s.id === salonId);
        const nextSalon: MockSalon = {
          id: salonId,
          public_code: String(params[1]),
          salon_name: String(params[2]),
          owner_name: String(params[3]),
          whatsapp_phone: String(params[4]),
          salon_category: params[5] === 'LADIES' ? 'LADIES' : 'MENS',
          owner_auth_phone: String(params[6]),
          public_contact_phone: String(params[7]),
          public_whatsapp_phone: String(params[8] || params[7]),
          timezone_iana: String(params[9]),
          timezone_offset_hours: Number(params[10] ?? 5),
          currency: String(params[11]),
          currency_code: String(params[11]),
          currency_symbol: String(params[12]),
          default_lang: String(params[13]),
          enabled_langs: Array.isArray(params[14]) ? (params[14] as string[]) : ['en'],
          package_tier: String(params[15]),
          plan_tier: String(params[15]),
          monthly_booking_limit: Number(params[16] ?? 3000),
          billing_status: String(params[17]),
          address: String(params[18] || ''),
          google_maps_url: String(params[19] || ''),
          google_review_url: String(params[20] || ''),
          operating_hours: operatingHours,
        };
        if (existingIdx >= 0) {
          state.salons[existingIdx] = nextSalon;
        } else {
          state.salons.push(nextSalon);
        }
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith('UPDATE salons SET')) {
        const salonId = String(params[0]);
        const s = state.salons.find((x) => x.id === salonId);
        if (s && params[14]) {
          s.operating_hours = JSON.parse(String(params[14]));
        }
        return { rows: [], rowCount: s ? 1 : 0 };
      }

      if (sql.startsWith('SELECT id, name, chair_label, active FROM stylists WHERE salon_id = $1')) {
        const salonId = String(params[0]);
        const rows = state.stylists.filter(
          (st) => st.salon_id === salonId && st.active && canSeeSalon(st.salon_id)
        );
        return { rows, rowCount: rows.length };
      }

      if (sql.startsWith('SELECT id FROM stylists WHERE salon_id = $1')) {
        const salonId = String(params[0]);
        const name = String(params[1] ?? '').trim().toLowerCase();
        const st = state.stylists.find(
          (x) =>
            x.salon_id === salonId &&
            x.active &&
            canSeeSalon(x.salon_id) &&
            x.name.trim().toLowerCase() === name
        );
        return st ? { rows: [{ id: st.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (sql.startsWith('INSERT INTO stylists')) {
        const salonId = String(params[0]);
        const name = String(params[1]);
        let st = state.stylists.find((x) => x.salon_id === salonId && x.name === name);
        if (!st) {
          st = {
            id: `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`,
            salon_id: salonId,
            name,
            chair_label: 'Chair 1',
            active: true,
          };
          state.stylists.push(st);
        } else {
          st.active = true;
        }
        return { rows: [{ id: st.id }], rowCount: 1 };
      }

      if (sql.startsWith('UPDATE stylists')) {
        return { rows: [], rowCount: 1 };
      }

      if (sql.includes('FROM services WHERE salon_id = $1')) {
        const salonId = String(params[0]);
        const cleanName = String(params[1] ?? '').trim().toLowerCase();
        const found = state.services.find(
          (sv) => sv.salon_id === salonId && sv.name.trim().toLowerCase() === cleanName
        );
        return found ? { rows: [{ id: found.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (sql.startsWith('UPDATE services SET')) {
        const [id, price, durationMins, bufferAfterMins, active, translationsJson, salonId] = params as [
          string,
          number,
          number,
          number,
          boolean,
          string,
          string,
        ];
        const sv = state.services.find((x) => x.id === id && x.salon_id === salonId);
        if (sv) {
          sv.price = price;
          sv.duration_mins = durationMins;
          sv.buffer_after_mins = bufferAfterMins;
          sv.active = active;
          sv.is_active = active;
          const parsedT = JSON.parse(translationsJson || '{}');
          if (Object.keys(parsedT).length > 0) sv.translations = parsedT;
        }
        return { rows: [], rowCount: sv ? 1 : 0 };
      }

      if (sql.startsWith('INSERT INTO services')) {
        const [salonId, name, price, durationMins, bufferAfterMins, translationsJson, active] = params as [
          string,
          string,
          number,
          number,
          number,
          string,
          boolean,
        ];
        const newSv: MockService = {
          id: `00000000-0000-4000-a000-${String(++seq).padStart(12, '0')}`,
          salon_id: salonId,
          name,
          price,
          duration_mins: durationMins,
          buffer_after_mins: bufferAfterMins,
          active,
          is_active: active,
          translations: JSON.parse(translationsJson || '{}'),
        };
        state.services.push(newSv);
        return { rows: [{ id: newSv.id }], rowCount: 1 };
      }

      if (sql.startsWith('DELETE FROM service_stylists')) {
        const serviceId = String(params[0]);
        state.serviceStylists = state.serviceStylists.filter((x) => x.service_id !== serviceId);
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith('INSERT INTO service_stylists')) {
        const serviceId = String(params[0]);
        const stylistId = String(params[1]);
        if (
          !state.serviceStylists.some(
            (x) => x.service_id === serviceId && x.stylist_id === stylistId
          )
        ) {
          state.serviceStylists.push({ service_id: serviceId, stylist_id: stylistId });
        }
        return { rows: [], rowCount: 1 };
      }

      if (sql.includes('FROM services sv')) {
        const salonId = String(params[0]);
        const rows = state.services
          .filter((sv) => sv.salon_id === salonId && sv.active && canSeeSalon(sv.salon_id))
          .map((sv) => {
            const elig = state.serviceStylists
              .filter((ss) => ss.service_id === sv.id)
              .map((ss) => state.stylists.find((st) => st.id === ss.stylist_id && st.active)?.name)
              .filter((n): n is string => Boolean(n));
            return {
              id: sv.id,
              name: sv.name,
              price: sv.price,
              duration_mins: sv.duration_mins,
              buffer_after_mins: sv.buffer_after_mins,
              active: sv.active,
              translations: sv.translations,
              eligible_stylists: elig,
            };
          });
        return { rows, rowCount: rows.length };
      }

      if (sql.includes('FROM deals WHERE salon_id = $1')) {
        const salonId = String(params[0]);
        const rows = state.deals.filter(
          (d) =>
            d.salon_id === salonId &&
            d.active &&
            new Date(d.expires_at).getTime() > Date.now() &&
            canSeeSalon(d.salon_id)
        );
        return { rows, rowCount: rows.length };
      }

      if (sql.includes('SELECT upsert_public_booking_client(')) {
        const [salonId, generatedId, name, phoneE164, preferredLang] = params as [
          string,
          string,
          string,
          string,
          string,
        ];
        const key = canonicalPhoneKey(phoneE164);
        let cli = state.clients.find(
          (c) => c.salon_id === salonId && canonicalPhoneKey(c.phone_e164) === key
        );
        if (cli) {
          cli.name = name;
          cli.phone = phoneE164;
          cli.phone_e164 = phoneE164;
          cli.preferred_language = preferredLang;
          cli.preferred_lang = preferredLang;
        } else {
          cli = {
            id: generatedId,
            salon_id: salonId,
            name,
            phone: phoneE164,
            phone_e164: phoneE164,
            preferred_language: preferredLang,
            preferred_lang: preferredLang,
            birth_day_month: '',
            birth_date: '',
            last_completed_visit_at: null,
            total_visits: 0,
          };
          state.clients.push(cli);
        }
        scopedGucs['app.current_client_id'] = cli.id;
        return { rows: [{ id: cli.id }], rowCount: 1 };
      }

      if (sql.includes('FROM clients WHERE salon_id = $1 AND id = $2')) {
        const [salonId, clientId] = params as [string, string];
        if (!canSeeSalon(salonId)) return { rows: [], rowCount: 0 };
        if (
          gucs['app.current_user_role'] === 'PUBLIC_FLOW' &&
          scopedGucs['app.current_client_id'] !== clientId
        ) {
          return { rows: [], rowCount: 0 };
        }
        const cli = state.clients.find((c) => c.salon_id === salonId && c.id === clientId);
        return cli
          ? {
              rows: [
                {
                  id: cli.id,
                  salon_id: cli.salon_id,
                  name: cli.name,
                  phone: cli.phone_e164 || cli.phone,
                  preferred_language: cli.preferred_lang || cli.preferred_language,
                  birth_day_month: cli.birth_day_month || '',
                  last_completed_visit_at: cli.last_completed_visit_at,
                  total_visits: cli.total_visits,
                },
              ],
              rowCount: 1,
            }
          : { rows: [], rowCount: 0 };
      }

      if (sql.includes('FROM get_public_stylist_busy_blocks(')) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.includes('FROM stylist_leaves sl')) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.startsWith('SELECT id FROM bookings WHERE salon_id = $1 AND idempotency_key = $2')) {
        const [salonId, idem] = params as [string, string];
        const found = state.bookings.find(
          (b) => b.salon_id === salonId && b.idempotency_key === idem
        );
        return found ? { rows: [{ id: found.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (sql.startsWith('INSERT INTO bookings ( id, salon_id,')) {
        const [
          id,
          salonId,
          clientId,
          stylistId,
          bookingRef,
          servicesJson,
          totalPrice,
          totalDurationMins,
          startsAt,
          endsAt,
          source,
          idempotencyKey,
          proofHash,
        ] = params as [
          string,
          string,
          string,
          string,
          string,
          string,
          number,
          number,
          string,
          string,
          string,
          string | null,
          string,
        ];
        state.bookings.push({
          id,
          salon_id: salonId,
          client_id: clientId,
          stylist_id: stylistId,
          booking_ref: bookingRef,
          services_snapshot: JSON.parse(servicesJson),
          total_price: totalPrice,
          total_duration_mins: totalDurationMins,
          starts_at: startsAt,
          ends_at: endsAt,
          status: 'CONFIRMED',
          source,
          idempotency_key: idempotencyKey,
          proof_hash: proofHash,
        });
        return { rows: [{ id, usage_counted: true }], rowCount: 1 };
      }

      if (sql.startsWith('INSERT INTO booking_access_tokens')) {
        const [tokenHash, bookingId, salonId, expiresAt] = params as [
          string,
          string,
          string,
          string,
        ];
        state.bookingAccessTokens.push({
          id: `bat-${++seq}`,
          token_hash: tokenHash,
          booking_id: bookingId,
          salon_id: salonId,
          expires_at: expiresAt,
          revoked_at: null,
        });
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith('INSERT INTO booking_audit_log')) {
        state.bookingAuditLog.push({
          salon_id: String(params[0]),
          booking_id: String(params[1]),
          action: 'CREATED',
        });
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith('INSERT INTO counter_notifications')) {
        state.counterNotifications.push({
          salon_id: String(params[0]),
          booking_id: String(params[1]),
          title: String(params[2]),
        });
        return { rows: [], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {},
  } as unknown as PoolClient;

  const pool = {
    async connect() {
      return client;
    },
    async query(text: string, params?: unknown[]) {
      return client.query(text, params);
    },
    async end() {},
  } as unknown as Pool;

  return { pool, state };
}

async function startTestServer() {
  const app = await createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test HTTP server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test('Query 1 & 2: normalizePhoneToE164 rejects local numbers without country code and deduplicates variants', () => {
  const noCode = normalizePhoneToE164('03001234567');
  assert.equal(noCode.ok, false);

  const tooShort = normalizePhoneToE164('+971501');
  assert.equal(tooShort.ok, false);

  const uaeFromTrunkZero = normalizePhoneToE164('+971 050 123 4567');
  const uaeFrom00 = normalizePhoneToE164('00971501234567');
  const uaeFromSplit = normalizePhoneToE164('050 123 4567', '+971');
  const uaeCanonical = normalizePhoneToE164('+971501234567');

  assert.equal(uaeFromTrunkZero.ok, true);
  assert.equal(uaeFrom00.ok, true);
  assert.equal(uaeFromSplit.ok, true);
  assert.equal(uaeCanonical.ok, true);

  if (uaeFromTrunkZero.ok && uaeFrom00.ok && uaeFromSplit.ok && uaeCanonical.ok) {
    assert.equal(uaeFromTrunkZero.e164, '+971501234567');
    assert.equal(uaeFrom00.e164, '+971501234567');
    assert.equal(uaeFromSplit.e164, '+971501234567');
    assert.equal(canonicalPhoneKey(uaeFromTrunkZero.e164), canonicalPhoneKey(uaeCanonical.e164));
  }
});

test('Query 1 & 5: client-profile enforces E.164 country code, deduplicates in Postgres, and customer-experience hydrates ?c= from DB', async () => {
  const mock = createRepairMockPgPool({
    salons: [
      {
        id: '1',
        public_code: 'wc_7k9m2p4x8q2a',
        salon_name: 'Seven Cuts Studio',
        owner_name: 'Tariq Mahmood',
        whatsapp_phone: '+923001112233',
        salon_category: 'MENS',
        owner_auth_phone: '+923001112233',
        public_contact_phone: '+923001112233',
        public_whatsapp_phone: '+923001112233',
        timezone_iana: 'Asia/Karachi',
        timezone_offset_hours: 5,
        currency: 'PKR',
        currency_code: 'PKR',
        currency_symbol: 'PKR ',
        default_lang: 'en',
        enabled_langs: ['en', 'roman_ur', 'ur'],
        package_tier: 'PRO++',
        plan_tier: 'PRO++',
        monthly_booking_limit: 3000,
        billing_status: 'ACTIVE',
        address: 'Plot 42-C, DHA Phase 5, Lahore',
        google_maps_url: 'https://maps.google.com/?q=Seven+Cuts',
        google_review_url: 'https://g.page/r/seven-cuts/review',
        operating_hours: {},
      },
    ],
    stylists: [
      { id: '00000000-0000-4000-9000-000000000001', salon_id: '1', name: 'Master Aslam', chair_label: 'Chair 1', active: true },
    ],
  });
  setPgPoolOverrideForTests(mock.pool);
  const srv = await startTestServer();

  try {
    // Reject local number missing country code
    const badRes = await fetch(`${srv.baseUrl}/api/public/salons/wc_7k9m2p4x8q2a/client-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Omar Tariq', phone: '0501234567' }),
    });
    assert.equal(badRes.status, 400);

    // Save split UAE number with leading 0 -> normalized +971509876543
    const okRes = await fetch(`${srv.baseUrl}/api/public/salons/wc_7k9m2p4x8q2a/client-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Omar Tariq',
        countryCode: '+971',
        phone: '050 987 6543',
        preferredLanguage: 'en',
      }),
    });
    assert.equal(okRes.status, 201);
    const saved = (await okRes.json()) as {
      ok: boolean;
      personalReturningShareUrl: string;
      returningClient: { clientId: string; clientName: string };
      whatsappLinkAutoSent: boolean;
    };
    assert.equal(saved.ok, true);
    assert.equal(saved.whatsappLinkAutoSent, false);
    assert.equal(mock.state.clients.length, 1);
    assert.equal(mock.state.clients[0].phone_e164, '+971509876543');

    // Repeat submission with 00971509876543 must deduplicate to same client
    const dupRes = await fetch(`${srv.baseUrl}/api/public/salons/wc_7k9m2p4x8q2a/client-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Omar Tariq',
        phone: '00971509876543',
        preferredLanguage: 'en',
      }),
    });
    assert.equal(dupRes.status, 201);
    const dupBody = (await dupRes.json()) as { returningClient: { clientId: string } };
    assert.equal(dupBody.returningClient.clientId, saved.returningClient.clientId);
    assert.equal(mock.state.clients.length, 1);

    // Opening ?c= restores returning client from Postgres
    const token = new URL(`http://localhost${saved.personalReturningShareUrl}`).searchParams.get('c')!;
    const cxRes = await fetch(
      `${srv.baseUrl}/api/public/salons/wc_7k9m2p4x8q2a/customer-experience?c=${encodeURIComponent(token)}`
    );
    assert.equal(cxRes.status, 200);
    const cxBody = (await cxRes.json()) as {
      returningClient: { clientId: string; clientName: string } | null;
      barbers: string[];
    };
    assert.equal(cxBody.returningClient?.clientName, 'Omar Tariq');
    assert.ok(cxBody.barbers.includes('Master Aslam'));
  } finally {
    await srv.close();
    setPgPoolOverrideForTests(null);
  }
});

test('Query 4 & 5: partial/empty operating_hours in DB still yield open slots, and owner service edits sync to Postgres', async () => {
  const mock = createRepairMockPgPool({
    salons: [
      {
        id: '1',
        public_code: 'wc_7k9m2p4x8q2a',
        salon_name: 'Seven Cuts Studio',
        owner_name: 'Tariq Mahmood',
        whatsapp_phone: '+923001112233',
        salon_category: 'MENS',
        owner_auth_phone: '+923001112233',
        public_contact_phone: '+923001112233',
        public_whatsapp_phone: '+923001112233',
        timezone_iana: 'Asia/Karachi',
        timezone_offset_hours: 5,
        currency: 'PKR',
        currency_code: 'PKR',
        currency_symbol: 'PKR ',
        default_lang: 'en',
        enabled_langs: ['en', 'roman_ur', 'ur'],
        package_tier: 'PRO++',
        plan_tier: 'PRO++',
        monthly_booking_limit: 3000,
        billing_status: 'ACTIVE',
        address: 'Plot 42-C, DHA Phase 5, Lahore',
        google_maps_url: 'https://maps.google.com/?q=Seven+Cuts',
        google_review_url: 'https://g.page/r/seven-cuts/review',
        operating_hours: { monThuOpen: '', monThuClose: '', fridayOpen: '', fridayClose: '' },
      },
    ],
    stylists: [
      { id: '00000000-0000-4000-9000-000000000001', salon_id: '1', name: 'Master Aslam', chair_label: 'Chair 1', active: true },
    ],
  });
  setPgPoolOverrideForTests(mock.pool);

  try {
    // Owner updates services with custom durationMins
    await updateRetentionSettings(
      '1',
      {
        enabledServices: [
          {
            id: 'svc-custom-1',
            name: 'Signature Beard & Trim',
            durationMins: 40,
            price: 900,
            active: true,
            eligibleStylists: ['Master Aslam'],
          },
        ],
      },
      { role: 'SALON_OWNER', salonId: '1', userId: 'owner-1' }
    );
    assert.equal(mock.state.services.length, 1);
    assert.equal(mock.state.services[0].duration_mins, 40);

    // Public customer config hydrates service & merged operating_hours
    const cfg = await getCustomerExperienceConfigAsync('1');
    assert.equal(cfg.operatingHours.monThuOpen, '11:00 AM');
    assert.equal(cfg.services[0].name, 'Signature Beard & Trim');
    assert.equal(cfg.services[0].durationMins, 40);

    // Availability on a future Monday does NOT collapse to closed/empty despite partial DB operating_hours
    const avail = await getAvailableSlotsAndBarbers({
      salonId: '1',
      date: '2026-12-07',
      durationMins: 40,
      actor: createPublicFlowSalonActor('1'),
    });
    assert.equal(avail.isOpen, true);
    assert.ok(avail.slots.length > 0);
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('Query 5 & 6: missing stylist row returns DB_UNAVAILABLE, while staging seeder creates verified Seven Cuts Studio', async () => {
  // Production guard check
  const prevVercelEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  const prodGuard = await seedStagingSalonInPostgres({
    salonId: '1',
    publicCode: 'wc_7k9m2p4x8q2a',
    salonName: 'Seven Cuts Studio',
    ownerName: 'Tariq Mahmood',
    ownerAuthPhone: '+923001112233',
    publicContactPhone: '+923001112233',
    salonCategory: 'MENS',
    timezoneIana: 'Asia/Karachi',
    timezoneOffsetHours: 5,
    currencyCode: 'PKR',
    currencySymbol: 'PKR ',
    defaultLang: 'en',
    enabledLangs: ['en', 'roman_ur', 'ur'],
    address: 'Plot 42-C, DHA Phase 5, Lahore',
    googleMapsUrl: 'https://maps.google.com/?q=Seven+Cuts',
    googleReviewUrl: 'https://g.page/r/seven-cuts/review',
    operatingHours: {},
    stylists: ['Master Aslam'],
    services: [{ name: 'Master Haircut', price: 600, durationMins: 35 }],
  });
  assert.equal(prodGuard.ok, false);
  if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = prevVercelEnv;

  // Empty DB without seeded stylists/salon -> DB_UNAVAILABLE
  const emptyMock = createRepairMockPgPool();
  setPgPoolOverrideForTests(emptyMock.pool);
  try {
    const missingRes = await recordBookingInPostgres({
      salonPublicCode: 'wc_7k9m2p4x8q2a',
      bookingRef: 'BK-MISSING-1',
      clientName: 'Bilal Ahmed',
      clientPhoneE164: '+923001234567',
      preferredLang: 'en',
      stylistName: 'Master Aslam',
      servicesSnapshot: [{ id: 's1', name: 'Master Haircut', price: 600, durationMins: 35 }],
      totalPrice: 600,
      totalDurationMins: 35,
      startsAtIso: '2026-12-08T08:00:00.000Z',
      endsAtIso: '2026-12-08T08:35:00.000Z',
      source: 'CUSTOMER_FLOW',
      proofHash: 'test-proof-hash',
      billingMonth: '2026-12',
      monthlyLimit: 3000,
      accessTokenHash: 'test-token-hash',
      accessTokenExpiresAtIso: '2026-12-10T08:35:00.000Z',
    });
    assert.equal(missingRes.ok, false);
    if (!missingRes.ok) {
      assert.equal(missingRes.code, 'DB_UNAVAILABLE');
    }

    // Run staging seeder into emptyMock -> populates salon, 4 stylists, 6 services
    const seeded = await seedStagingSalonInPostgres({
      salonId: '1',
      publicCode: 'wc_7k9m2p4x8q2a',
      salonName: 'Seven Cuts Studio',
      ownerName: 'Tariq Mahmood',
      ownerAuthPhone: '+923001112233',
      publicContactPhone: '+923001112233',
      salonCategory: 'MENS',
      timezoneIana: 'Asia/Karachi',
      timezoneOffsetHours: 5,
      currencyCode: 'PKR',
      currencySymbol: 'PKR ',
      defaultLang: 'en',
      enabledLangs: ['en', 'roman_ur', 'ur'],
      address: 'Plot 42-C, DHA Phase 5, Lahore',
      googleMapsUrl: 'https://maps.google.com/?q=Seven+Cuts',
      googleReviewUrl: 'https://g.page/r/seven-cuts/review',
      operatingHours: {
        monThuOpen: '11:00 AM',
        monThuClose: '11:00 PM',
        monThuClosed: false,
      },
      stylists: ['Master Aslam', 'Tariq Mehmood', 'Ali Raza', 'Bilal Tariq'],
      services: [
        { name: 'Master Haircut', price: 600, durationMins: 35 },
        { name: 'Skin Fade', price: 500, durationMins: 30 },
      ],
    });
    assert.equal(seeded.ok, true);
    assert.equal(emptyMock.state.salons.length, 1);
    assert.equal(emptyMock.state.stylists.length, 4);
    assert.equal(emptyMock.state.services.length, 2);

    // Booking now succeeds cleanly through HTTP /flow/book!
    const srv = await startTestServer();
    try {
      const bookRes = await fetch(`${srv.baseUrl}/api/public/salons/wc_7k9m2p4x8q2a/flow/book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceIds: [emptyMock.state.services[0].id],
          appointmentDate: '2026-12-08',
          timeSlot: '02:00 PM',
          barberName: 'Master Aslam',
          countryCode: '+971',
          clientPhone: '050 222 3344',
          clientName: 'Tariq Zayed',
          preferredLanguage: 'en',
        }),
      });
      assert.equal(bookRes.status, 201);
      const bookBody = (await bookRes.json()) as {
        ok: boolean;
        bookingManagementPath?: string;
        personalReturningShareUrl?: string;
        appointment?: { clientPhone: string; barberName: string };
      };
      assert.equal(bookBody.ok, true);
      assert.ok(bookBody.bookingManagementPath?.startsWith('/b/'));
      assert.ok(bookBody.personalReturningShareUrl?.includes('?c='));
      assert.equal(bookBody.appointment?.clientPhone, '+971502223344');
      assert.equal(bookBody.appointment?.barberName, 'Master Aslam');
    } finally {
      await srv.close();
    }
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

function buildSevenCutsMockSalon(overrides?: Partial<MockSalon>): MockSalon {
  return {
    id: '1',
    public_code: 'wc_7k9m2p4x8q2a',
    salon_name: 'Seven Cuts Studio',
    owner_name: 'Tariq Mahmood',
    whatsapp_phone: '+923001112233',
    salon_category: 'MENS',
    owner_auth_phone: '+923001112233',
    public_contact_phone: '+923001112233',
    public_whatsapp_phone: '+923001112233',
    timezone_iana: 'Asia/Karachi',
    timezone_offset_hours: 5,
    currency: 'PKR',
    currency_code: 'PKR',
    currency_symbol: 'PKR ',
    default_lang: 'en',
    enabled_langs: ['en', 'roman_ur', 'ur'],
    package_tier: 'PRO++',
    plan_tier: 'PRO++',
    monthly_booking_limit: 3000,
    billing_status: 'ACTIVE',
    address: 'Plot 42-C, DHA Phase 5, Lahore',
    google_maps_url: 'https://maps.google.com/?q=Seven+Cuts',
    google_review_url: 'https://g.page/r/seven-cuts/review',
    operating_hours: {
      monThuOpen: '11:00 AM',
      monThuClose: '11:00 PM',
      monThuClosed: false,
    },
    ...overrides,
  };
}

test('Service catalogue authority: PG active services sync, zero active PG services clears seeded catalogue', async () => {
  // Seed stale local memory service while PG is disconnected
  setPgPoolOverrideForTests(null);
  await updateRetentionSettings(
    '1',
    {
      enabledServices: [
        {
          id: 's1',
          name: 'Stale Seeded Haircut',
          price: 600,
          durationMins: 35,
          bufferAfterMins: 0,
          active: true,
        },
      ],
    },
    { role: 'SALON_OWNER', salonId: '1', userId: 'owner-1' }
  );

  // 1. PG has active services -> customer-experience & async config return exact PG services
  const activeMock = createRepairMockPgPool({
    salons: [buildSevenCutsMockSalon()],
    stylists: [
      {
        id: '00000000-0000-4000-9000-000000000001',
        salon_id: '1',
        name: 'Master Aslam',
        chair_label: 'Chair 1',
        active: true,
      },
    ],
    services: [
      {
        id: 'pg-svc-1',
        salon_id: '1',
        name: 'Executive Haircut & Wash',
        price: 1150,
        duration_mins: 45,
        buffer_after_mins: 10,
        active: true,
        is_active: true,
        translations: {},
      },
    ],
  });
  setPgPoolOverrideForTests(activeMock.pool);
  const srv = await startTestServer();
  try {
    const cxRes = await fetch(
      `${srv.baseUrl}/api/public/salons/wc_7k9m2p4x8q2a/customer-experience`
    );
    assert.equal(cxRes.status, 200);
    const cxBody = (await cxRes.json()) as {
      services: Array<{ id?: string; name: string; price: number; durationMins: number }>;
    };
    assert.equal(cxBody.services.length, 1);
    assert.equal(cxBody.services[0].id, 'pg-svc-1');
    assert.equal(cxBody.services[0].name, 'Executive Haircut & Wash');
    assert.equal(cxBody.services[0].price, 1150);
    assert.equal(cxBody.services[0].durationMins, 45);
  } finally {
    await srv.close();
    setPgPoolOverrideForTests(null);
  }

  // 2. PG has zero active services (only inactive row) -> public catalogue returns []
  const emptyActiveMock = createRepairMockPgPool({
    salons: [buildSevenCutsMockSalon()],
    stylists: [
      {
        id: '00000000-0000-4000-9000-000000000001',
        salon_id: '1',
        name: 'Master Aslam',
        chair_label: 'Chair 1',
        active: true,
      },
    ],
    services: [
      {
        id: 'pg-svc-inactive',
        salon_id: '1',
        name: 'Archived Service',
        price: 500,
        duration_mins: 30,
        buffer_after_mins: 0,
        active: false,
        is_active: false,
        translations: {},
      },
    ],
  });
  setPgPoolOverrideForTests(emptyActiveMock.pool);
  try {
    const cfg = await getCustomerExperienceConfigAsync('1');
    assert.deepEqual(cfg.services, []);
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('Service catalogue authority: booking rejects stale/inactive/deleted PG services, uses PG price/duration/buffer, and fails safely on DB error', async () => {
  const sharedPgId = '00000000-0000-4000-a000-000000000101';
  const inactivePgId = '00000000-0000-4000-a000-000000000102';

  // Populate local memory with BOTH a stale service ('s1') AND an outdated copy of sharedPgId
  setPgPoolOverrideForTests(null);
  await updateRetentionSettings(
    '1',
    {
      enabledServices: [
        {
          id: 's1',
          name: 'Stale Local Cut',
          price: 400,
          durationMins: 25,
          bufferAfterMins: 0,
          active: true,
        },
        {
          id: sharedPgId,
          name: 'Master Haircut',
          price: 600,
          durationMins: 30,
          bufferAfterMins: 0,
          active: true,
        },
      ],
    },
    { role: 'SALON_OWNER', salonId: '1', userId: 'owner-1' }
  );

  const mock = createRepairMockPgPool({
    salons: [buildSevenCutsMockSalon()],
    stylists: [
      {
        id: '00000000-0000-4000-9000-000000000001',
        salon_id: '1',
        name: 'Master Aslam',
        chair_label: 'Chair 1',
        active: true,
      },
    ],
    services: [
      {
        id: sharedPgId,
        salon_id: '1',
        name: 'Master Haircut',
        price: 1250,
        duration_mins: 50,
        buffer_after_mins: 10,
        active: true,
        is_active: true,
        translations: {},
      },
      {
        id: inactivePgId,
        salon_id: '1',
        name: 'Discontinued Facial',
        price: 1800,
        duration_mins: 45,
        buffer_after_mins: 5,
        active: false,
        is_active: false,
        translations: {},
      },
    ],
  });

  setPgPoolOverrideForTests(mock.pool);
  try {
    // 3. Stale local-only service rejected even when present in local memory
    const staleRes = await createCustomerFlowBooking('1', {
      serviceIds: ['s1'],
      appointmentDate: '2026-12-08',
      timeSlot: '02:00 PM',
      barberName: 'Master Aslam',
      countryCode: '+971',
      clientPhone: '050 222 3344',
      clientName: 'Tariq Zayed',
    });
    assert.equal(staleRes.statusCode, 400);
    assert.equal(staleRes.payload.ok, false);
    if (!staleRes.payload.ok) {
      assert.equal(staleRes.payload.code, 'VALIDATION_ERROR');
    }

    // 3b. Partial mix of valid PG ID + stale ID is also rejected
    const partialStaleRes = await createCustomerFlowBooking('1', {
      serviceIds: [sharedPgId, 's1'],
      appointmentDate: '2026-12-08',
      timeSlot: '02:00 PM',
      barberName: 'Master Aslam',
      countryCode: '+971',
      clientPhone: '050 222 3344',
      clientName: 'Tariq Zayed',
    });
    assert.equal(partialStaleRes.statusCode, 400);

    // 6. Inactive or deleted PG service is rejected
    const inactiveRes = await createCustomerFlowBooking('1', {
      serviceIds: [inactivePgId],
      appointmentDate: '2026-12-08',
      timeSlot: '02:00 PM',
      barberName: 'Master Aslam',
      countryCode: '+971',
      clientPhone: '050 222 3344',
      clientName: 'Tariq Zayed',
    });
    assert.equal(inactiveRes.statusCode, 400);

    const deletedRes = await createCustomerFlowBooking('1', {
      serviceIds: ['00000000-0000-4000-a000-999999999999'],
      appointmentDate: '2026-12-08',
      timeSlot: '02:00 PM',
      barberName: 'Master Aslam',
      countryCode: '+971',
      clientPhone: '050 222 3344',
      clientName: 'Tariq Zayed',
    });
    assert.equal(deletedRes.statusCode, 400);

    // 4 & 5. Valid PG service ID succeeds using PG price (1250), duration (50), and buffer (10 -> 60 total)
    const okRes = await createCustomerFlowBooking('1', {
      serviceIds: [sharedPgId],
      appointmentDate: '2026-12-08',
      timeSlot: '02:00 PM',
      barberName: 'Master Aslam',
      countryCode: '+971',
      clientPhone: '050 222 3344',
      clientName: 'Tariq Zayed',
    });
    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.payload.ok, true);
    if (okRes.payload.ok) {
      assert.ok(okRes.payload.appointment);
      assert.equal(okRes.payload.appointment.price, 1250);
      assert.equal(okRes.payload.appointment.durationMins, 60);
    }
    assert.equal(mock.state.bookings.length, 1);
    assert.equal(mock.state.bookings[0].total_price, 1250);
    assert.equal(mock.state.bookings[0].total_duration_mins, 60);
    assert.deepEqual(mock.state.bookings[0].services_snapshot, [
      {
        id: sharedPgId,
        name: 'Master Haircut',
        price: 1250,
        durationMins: 50,
      },
    ]);
  } finally {
    setPgPoolOverrideForTests(null);
  }

  // 7a. Missing salon snapshot in PG fails safely with 503 DB_UNAVAILABLE without local fallback
  const missingSalonMock = createRepairMockPgPool({ salons: [] });
  setPgPoolOverrideForTests(missingSalonMock.pool);
  try {
    const missingSnapRes = await createCustomerFlowBooking('1', {
      serviceIds: [sharedPgId],
      appointmentDate: '2026-12-08',
      timeSlot: '03:00 PM',
      barberName: 'Master Aslam',
      countryCode: '+971',
      clientPhone: '050 222 3344',
      clientName: 'Tariq Zayed',
    });
    assert.equal(missingSnapRes.statusCode, 503);
    assert.equal(missingSnapRes.payload.ok, false);
    if (!missingSnapRes.payload.ok) {
      assert.equal(missingSnapRes.payload.code, 'DB_UNAVAILABLE');
    }
  } finally {
    setPgPoolOverrideForTests(null);
  }

  // 7b. PG lookup error fails safely with 503 DB_UNAVAILABLE and does NOT fall back to local services
  const failingPool = {
    async connect() {
      throw new Error('simulated postgres connection outage');
    },
    async query() {
      throw new Error('simulated postgres query outage');
    },
    async end() {},
  } as unknown as Pool;
  setPgPoolOverrideForTests(failingPool);
  try {
    const failRes = await createCustomerFlowBooking('1', {
      serviceIds: [sharedPgId],
      appointmentDate: '2026-12-08',
      timeSlot: '03:00 PM',
      barberName: 'Master Aslam',
      countryCode: '+971',
      clientPhone: '050 222 3344',
      clientName: 'Tariq Zayed',
    });
    assert.equal(failRes.statusCode, 503);
    assert.equal(failRes.payload.ok, false);
    if (!failRes.payload.ok) {
      assert.equal(failRes.payload.code, 'DB_UNAVAILABLE');
    }
  } finally {
    setPgPoolOverrideForTests(null);
  }

  // 8. Non-PostgreSQL mode preserves existing local/in-memory config & booking behavior
  await updateRetentionSettings(
    '1',
    {
      enabledServices: [
        {
          id: 'local-cut-1',
          name: 'Local Express Cut',
          price: 700,
          durationMins: 35,
          bufferAfterMins: 5,
          active: true,
        },
      ],
    },
    { role: 'SALON_OWNER', salonId: '1', userId: 'owner-1' }
  );
  const localCfg = await getCustomerExperienceConfigAsync('1');
  assert.equal(localCfg.services.some((s) => s.id === 'local-cut-1'), true);
  const localBookRes = await createCustomerFlowBooking('1', {
    serviceIds: ['local-cut-1'],
    appointmentDate: '2026-12-09',
    timeSlot: '04:00 PM',
    barberName: 'Master Aslam',
    countryCode: '+971',
    clientPhone: '050 777 8899',
    clientName: 'Local Mode Guest',
  });
  assert.equal(localBookRes.statusCode, 201);
  assert.equal(localBookRes.payload.ok, true);
  if (localBookRes.payload.ok) {
    assert.ok(localBookRes.payload.appointment);
    assert.equal(localBookRes.payload.appointment.price, 700);
    assert.equal(localBookRes.payload.appointment.durationMins, 40);
  }
});
