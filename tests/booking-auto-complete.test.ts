import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_COMPLETE_GRACE_MS,
  selectBookingsDueForAutoComplete,
} from '../src/lib/bookingAutoComplete.js';

// Fixed clock: this test never reads today's date.
const NOW = Date.UTC(2030, 0, 15, 12, 0, 0);
const endedAgo = (mins: number) => NOW - mins * 60 * 1000;

const mk = (id: string, status: string, endsMinsAgo: number, extra: Record<string, unknown> = {}) => ({
  id,
  status,
  scheduledEndMs: endedAgo(endsMinsAgo),
  ...extra,
});

test('auto-complete picks open bookings 15 minutes after they end', () => {
  const due = selectBookingsDueForAutoComplete(
    [mk('a', 'CONFIRMED', 16), mk('b', 'IN_CHAIR', 15), mk('c', 'CONFIRMED', 14)],
    NOW
  );
  assert.deepEqual(due.map((b) => b.id), ['a', 'b']);
  assert.equal(AUTO_COMPLETE_GRACE_MS, 15 * 60 * 1000);
});

test('auto-complete never touches canceled, completed, flagged or unfinished bookings', () => {
  const due = selectBookingsDueForAutoComplete(
    [
      mk('canceled', 'CANCELED', 600),
      mk('done', 'COMPLETED', 600),
      mk('flag', 'CONFIRMED', 600, { flagged: true }),
      mk('flagcancel', 'CONFIRMED', 600, { canceled: true }),
      { id: 'noend', status: 'CONFIRMED' },
      mk('future', 'CONFIRMED', -30),
    ],
    NOW
  );
  assert.deepEqual(due, []);
});

test('auto-complete skips bookings the server already rejected', () => {
  const rows = [mk('x', 'CONFIRMED', 60), mk('y', 'CONFIRMED', 60)];
  const due = selectBookingsDueForAutoComplete(rows, NOW, new Set(['x']));
  assert.deepEqual(due.map((b) => b.id), ['y']);
});
