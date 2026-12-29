import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBookingDate } from '../src/lib/bookingDateFormat.js';

test('formats ISO dates as day-month-year', () => {
  assert.equal(formatBookingDate('2030-03-05'), '05-03-2030');
  assert.equal(formatBookingDate('2026-12-29'), '29-12-2026');
});

test('does not change invalid or non-ISO date strings', () => {
  assert.equal(formatBookingDate('tomorrow'), 'tomorrow');
  assert.equal(formatBookingDate('2030-13-05'), '2030-13-05');
  assert.equal(formatBookingDate('2030-02-31'), '2030-02-31');
  assert.equal(formatBookingDate(''), '—');
  assert.equal(formatBookingDate(undefined), '—');
});
