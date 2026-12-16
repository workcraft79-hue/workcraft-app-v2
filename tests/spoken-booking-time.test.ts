import test from 'node:test';
import assert from 'node:assert/strict';
import { spokenBookingTime } from '../src/lib/spokenBookingTime.js';

// Fixed dates only: this test never reads today's date.
test('English says day, month, year then the time', () => {
  assert.equal(spokenBookingTime('2030-03-05 01:00 PM', 'en'), '5 March 2030, 1:00 in the afternoon');
});

test('Urdu says day, month, year in Urdu words, then part of day and time', () => {
  assert.equal(spokenBookingTime('2030-12-16 01:00 PM', 'ur'), '16 دسمبر 2030، دوپہر 1:00');
  assert.equal(spokenBookingTime('2030-12-16 05:30 PM', 'ur'), '16 دسمبر 2030، شام 5:30');
  assert.equal(spokenBookingTime('2030-12-16 09:00 AM', 'ur'), '16 دسمبر 2030، صبح 9:00');
});

test('Arabic says day, month, year in Arabic words, then the time', () => {
  assert.equal(spokenBookingTime('2030-12-16 05:30 PM', 'ar'), '16 ديسمبر 2030، 5:30 مساءً');
  assert.equal(spokenBookingTime('2030-12-16 09:00 AM', 'ar'), '16 ديسمبر 2030، 9:00 صباحاً');
});

test('12 AM is night, 12 PM is midday', () => {
  assert.equal(spokenBookingTime('12:30 AM', 'ur'), 'رات 12:30');
  assert.equal(spokenBookingTime('12:30 PM', 'ur'), 'دوپہر 12:30');
  assert.equal(spokenBookingTime('12:30 PM', 'ar'), '12:30 ظهراً');
});

test('English says the part of the day in words, so 12:30 PM is never heard as night', () => {
  assert.equal(spokenBookingTime('12:30 PM', 'en'), '12:30 in the afternoon');
  assert.equal(spokenBookingTime('12:30 AM', 'en'), '12:30 at night');
  assert.equal(spokenBookingTime('09:00 AM', 'en'), '9:00 in the morning');
  assert.equal(spokenBookingTime('06:15 PM', 'en'), '6:15 in the evening');
  assert.equal(spokenBookingTime('09:15 PM', 'en'), '9:15 at night');
});

test('a time with no date is still read with its part of the day', () => {
  assert.equal(spokenBookingTime('01:00 PM', 'en'), '1:00 in the afternoon');
  assert.equal(spokenBookingTime('08:15 PM', 'ur'), 'رات 8:15');
});

test('text that is not a booking time is left unchanged', () => {
  assert.equal(spokenBookingTime('tomorrow', 'ur'), 'tomorrow');
  assert.equal(spokenBookingTime('2030-12-16 · 01:00 PM', 'en'), '16 December 2030, 1:00 in the afternoon');
});
