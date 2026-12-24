import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool, PoolClient } from 'pg';

delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.STAGING_DATABASE_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase0e-offline-test-jwt-secret-key-32bytes';

import {
  DatabaseUnavailableError,
  BookingLifecycleError,
  addChairLock,
  addStylistLeave,
  addWalkInQueueItem,
  getAvailableSlotsAndBarbers,
  getSalonConciergeState,
  removeChairLock,
  removeStylistLeave,
  updateWalkInQueueStatus,
} from '../server/conciergeEngine.js';
import {
  createPublicFlowSalonActor,
  setPgPoolOverrideForTests,
  type PgActorContext,
} from '../server/postgresRepo.js';
import { PgContextError } from '../server/pgContextError.js';

// A dedicated salon id keeps these tests away from every other test's local data.
const SALON = 'phase0e-qa';
const OFFSET_HOURS = 5;
const TARIQ = '00000000-0000-4000-9000-000000000001';
const ALI = '00000000-0000-4000-9000-000000000002';

// Days are computed from "now", so the tests never depend on today's date.
function upcomingTuesday(minDaysAhead = 3): string {
  const d = new Date(Date.now() + minDaysAhead * 86_400_000);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const DAY = upcomingTuesday();
const utc = (hourLocal: number) => `${DAY}T${String(hourLocal - OFFSET_HOURS).padStart(2, '0')}:00:00.000Z`;
const todayLocal = () => new Date(Date.now() + OFFSET_HOURS * 3_600_000).toISOString().slice(0, 10);
const owner: PgActorContext = { role: 'SALON_OWNER', salonId: SALON, userId: 'owner-1' };

type Write = { sql: string; params: unknown[] };

function makePool(seed: {
  busy?: Array<{ stylist_id: string; stylist_name: string; starts_at: string; ends_at: string }>;
  leaves?: Array<{ id: string; stylist_id: string; stylist_name: string; lock_type: string; starts_at: string; ends_at: string; reason: string }>;
}) {
  const writes: Write[] = [];
  let n = 0;
  const nextUuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const client = {
    async query(text: string, params: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (/^(INSERT|UPDATE|DELETE)/i.test(sql)) writes.push({ sql, params });
      if (sql.includes('FROM salons') && sql.includes('timezone_offset_hours')) {
        return {
          rows: [{
            id: SALON, public_code: 'wc_7k9m2p4x8q2a', timezone_offset_hours: OFFSET_HOURS,
            operating_hours: {
              monThuOpen: '11:00 AM', monThuClose: '9:00 PM',
              fridayOpen: '11:00 AM', fridayClose: '9:00 PM',
              satSunOpen: '11:00 AM', satSunClose: '9:00 PM',
            },
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM stylists')) {
        return {
          rows: [
            { id: TARIQ, name: 'Tariq Mehmood', chair_label: 'Chair 1', active: true },
            { id: ALI, name: 'Ali Raza', chair_label: 'Chair 2', active: true },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes('FROM services sv')) {
        return {
          rows: [{ id: 'svc-1', name: 'Haircut', price: 500, duration_mins: 30, buffer_after_mins: 0, active: true, eligible_stylists: [] }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM get_public_stylist_busy_blocks(')) {
        const rows = (seed.busy || []).map((b) => ({ ...b, status: 'CONFIRMED', total_duration_mins: 60 }));
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('FROM stylist_leaves sl')) {
        const rows = seed.leaves || [];
        return { rows, rowCount: rows.length };
      }
      if (/^INSERT INTO stylist_leaves/i.test(sql)) return { rows: [{ id: nextUuid() }], rowCount: 1 };
      if (/^DELETE FROM stylist_leaves/i.test(sql)) return { rows: [], rowCount: 1 };
      if (/SELECT COALESCE\(MAX\(queue_position\)/i.test(sql)) return { rows: [{ next_pos: 1 }], rowCount: 1 };
      if (/^INSERT INTO walk_in_queue/i.test(sql)) {
        return {
          rows: [{ id: nextUuid(), status: 'WAITING', queue_position: 1, created_at: '2026-01-01T10:00:00.000Z' }],
          rowCount: 1,
        };
      }
      if (/^UPDATE walk_in_queue/i.test(sql)) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release() {},
  } as unknown as PoolClient;
  const pool = {
    async connect() { return client; },
    async query(text: string, params?: unknown[]) { return client.query(text, params); },
    async end() {},
  } as unknown as Pool;
  return { pool, writes };
}

async function statusAt(slot: string, stylist: string) {
  const res = await getAvailableSlotsAndBarbers({
    salonId: SALON, date: DAY, durationMins: 30, serviceIds: ['svc-1'],
    actor: createPublicFlowSalonActor(SALON),
  });
  const s = res.slots.find((x) => x.timeSlot === slot);
  if (!s) return 'NO_SLOT';
  const b = s.barbers.find((x) => x.name === stylist)!;
  return b.available ? 'AVAILABLE' : 'BLOCKED';
}

const lockInput = {
  barberName: 'Tariq Mehmood', startTimeSlot: '04:00 PM', endTimeSlot: '05:00 PM',
  startMinutes: 960, endMinutes: 1020, durationMins: 60, source: 'QUICK_PILL' as const,
};

const madeQueueIds: string[] = [];

// Everything below uses its own salon id, so wiping it never touches other data.
async function wipeTestSalon() {
  setPgPoolOverrideForTests(null);
  const st = getSalonConciergeState(SALON);
  for (const l of st.chairLocks) await removeChairLock(SALON, l.id);
  for (const lv of st.stylistLeaves || []) await removeStylistLeave(SALON, lv.id);
}
before(wipeTestSalon);

async function withPool<T>(pool: Pool, fn: () => Promise<T>): Promise<T> {
  setPgPoolOverrideForTests(pool);
  try {
    return await fn();
  } finally {
    setPgPoolOverrideForTests(null);
  }
}

test('(a) a stylist booked 2-3 PM is not offered to another customer at 2 PM', async () => {
  const { pool } = makePool({
    busy: [{ stylist_id: TARIQ, stylist_name: 'Tariq Mehmood', starts_at: utc(14), ends_at: utc(15) }],
  });
  await withPool(pool, async () => {
    assert.equal(await statusAt('02:00 PM', 'Tariq Mehmood'), 'BLOCKED');
    assert.equal(await statusAt('02:00 PM', 'Ali Raza'), 'AVAILABLE');
    assert.equal(await statusAt('03:00 PM', 'Tariq Mehmood'), 'AVAILABLE');
  });
});

test('(b1) a chair lock stored in Postgres blocks that stylist for its window only', async () => {
  const { pool } = makePool({
    leaves: [{
      id: 'l1', stylist_id: TARIQ, stylist_name: 'Tariq Mehmood', lock_type: 'CHAIR_LOCK',
      starts_at: utc(16), ends_at: utc(17), reason: 'Walk-In',
    }],
  });
  await withPool(pool, async () => {
    assert.equal(await statusAt('04:00 PM', 'Tariq Mehmood'), 'BLOCKED');
    assert.equal(await statusAt('04:00 PM', 'Ali Raza'), 'AVAILABLE');
    assert.equal(await statusAt('05:00 PM', 'Tariq Mehmood'), 'AVAILABLE');
  });
});

test('(b2) a walk-in chair lock is written to Postgres as a CHAIR_LOCK row for that stylist and window', async () => {
  const { pool, writes } = makePool({});
  await withPool(pool, async () => {
    const made = await addChairLock(SALON, lockInput, owner);
    const w = writes.find((x) => /^INSERT INTO stylist_leaves/i.test(x.sql));
    assert.ok(w, 'expected an INSERT INTO stylist_leaves');
    assert.equal(w!.params[0], SALON);
    assert.equal(w!.params[1], TARIQ);
    assert.equal(w!.params[2], 'CHAIR_LOCK');
    assert.equal(w!.params[3], `${todayLocal()}T11:00:00.000Z`); // 4 PM local, salon is UTC+5
    assert.equal(w!.params[4], `${todayLocal()}T12:00:00.000Z`); // 5 PM local
    assert.match(made.lock.id, /^[0-9a-f-]{36}$/); // the database id is used everywhere
    assert.ok(made.state.chairLocks.some((l) => l.id === made.lock.id));
  });
});

test('(b3) removing a chair lock deletes the Postgres row, but old local ids never reach Postgres', async () => {
  const { pool, writes } = makePool({});
  await withPool(pool, async () => {
    await removeChairLock(SALON, '00000000-0000-4000-8000-000000000099', owner);
    assert.equal(writes.filter((x) => /^DELETE FROM stylist_leaves/i.test(x.sql)).length, 1);
    await removeChairLock(SALON, 'LCK-1234-AB', owner);
    assert.equal(writes.filter((x) => /^DELETE FROM stylist_leaves/i.test(x.sql)).length, 1);
  });
});

test('(c) a full-day leave is written as a LEAVE row covering the whole local day', async () => {
  const { pool, writes } = makePool({});
  await withPool(pool, async () => {
    const state = await addStylistLeave(SALON, { stylistName: 'Ali Raza', date: DAY, fullDay: true }, owner);
    const w = writes.find((x) => /^INSERT INTO stylist_leaves/i.test(x.sql));
    assert.ok(w, 'expected an INSERT INTO stylist_leaves');
    assert.equal(w!.params[1], ALI);
    assert.equal(w!.params[2], 'LEAVE');
    const startMs = Date.parse(`${DAY}T00:00:00.000Z`) - OFFSET_HOURS * 3_600_000;
    assert.equal(w!.params[3], new Date(startMs).toISOString());
    assert.equal(w!.params[4], new Date(startMs + 24 * 3_600_000).toISOString());
  });
});

test('(c2) a part-day leave uses its own start and end times', async () => {
  const { pool, writes } = makePool({});
  await withPool(pool, async () => {
    const state = await addStylistLeave(
      SALON,
      { stylistName: 'Tariq Mehmood', date: DAY, startTime: '02:00 PM', endTime: '04:00 PM', fullDay: false },
      owner
    );
    const w = writes.find((x) => /^INSERT INTO stylist_leaves/i.test(x.sql));
    assert.ok(w);
    assert.equal(w!.params[3], utc(14));
    assert.equal(w!.params[4], utc(16));
    await assert.rejects(
      addStylistLeave(SALON, { stylistName: 'Tariq Mehmood', date: DAY, startTime: '04:00 PM', endTime: '02:00 PM', fullDay: false }, owner),
      /not valid/
    );
  });
});

test('(c3) removing a leave deletes the Postgres row', async () => {
  const { pool, writes } = makePool({});
  await withPool(pool, async () => {
    await removeStylistLeave(SALON, '00000000-0000-4000-8000-000000000098', owner);
    assert.equal(writes.filter((x) => /^DELETE FROM stylist_leaves/i.test(x.sql)).length, 1);
  });
});

test('(d) walk-in queue: insert, then seat and notify update the Postgres row', async () => {
  const { pool, writes } = makePool({});
  await withPool(pool, async () => {
    const state = await addWalkInQueueItem(
      SALON,
      { clientName: 'Test Walkin', phone: '+923001234567', service: 'Haircut', assignedStaff: 'Ali Raza' },
      owner
    );
    const ins = writes.find((x) => /^INSERT INTO walk_in_queue/i.test(x.sql));
    assert.ok(ins, 'expected an INSERT INTO walk_in_queue');
    assert.equal(ins!.params[4], ALI); // preferred stylist uuid
    const item = state.walkInQueue.find((w) => w.clientName === 'Test Walkin')!;
    assert.match(item.id, /^[0-9a-f-]{36}$/);
    madeQueueIds.push(item.id);

    await updateWalkInQueueStatus(SALON, item.id, 'SEATED', owner);
    await updateWalkInQueueStatus(SALON, item.id, 'NOTIFIED', owner);
    const ups = writes.filter((x) => /^UPDATE walk_in_queue/i.test(x.sql));
    assert.equal(ups.length, 2);
    assert.equal(ups[0].params[2], 'IN_CHAIR');
    assert.equal(ups[1].params[2], 'WAITING');

    await updateWalkInQueueStatus(SALON, 'wq-old-local', 'SEATED', owner); // old local id: no Postgres call
    assert.equal(writes.filter((x) => /^UPDATE walk_in_queue/i.test(x.sql)).length, 2);
  });
});

test('(e) with a database, a missing or non-owner actor is refused and nothing is written', async () => {
  const { pool, writes } = makePool({});
  await withPool(pool, async () => {
    await assert.rejects(addChairLock(SALON, lockInput), (e: unknown) => e instanceof BookingLifecycleError && e.statusCode === 403);
   await assert.rejects(
  addChairLock(SALON, lockInput, { role: 'AGENT', userId: 'agent-1', agentId: 'agent-1' }),
  (e: unknown) => e instanceof PgContextError && e.code === 'PRIVILEGE_ESCALATION'
);
    await assert.rejects(
  addStylistLeave(SALON, { stylistName: 'Ali Raza', date: DAY }, createPublicFlowSalonActor(SALON)),
  (e: unknown) => e instanceof PgContextError && e.code === 'PRIVILEGE_ESCALATION'
);
    assert.equal(writes.length, 0);
  });
});

test('(f) a stylist that is not in Postgres is refused instead of saving a lock that blocks nobody', async () => {
  const { pool, writes } = makePool({});
  const locksBefore = getSalonConciergeState(SALON).chairLocks.length;
  await withPool(pool, async () => {
    await assert.rejects(
      addChairLock(SALON, { ...lockInput, barberName: 'Nobody Here' }, owner),
      (e: unknown) => e instanceof BookingLifecycleError && e.statusCode === 400
    );
    assert.equal(writes.length, 0);
    assert.equal(getSalonConciergeState(SALON).chairLocks.length, locksBefore);
  });
});

test('(g) with no database at all (local tests) the local store still works', async () => {
  const made = await addChairLock(SALON, lockInput);
  assert.match(made.lock.id, /^LCK-/);
  const state = await addWalkInQueueItem(SALON, { clientName: 'Local Walkin', service: 'Haircut' });
  assert.ok(state.walkInQueue.some((w) => w.clientName === 'Local Walkin' && w.id.startsWith('wq-')));
  assert.ok(state.walkInQueue.length > 0);
});

test('(h) in production with no database, saving is refused', async () => {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(
      removeChairLock(SALON, '00000000-0000-4000-8000-000000000097'),
      (e: unknown) => e instanceof DatabaseUnavailableError
    );
  } finally {
    process.env.NODE_ENV = before;
  }
});

// Clean up so these tests never leak into other tests or later runs.
after(async () => {
  await wipeTestSalon();
  for (const id of madeQueueIds) await updateWalkInQueueStatus(SALON, id, 'WAITING');
});
