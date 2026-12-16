import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSpokenBookingEvents,
  isBridalOrGroomService,
  type VoiceBookingSnapshot,
} from '../src/lib/bookingVoiceEvents.js';

const base: VoiceBookingSnapshot = {
  id: 'WC-1001',
  clientName: 'Tariq Mahmood',
  barberName: 'Aslam',
  phone: '+923001112233',
  service: 'Haircut',
  timeSlot: '2026-12-07 · 01:00 PM',
  sourceType: 'WEB_QR',
  status: 'CONFIRMED',
};
const today = () => '2026-12-07';
const mapOf = (...items: VoiceBookingSnapshot[]) => new Map(items.map((b) => [b.id, b]));

test('nothing is spoken on the very first check, even if bookings already exist', () => {
  assert.deepEqual(detectSpokenBookingEvents(null, [base], today), []);
});

test('a new customer booking is announced with its date and time, even when it is for today', () => {
  const events = detectSpokenBookingEvents(mapOf(), [base], today);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, 'APPOINTMENT_CONFIRMED');
  assert.equal(events[0].spokenTime, '2026-12-07 01:00 PM');
});

test('a booking for another day announces the date as well', () => {
  const tomorrow = { ...base, timeSlot: '2026-12-08 · 05:30 PM' };
  const events = detectSpokenBookingEvents(mapOf(), [tomorrow], today);
  assert.equal(events[0].spokenTime, '2026-12-08 05:30 PM');
});

test('bridal and groom bookings get the urgent announcement', () => {
  assert.equal(isBridalOrGroomService('Bridal Makeup + Hair'), true);
  assert.equal(isBridalOrGroomService('Groom Package'), true);
  assert.equal(isBridalOrGroomService('Haircut'), false);
  const events = detectSpokenBookingEvents(mapOf(), [{ ...base, service: 'Bridal Makeup' }], today);
  assert.equal(events[0].eventType, 'URGENT_BRIDAL_GROOM');
});

test('a cancellation and a reschedule are announced once', () => {
  const canceled = { ...base, status: 'CANCELED' };
  const cancelEvents = detectSpokenBookingEvents(mapOf(base), [canceled], today);
  assert.deepEqual(cancelEvents.map((e) => e.eventType), ['APPOINTMENT_CANCELED']);
  assert.deepEqual(detectSpokenBookingEvents(mapOf(canceled), [canceled], today), []);

  const moved = { ...base, timeSlot: '2026-12-07 · 04:00 PM' };
  const moveEvents = detectSpokenBookingEvents(mapOf(base), [moved], today);
  assert.deepEqual(moveEvents.map((e) => e.eventType), ['RESCHEDULE_CONFIRMED']);
  // A reschedule always includes the date, even when it is today.
  assert.equal(moveEvents[0].spokenTime, '2026-12-07 04:00 PM');
});

test('bookings the owner enters at the counter, and unchanged bookings, stay silent', () => {
  assert.deepEqual(detectSpokenBookingEvents(mapOf(), [{ ...base, sourceType: 'OWNER_WALKIN' }], today), []);
  assert.deepEqual(detectSpokenBookingEvents(mapOf(base), [base], today), []);
  assert.deepEqual(detectSpokenBookingEvents(mapOf(), [{ ...base, status: 'COMPLETED' }], today), []);
});
