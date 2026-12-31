import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Pool, PoolClient } from 'pg';

import {
  BookingLifecycleError,
  getAvailableSlotsAndBarbers,
  getSalonConciergeState,
  getVerifiedClientAppointments,
  listRecentOffHoursAnnouncements,
  updateRetentionSettings,
} from '../server/conciergeEngine.js';
import {
  createPublicFlowSalonActor,
  derivePgActorFromAuthUser,
  setPgPoolOverrideForTests,
} from '../server/postgresRepo.js';
import {
  SESSION_COOKIE_NAME,
  getCustomerCookieName,
  signCustomerRecognizeToken,
  signSessionToken,
} from '../server/security.js';
import { createApiApp } from '../server/app.js';
import {
  formatEmptyOffHoursMessage,
  formatOffHoursAnnouncementText,
  selectNewOffHoursEvents,
} from '../src/lib/offHoursSpeech.js';
import type { AuthUser } from '../src/types/auth.js';
import type { SalonOperatingHours } from '../src/types/concierge.js';

const OWNER_SALON_1: AuthUser = {
  userId: 'usr-sched-owner-1',
  userRole: 'SALON_OWNER',
  displayName: 'Schedule Owner 1',
  email: 'sched1@audit.local',
  phone: '+923001112201',
  salonId: '1',
  allowedSalonIds: ['1'],
  agentId: null,
};

const OWNER_SALON_5: AuthUser = {
  userId: 'usr-sched-owner-5',
  userRole: 'SALON_OWNER',
  displayName: 'Schedule Owner 5',
  email: 'sched5@audit.local',
  phone: '+923001112205',
  salonId: '5',
  allowedSalonIds: ['5'],
  agentId: null,
};

function makeMockPool(handler: (sql: string, params?: unknown[]) => { rows: unknown[]; rowCount?: number }): Pool {
  const client = {
    async query(sql: string, params?: unknown[]) {
      if (/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config)/i.test(sql.trim())) {
        return { rows: [], rowCount: 0 };
      }
      return handler(sql, params);
    },
    release() {},
  } as unknown as PoolClient;
  return {
    async connect() {
      return client;
    },
    async query(sql: string, params?: unknown[]) {
      return handler(sql, params);
    },
  } as unknown as Pool;
}

