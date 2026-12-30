import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool, PoolClient } from 'pg';

import {
  addStylistLeave,
  cancelBookingByAccessToken,
  createCustomerFlowBooking,
  getAvailableSlotsAndBarbers,
  getBookingByAccessToken,
  getSalonConciergeState,
  removeStylistLeave,
  rescheduleBookingByAccessToken,
  syncSalonBarbers,
  updateRetentionSettings,
} from '../server/conciergeEngine.js';
import {
  derivePgActorFromAuthUser,
  setPgPoolOverrideForTests,
  syncSalonStylistsInPostgres,
} from '../server/postgresRepo.js';
import type { AuthUser } from '../src/types/auth.js';

const originalTestEnv = {
  nodeEnv: process.env.NODE_ENV,
  databaseUrl: process.env.DATABASE_URL,
  postgresUrl: process.env.POSTGRES_URL,
  stagingDatabaseUrl: process.env.STAGING_DATABASE_URL,
};

beforeEach(() => {
  process.env.NODE_ENV = 'test';
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  delete process.env.STAGING_DATABASE_URL;
  setPgPoolOverrideForTests(null);
});

afterEach(() => {
  setPgPoolOverrideForTests(null);
  if (originalTestEnv.nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalTestEnv.nodeEnv;
  if (originalTestEnv.databaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalTestEnv.databaseUrl;
  if (originalTestEnv.postgresUrl === undefined) delete process.env.POSTGRES_URL;
  else process.env.POSTGRES_URL = originalTestEnv.postgresUrl;
  if (originalTestEnv.stagingDatabaseUrl === undefined) delete process.env.STAGING_DATABASE_URL;
  else process.env.STAGING_DATABASE_URL = originalTestEnv.stagingDatabaseUrl;
});

const SALON_ID = '1';
const OWNER_USER: AuthUser = {
  userId: 'usr-salon-1',
  userRole: 'SALON_OWNER',
  displayName: 'Owner 1',
  email: 'owner1@workcraft.local',
  phone: '+923001112233',
  salonId: SALON_ID,
  allowedSalonIds: [SALON_ID],
  agentId: null,
};

async function withNoopPgPool<T>(fn: () => Promise<T>): Promise<T> {
  const client = {
    async query() {
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };
  const pool = { connect: async () => client as unknown as PoolClient } as unknown as Pool;
  setPgPoolOverrideForTests(pool);
  try {
    return await fn();
  } finally {
    setPgPoolOverrideForTests(null);
  }
}

test('syncSalonStylistsInPostgres assigns sequential default chair labels instead of duplicating Chair 1', async () => {
  const insertedChairs: Array<{ name: string; chairLabel: string }> = [];
  const activeRows: Array<{ id: string; name: string; chair_label: string }> = [
    { id: 'sty-1', name: 'Master Aslam', chair_label: 'Chair 1' },
  ];

  const client = {
    async query(sql: string, params: unknown[] = []) {
      const norm = String(sql).replace(/\s+/g, ' ').trim();
      if (norm.includes('SELECT plan_tier FROM salons')) {
        return { rows: [{ plan_tier: 'PRO++' }], rowCount: 1 };
      }
      if (norm.includes('SELECT COUNT(*)::text AS count FROM stylists')) {
        return { rows: [{ count: String(activeRows.length) }], rowCount: 1 };
      }
      if (norm.includes('SELECT chair_label FROM stylists')) {
        return { rows: activeRows.map((r) => ({ chair_label: r.chair_label })), rowCount: activeRows.length };
      }
      if (norm.includes('SELECT id FROM stylists')) {
        const target = String(params[1] || '').toLowerCase();
        const found = activeRows.find((r) => r.name.toLowerCase() === target);
        return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
      }
      if (norm.startsWith('INSERT INTO stylists')) {
        const name = String(params[1]);
        const chairLabel = String(params[2]);
        insertedChairs.push({ name, chairLabel });
        activeRows.push({ id: `sty-${activeRows.length + 1}`, name, chair_label: chairLabel });
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };

  const pool = { connect: async () => client as unknown as PoolClient } as unknown as Pool;
  setPgPoolOverrideForTests(pool);
  try {
    const actor = derivePgActorFromAuthUser(OWNER_USER, { targetSalonId: SALON_ID });
    await syncSalonStylistsInPostgres(SALON_ID, ['Master Aslam', 'Tariq Mehmood', 'Ali Raza'], actor, {
      activeStylistLimit: 7,
      chairAssignments: {},
    });
    assert.deepEqual(insertedChairs, [
      { name: 'Tariq Mehmood', chairLabel: 'Chair 2' },
      { name: 'Ali Raza', chairLabel: 'Chair 3' },
    ]);
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('short leave validation handles same-day rejection and overnight/multi-day window clipping', async () => {
  const initialState = getSalonConciergeState(SALON_ID);
  const originalHours = initialState.settings.operatingHours;
  const originalBarbers = [...initialState.barbers];
  const createdLeaveIds: string[] = [];
  const ownerActor = derivePgActorFromAuthUser(OWNER_USER, { targetSalonId: SALON_ID });

  try {
    syncSalonBarbers(SALON_ID, ['Master Aslam', 'Tariq Mehmood']);
    await withNoopPgPool(() =>
      updateRetentionSettings(
        SALON_ID,
        {
          operatingHours: {
            monThuOpen: '10:00 AM',
            monThuClose: '11:30 PM',
            monThuClosed: false,
            fridayOpen: '10:00 AM',
            fridayClose: '11:30 PM',
            fridayClosed: false,
            satSunOpen: '10:00 AM',
            satSunClose: '11:30 PM',
            satSunClosed: false,
          },
        },
        ownerActor
      )
    );

    await assert.rejects(
      addStylistLeave(SALON_ID, {
        stylistName: 'Master Aslam',
        startDate: '2027-06-10',
        endDate: '2027-06-10',
        fullDay: false,
        startTime: '05:00 PM',
        endTime: '02:00 PM',
      }),
      /not valid/
    );

    const beforeIds = new Set(getSalonConciergeState(SALON_ID).stylistLeaves.map((l) => l.id));
    const afterAdd = await addStylistLeave(SALON_ID, {
      stylistName: 'Master Aslam',
      startDate: '2027-06-10',
      endDate: '2027-06-11',
      fullDay: false,
      startTime: '06:00 PM',
      endTime: '02:00 PM',
      reason: 'Scheduled Off / Leave',
    });
    for (const lv of afterAdd.stylistLeaves) {
      if (!beforeIds.has(lv.id)) createdLeaveIds.push(lv.id);
    }

    const day1 = await getAvailableSlotsAndBarbers({
      salonId: SALON_ID,
      date: '2027-06-10',
      durationMins: 30,
    });
    const day1Morning = day1.slots.find((s) => s.timeSlot === '12:00 PM')?.barbers.find((b) => b.name === 'Master Aslam');
    const day1Evening = day1.slots.find((s) => s.timeSlot === '07:00 PM')?.barbers.find((b) => b.name === 'Master Aslam');
    assert.equal(day1Morning?.available, true);
    assert.equal(day1Evening?.available, false);
    assert.match(day1Evening?.reason || '', /06:00 PM/);

    const day2 = await getAvailableSlotsAndBarbers({
      salonId: SALON_ID,
      date: '2027-06-11',
      durationMins: 30,
    });
    const day2Morning = day2.slots.find((s) => s.timeSlot === '12:00 PM')?.barbers.find((b) => b.name === 'Master Aslam');
    const day2Afternoon = day2.slots.find((s) => s.timeSlot === '03:00 PM')?.barbers.find((b) => b.name === 'Master Aslam');
    assert.equal(day2Morning?.available, false);
    assert.equal(day2Afternoon?.available, true);
    assert.match(day2Morning?.reason || '', /02:00 PM/);
  } finally {
    for (const id of createdLeaveIds) {
      await removeStylistLeave(SALON_ID, id);
    }
    if (originalHours) {
      await withNoopPgPool(() =>
        updateRetentionSettings(SALON_ID, { operatingHours: originalHours }, ownerActor)
      );
    }
    syncSalonBarbers(SALON_ID, originalBarbers);
  }
});

test('9 PM boundary and midnight/past-midnight closing times calculate last bookable slots accurately', async () => {
  const initialState = getSalonConciergeState(SALON_ID);
  const originalHours = initialState.settings.operatingHours;
  const originalBarbers = [...initialState.barbers];
  const ownerActor = derivePgActorFromAuthUser(OWNER_USER, { targetSalonId: SALON_ID });

  try {
    syncSalonBarbers(SALON_ID, ['Master Aslam', 'Tariq Mehmood']);
    // Thursday 2027-06-10 with 9:00 PM close
    await withNoopPgPool(() =>
      updateRetentionSettings(
        SALON_ID,
        {
          operatingHours: {
            monThuOpen: '11:00 AM',
            monThuClose: '09:00 PM',
            monThuClosed: false,
            fridayOpen: '11:00 AM',
            fridayClose: '12:00 AM',
            fridayClosed: false,
            satSunOpen: '11:00 AM',
            satSunClose: '12:30 AM',
            satSunClosed: false,
          },
        },
        ownerActor
      )
    );

    const thu30 = await getAvailableSlotsAndBarbers({
      salonId: SALON_ID,
      date: '2027-06-10',
      durationMins: 30,
    });
    assert.equal(thu30.isOpen, true);
    assert.ok(thu30.slots.some((s) => s.timeSlot === '08:30 PM'), '8:30 PM should fit a 30m slot before 9 PM close');
    assert.ok(!thu30.slots.some((s) => s.timeSlot === '09:00 PM'), '9:00 PM must not be bookable at 9 PM close');

    const thu45 = await getAvailableSlotsAndBarbers({
      salonId: SALON_ID,
      date: '2027-06-10',
      durationMins: 45,
    });
    assert.ok(thu45.slots.some((s) => s.timeSlot === '08:00 PM'));
    assert.ok(!thu45.slots.some((s) => s.timeSlot === '08:30 PM'), '8:30 PM + 45m exceeds 9 PM close');

    // Friday 2027-06-11 midnight close (12:00 AM = 1440)
    const fri30 = await getAvailableSlotsAndBarbers({
      salonId: SALON_ID,
      date: '2027-06-11',
      durationMins: 30,
    });
    assert.equal(fri30.isOpen, true);
    assert.ok(fri30.slots.some((s) => s.timeSlot === '11:30 PM'), '11:30 PM + 30m ends at midnight close');
    assert.ok(!fri30.slots.some((s) => s.timeSlot === '12:00 AM'));

    // Saturday 2027-06-12 past-midnight close (12:30 AM = 1470)
    const sat30 = await getAvailableSlotsAndBarbers({
      salonId: SALON_ID,
      date: '2027-06-12',
      durationMins: 30,
    });
    assert.equal(sat30.isOpen, true);
    assert.ok(sat30.slots.some((s) => s.timeSlot === '12:00 AM'), '12:00 AM + 30m ends at 12:30 AM close');
  } finally {
    if (originalHours) {
      await withNoopPgPool(() =>
        updateRetentionSettings(SALON_ID, { operatingHours: originalHours }, ownerActor)
      );
    }
    syncSalonBarbers(SALON_ID, originalBarbers);
  }
});

test('local booking lookup includes saved services array and reschedule excludes own booking safely', async () => {
  const initialState = getSalonConciergeState(SALON_ID);
  const originalHours = initialState.settings.operatingHours;
  const originalServices = initialState.settings.enabledServices;
  const originalBarbers = [...initialState.barbers];
  const ownerActor = derivePgActorFromAuthUser(OWNER_USER, { targetSalonId: SALON_ID });
  let createdToken: string | undefined;

  try {
    syncSalonBarbers(SALON_ID, ['Master Aslam', 'Tariq Mehmood']);
    await withNoopPgPool(() =>
      updateRetentionSettings(
        SALON_ID,
        {
          operatingHours: {
            monThuOpen: '10:00 AM',
            monThuClose: '10:00 PM',
            monThuClosed: false,
            fridayOpen: '10:00 AM',
            fridayClose: '10:00 PM',
            fridayClosed: false,
            satSunOpen: '10:00 AM',
            satSunClose: '10:00 PM',
            satSunClosed: false,
          },
          enabledServices: [
            { id: 'svc-hair', name: 'Haircut', price: 800, durationMins: 30, active: true },
            { id: 'svc-beard', name: 'Beard Trim', price: 400, durationMins: 20, active: true },
          ],
        },
        ownerActor
      )
    );

    const created = await createCustomerFlowBooking(SALON_ID, {
      serviceIds: ['svc-hair', 'svc-beard'],
      appointmentDate: '2027-07-08',
      timeSlot: '02:00 PM',
      barberName: 'Master Aslam',
      clientPhone: '+923009998877',
      clientName: 'QA Slip Client',
      preferredLanguage: 'en',
    });
    assert.equal(created.payload.ok, true);
    assert.ok(created.payload.bookingManagementToken);
    const token = created.payload.bookingManagementToken;
    createdToken = token;

    const slip = await getBookingByAccessToken(token);
    assert.ok(slip);
    assert.equal(slip!.services?.length, 2);
    assert.deepEqual(
      slip!.services?.map((s) => s.name),
      ['Haircut', 'Beard Trim']
    );

    const resched = await rescheduleBookingByAccessToken(token, {
      appointmentDate: '2027-07-08',
      timeSlot: '02:30 PM',
      barberName: 'Master Aslam',
    });
    assert.equal(resched.ok, true);
    assert.equal(resched.booking?.timeSlot, '02:30 PM');
    assert.equal(resched.booking?.status, 'CONFIRMED');
  } finally {
    if (createdToken) {
      await cancelBookingByAccessToken(createdToken, 'Unit test cleanup');
    }
    if (originalHours) {
      await withNoopPgPool(() =>
        updateRetentionSettings(
          SALON_ID,
          {
            operatingHours: originalHours,
            enabledServices: originalServices,
          },
          ownerActor
        )
      );
    }
    syncSalonBarbers(SALON_ID, originalBarbers);
  }
});