async function withMockPool<T>(
  handler: (sql: string, params?: unknown[]) => { rows: unknown[]; rowCount?: number },
  fn: () => Promise<T>
): Promise<T> {
  const prevUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://mock:mock@127.0.0.1:5432/mock';
  setPgPoolOverrideForTests(makeMockPool(handler));
  try {
    return await fn();
  } finally {
    setPgPoolOverrideForTests(null);
    if (prevUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevUrl;
  }
}

async function withServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('midnight & past-midnight closes (11:30 PM, 12:00 AM, 12:30 AM) remain OPEN in public availability', async () => {
  const baseHours: SalonOperatingHours = {
    monThuOpen: '11:00 AM',
    monThuClose: '12:00 AM',
    monThuClosed: false,
    fridayOpen: '11:00 AM',
    fridayClose: '12:30 AM',
    fridayBreakStart: '',
    fridayBreakEnd: '',
    fridayClosed: false,
    satSunOpen: '10:30 AM',
    satSunClose: '11:30 PM',
    satSunClosed: false,
  };

  await withMockPool((sql) => {
    if (sql.includes('FROM salons') && sql.includes('operating_hours')) {
      return {
        rows: [
          {
            id: '1',
            public_code: 'wc_test_sched_1',
            timezone_offset_hours: 5,
            operating_hours: baseHours,
          },
        ],
      };
    }
    if (sql.includes('FROM stylists')) {
      return {
        rows: [
          { id: 'st-1', name: 'Ali', chair_label: 'Chair #1', active: true },
          { id: 'st-2', name: 'Bilal', chair_label: 'Chair #2', active: true },
        ],
      };
    }
    if (sql.includes('FROM services')) {
      return {
        rows: [
          {
            id: 'svc-1',
            name: 'Haircut',
            price: 600,
            duration_mins: 30,
            buffer_after_mins: 0,
            active: true,
            eligible_stylists: [],
          },
        ],
      };
    }
    return { rows: [] };
  }, async () => {
    // 2027-01-04 is Monday -> closes 12:00 AM (midnight)
    const mon = await getAvailableSlotsAndBarbers({
      salonId: '1',
      date: '2027-01-04',
      serviceIds: ['svc-1'],
      actor: createPublicFlowSalonActor('1'),
    });
    assert.equal(mon.isOpen, true);
    assert.ok(mon.slots.some((s) => s.timeSlot === '11:30 PM'), 'Monday must include 11:30 PM slot when closing at 12:00 AM');

    // 2027-01-08 is Friday -> closes 12:30 AM (past midnight) and cleared Friday break must NOT revert
    const fri = await getAvailableSlotsAndBarbers({
      salonId: '1',
      date: '2027-01-08',
      serviceIds: ['svc-1'],
      actor: createPublicFlowSalonActor('1'),
    });
    assert.equal(fri.isOpen, true);
    assert.equal(fri.fridayBreakText, undefined, 'Cleared Friday break must stay empty');
    assert.ok(fri.slots.some((s) => s.timeSlot === '01:00 PM'), '01:00 PM must stay bookable when Friday break is cleared');
    assert.ok(fri.slots.some((s) => s.timeSlot === '12:00 AM'), 'Friday past-midnight close must expose 12:00 AM slot');

    // 2027-01-09 is Saturday -> closes 11:30 PM
    const sat = await getAvailableSlotsAndBarbers({
      salonId: '1',
      date: '2027-01-09',
      serviceIds: ['svc-1'],
      actor: createPublicFlowSalonActor('1'),
    });
    assert.equal(sat.isOpen, true);
    assert.ok(sat.slots.some((s) => s.timeSlot === '11:00 PM'), 'Saturday closing at 11:30 PM must include 11:00 PM slot');
    assert.ok(!sat.slots.some((s) => s.timeSlot === '11:30 PM'), '30-min service cannot start at 11:30 PM when closing at 11:30 PM');
  });
});

test('independent weekly hours, multiple breaks, temporary closures, and stylist leave isolation', async () => {
  const complexHours: SalonOperatingHours = {
    monThuOpen: '10:00 AM',
    monThuClose: '08:00 PM',
    monThuClosed: false,
    fridayOpen: '10:00 AM',
    fridayClose: '08:00 PM',
    fridayBreakStart: '01:00 PM',
    fridayBreakEnd: '02:00 PM',
    fridayClosed: false,
    satSunOpen: '10:00 AM',
    satSunClose: '08:00 PM',
    satSunClosed: false,
    weeklyHours: {
      mon: { open: '10:00 AM', close: '08:00 PM', closed: false },
      tue: { open: '10:00 AM', close: '08:00 PM', closed: true },
      wed: { open: '12:00 PM', close: '06:00 PM', closed: false },
      thu: { open: '10:00 AM', close: '08:00 PM', closed: false },
      fri: { open: '10:00 AM', close: '09:00 PM', closed: false },
      sat: { open: '09:00 AM', close: '11:30 PM', closed: false },
      sun: { open: '11:00 AM', close: '07:00 PM', closed: false },
    },
    breaks: [
      { id: 'b-lunch', label: 'Lunch Break', start: '03:00 PM', end: '04:00 PM', enabled: true },
      { id: 'b-custom', label: 'Evening Tea', days: ['wed'], start: '04:30 PM', end: '05:00 PM', enabled: true },
    ],
    temporaryClosures: [
      { id: 'c-multi', startDate: '2027-01-11', endDate: '2027-01-12', fullDay: true, reason: 'Renovation' },
      { id: 'c-partial', startDate: '2027-01-13', endDate: '2027-01-13', fullDay: false, startTime: '01:00 PM', endTime: '02:00 PM', reason: 'Power Maintenance' },
    ],
  };

  await withMockPool((sql) => {
    if (sql.includes('FROM salons') && sql.includes('operating_hours')) {
      return {
        rows: [
          {
            id: '1',
            public_code: 'wc_test_sched_1',
            timezone_offset_hours: 5,
            operating_hours: complexHours,
          },
        ],
      };
    }
    if (sql.includes('FROM stylists')) {
      return {
        rows: [
          { id: 'st-1', name: 'Ali', chair_label: 'Chair #1', active: true },
          { id: 'st-2', name: 'Bilal', chair_label: 'Chair #2', active: true },
        ],
      };
    }
    if (sql.includes('FROM services')) {
      return {
        rows: [
          {
            id: 'svc-1',
            name: 'Haircut',
            price: 600,
            duration_mins: 30,
            buffer_after_mins: 0,
            active: true,
            eligible_stylists: [],
          },
        ],
      };
    }
    if (sql.includes('FROM stylist_leaves')) {
      // Only Ali is on leave 2027-01-13 12:00 PM–01:00 PM PKT (07:00–08:00 UTC)
      return {
        rows: [
          {
            id: 'lv-1',
            stylist_id: 'st-1',
            stylist_name: 'Ali',
            lock_type: 'LEAVE',
            starts_at: '2027-01-13T07:00:00.000Z',
            ends_at: '2027-01-13T08:00:00.000Z',
            reason: 'Dentist',
          },
        ],
      };
    }
    return { rows: [] };
  }, async () => {
    // Tuesday 2027-01-05 is closed independently
    const tue = await getAvailableSlotsAndBarbers({
      salonId: '1',
      date: '2027-01-05',
      serviceIds: ['svc-1'],
      actor: createPublicFlowSalonActor('1'),
    });
    assert.equal(tue.isOpen, false);
    assert.equal(tue.closureType, 'WEEKLY_CLOSED');

    // Full-day multi-day closure 2027-01-11 & 2027-01-12 blocks entire salon with distinct reason
    const monClosed = await getAvailableSlotsAndBarbers({
      salonId: '1',
      date: '2027-01-11',
      serviceIds: ['svc-1'],
      actor: createPublicFlowSalonActor('1'),
    });
    assert.equal(monClosed.isOpen, false);
    assert.equal(monClosed.closureType, 'TEMPORARY_CLOSURE');
    assert.match(monClosed.closedReason || '', /Renovation/);

    // Wednesday 2027-01-13: open 12 PM–6 PM, partial closure 1–2 PM, lunch break 3–4 PM, custom break 4:30–5 PM, Ali on leave 12–1 PM
    const wed = await getAvailableSlotsAndBarbers({
      salonId: '1',
      date: '2027-01-13',
      serviceIds: ['svc-1'],
      actor: createPublicFlowSalonActor('1'),
    });
    assert.equal(wed.isOpen, true);
    const slotTimes = wed.slots.map((s) => s.timeSlot);
    assert.ok(slotTimes.includes('12:00 PM'), '12:00 PM open for Bilal even though Ali is on leave');
    assert.ok(!slotTimes.includes('01:00 PM'), 'Partial salon closure blocks 01:00 PM');
    assert.ok(!slotTimes.includes('03:00 PM'), 'Lunch break blocks 03:00 PM');
    assert.ok(!slotTimes.includes('04:30 PM'), 'Wednesday custom break blocks 04:30 PM');
    assert.ok(slotTimes.includes('05:00 PM'), '05:00 PM remains available after break');

    const noonSlot = wed.slots.find((s) => s.timeSlot === '12:00 PM')!;
    const ali = noonSlot.barbers.find((b) => b.name === 'Ali')!;
    const bilal = noonSlot.barbers.find((b) => b.name === 'Bilal')!;
    assert.equal(ali.available, false, 'Stylist leave must block Ali');
    assert.equal(bilal.available, true, 'Stylist leave must NOT block Bilal');
  });
});

test('updateRetentionSettings rejects invalid schedule ranges and preserves existing bookings', async () => {
  const actor = derivePgActorFromAuthUser(OWNER_SALON_1, { targetSalonId: '1' });
  const beforeCount = getSalonConciergeState('1').appointments.length;

  await withMockPool(() => ({ rows: [], rowCount: 1 }), async () => {
    await assert.rejects(
      () =>
        updateRetentionSettings(
          '1',
          {
            operatingHours: {
              monThuOpen: '11:00 AM',
              monThuClose: '11:00 AM',
              fridayOpen: '11:00 AM',
              fridayClose: '11:00 PM',
              satSunOpen: '11:00 AM',
              satSunClose: '11:00 PM',
            },
          },
          actor
        ),
      (err: unknown) => err instanceof BookingLifecycleError && err.statusCode === 400
    );

    await assert.rejects(
      () =>
        updateRetentionSettings(
          '1',
          {
            operatingHours: {
              monThuOpen: '11:00 AM',
              monThuClose: '11:00 PM',
              fridayOpen: '11:00 AM',
              fridayClose: '11:00 PM',
              fridayBreakStart: '01:00 PM',
              fridayBreakEnd: '',
              satSunOpen: '11:00 AM',
              satSunClose: '11:00 PM',
            },
          },
          actor
        ),
      (err: unknown) => err instanceof BookingLifecycleError && err.statusCode === 400
    );

    await assert.rejects(
      () =>
        updateRetentionSettings(
          '1',
          {
            operatingHours: {
              monThuOpen: '11:00 AM',
              monThuClose: '11:00 PM',
              fridayOpen: '11:00 AM',
              fridayClose: '11:00 PM',
              satSunOpen: '11:00 AM',
              satSunClose: '11:00 PM',
              temporaryClosures: [
                {
                  id: 'bad-closure',
                  startDate: '2027-01-15',
                  endDate: '2027-01-10',
                  fullDay: true,
                  reason: 'Inverted dates',
                },
              ],
            },
          },
          actor
        ),
      (err: unknown) => err instanceof BookingLifecycleError && err.statusCode === 400
    );
  });

  assert.equal(getSalonConciergeState('1').appointments.length, beforeCount);
});

test('My Appointments endpoint enforces verified salon-scoped identity and no-store caching', async () => {
  const state1 = getSalonConciergeState('1');
  const publicCode = state1.settings.publicCode;
  const clientToken = signCustomerRecognizeToken({
    salonId: '1',
    publicCode,
    clientId: 'cli-verified-1',
  });
  const wrongSalonToken = signCustomerRecognizeToken({
    salonId: '5',
    publicCode: getSalonConciergeState('5').settings.publicCode,
    clientId: 'cli-other-5',
  });

  await withMockPool((sql) => {
    if (sql.includes('WHERE public_code = $1')) {
      return {
        rows: [
          {
            id: '1',
            public_code: publicCode,
            salon_name: 'Salon 1',
            salon_category: 'MENS',
            owner_auth_phone: '+923001112201',
            public_contact_phone: '+923001112201',
            public_whatsapp_phone: null,
            timezone_iana: 'Asia/Karachi',
            timezone_offset_hours: 5,
            currency_code: 'PKR',
            currency_symbol: 'Rs.',
            default_lang: 'en',
            enabled_langs: ['en', 'ur'],
            plan_tier: 'PRO',
            monthly_booking_limit: 1000,
            billing_status: 'ACTIVE',
            whatsapp_addon_enabled: false,
            address: 'Main Blvd',
            google_maps_url: '',
            google_review_url: '',
          },
        ],
      };
    }
    if (sql.includes('SELECT id, public_code, timezone_iana FROM salons')) {
      return { rows: [{ id: '1', public_code: publicCode, timezone_iana: 'Asia/Karachi' }] };
    }
    if (sql.includes('FROM clients')) {
      return { rows: [{ id: 'cli-verified-1', name: 'Ayesha', phone: '+923001234567' }] };
    }
    if (sql.includes('FROM bookings b')) {
      return {
        rows: [
          {
            id: 'bk-1',
            salon_id: '1',
            public_code: publicCode,
            salon_name: 'Salon 1',
            public_contact_phone: '+923001112201',
            public_whatsapp_phone: null,
            whatsapp_phone: '+923001112201',
            timezone_offset_hours: 5,
            currency_symbol: 'Rs.',
            default_lang: 'en',
            address: 'Main Blvd',
            google_maps_url: '',
            google_review_url: '',
            client_id: 'cli-verified-1',
            client_name: 'Ayesha',
            client_phone: '+923001234567',
            preferred_language: 'en',
            stylist_id: 'st-1',
            stylist_name: 'Ali',
            booking_ref: 'WC-1001',
            services_snapshot: [{ name: 'Haircut', price: 600, durationMins: 30 }],
            total_price: 600,
            total_duration_mins: 30,
            starts_at: '2027-01-15T09:00:00.000Z',
            ends_at: '2027-01-15T09:30:00.000Z',
            status: 'CONFIRMED',
            source: 'WEB_QR',
            deal_id: null,
            idempotency_key: null,
            proof_hash: 'hash-1',
            completed_at: null,
            created_at: '2026-12-30T08:00:00.000Z',
          },
        ],
      };
    }
    return { rows: [] };
  }, async () => {
    await withServer(async (baseUrl) => {
      // 1. Unauthenticated caller rejected (401) with no-store
      const unauth = await fetch(`${baseUrl}/api/public/salons/${encodeURIComponent(publicCode)}/my-appointments`);
      assert.equal(unauth.status, 401);
      assert.match(unauth.headers.get('cache-control') || '', /no-store/i);

      // 2. Cross-salon token rejected (401)
      const cross = await fetch(`${baseUrl}/api/public/salons/${encodeURIComponent(publicCode)}/my-appointments`, {
        headers: { cookie: `${getCustomerCookieName(publicCode)}=${encodeURIComponent(wrongSalonToken)}` },
      });
      assert.equal(cross.status, 401);

      // 3. Verified customer cookie returns ONLY that customer's booking + management link
      const okRes = await fetch(`${baseUrl}/api/public/salons/${encodeURIComponent(publicCode)}/my-appointments`, {
        headers: { cookie: `${getCustomerCookieName(publicCode)}=${encodeURIComponent(clientToken)}` },
      });
      assert.equal(okRes.status, 200);
      assert.match(okRes.headers.get('cache-control') || '', /no-store/i);
      const data = await okRes.json();
      assert.equal(data.authenticated, true);
      assert.equal(data.appointments.length, 1);
      assert.equal(data.appointments[0].bookingRef, 'WC-1001');
      assert.equal(data.appointments[0].canManage, true);
      assert.ok(String(data.appointments[0].bookingManagementPath).startsWith('/b/'));
    });

    // Direct helper cross-check
    const direct = await getVerifiedClientAppointments('1', 'cli-verified-1');
    assert.equal(direct.authenticated, true);
    assert.equal(direct.appointments[0].bookingRef, 'WC-1001');
  });
});

test('off-hours 30-min announcements enforce window, dedup, language formatting, and tenant isolation', async () => {
  const now = Date.now();
  const recentIso = new Date(now - 10 * 60000).toISOString();
  const oldIso = new Date(now - 45 * 60000).toISOString();

  const sampleEvents = [
    {
      id: 'ev-recent-1',
      bookingId: 'bk-1',
      bookingRef: 'WC-201',
      action: 'CREATED' as const,
      actorType: 'CUSTOMER' as const,
      clientName: 'Usman',
      barberName: 'Ali',
      serviceText: 'Haircut',
      appointmentDate: '2027-01-15',
      timeSlot: '02:00 PM',
      createdAt: recentIso,
      note: 'Created by customer',
    },
    {
      id: 'ev-old-1',
      bookingId: 'bk-2',
      bookingRef: 'WC-202',
      action: 'CANCELED' as const,
      actorType: 'CUSTOMER' as const,
      clientName: 'Old',
      barberName: 'Bilal',
      serviceText: 'Shave',
      appointmentDate: '2027-01-15',
      timeSlot: '04:00 PM',
      createdAt: oldIso,
      note: 'Old event outside 30 mins',
    },
  ];

  // Window filter + dedup
  const firstPass = selectNewOffHoursEvents(sampleEvents, new Set(), now, 30);
  assert.equal(firstPass.length, 1);
  assert.equal(firstPass[0].id, 'ev-recent-1');
  const secondPass = selectNewOffHoursEvents(sampleEvents, new Set(['ev-recent-1']), now, 30);
  assert.equal(secondPass.length, 0);

  // Localized speech strings
  assert.match(formatOffHoursAnnouncementText(sampleEvents[0], 'en'), /New booking: Usman booked Haircut with Ali/);
  assert.match(formatOffHoursAnnouncementText(sampleEvents[0], 'ur'), /نئی بکنگ: Usman/);
  assert.match(formatOffHoursAnnouncementText(sampleEvents[0], 'ar'), /حجز جديد: Usman/);
  assert.match(formatEmptyOffHoursMessage('en'), /30 minutes/);
  assert.match(formatEmptyOffHoursMessage('ur'), /تیس منٹ/);
  assert.match(formatEmptyOffHoursMessage('ar'), /الثلاثين دقيقة/);

  // Backend endpoint + cross-tenant isolation
  await withMockPool((sql) => {
    if (sql.includes('SELECT timezone_iana, default_lang')) {
      return { rows: [{ timezone_iana: 'Asia/Karachi', default_lang: 'ur' }] };
    }
    if (sql.includes('FROM booking_audit_log bal')) {
      return {
        rows: [
          {
            id: 'aud-1',
            booking_id: 'bk-1',
            booking_ref: 'WC-201',
            action: 'RESCHEDULED',
            actor_type: 'CUSTOMER',
            client_name: 'Usman',
            stylist_name: 'Ali',
            services_snapshot: [{ name: 'Haircut', price: 600, durationMins: 30 }],
            starts_at: '2027-01-15T09:00:00.000Z',
            timezone_offset_hours: 5,
            new_state: { summary: 'Moved to 02:00 PM' },
            created_at: recentIso,
          },
        ],
      };
    }
    return { rows: [] };
  }, async () => {
    // Owner 5 cannot read Salon 1 announcements
    await assert.rejects(
      () => listRecentOffHoursAnnouncements('1', derivePgActorFromAuthUser(OWNER_SALON_5, { targetSalonId: '5' }), 30),
      (err: unknown) => Boolean(err && (err as { code?: string }).code === 'FORBIDDEN_TENANT')
    );

    const owner1Token = signSessionToken(OWNER_SALON_1);
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/salons/1/announcements/recent?windowMinutes=30`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(owner1Token)}` },
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('cache-control') || '', /no-store/i);
      const body = await res.json();
      assert.equal(body.defaultLang, 'ur');
      assert.equal(body.events.length, 1);
      assert.equal(body.events[0].action, 'RESCHEDULED');
      assert.equal(body.events[0].clientName, 'Usman');
    });
  });
});
