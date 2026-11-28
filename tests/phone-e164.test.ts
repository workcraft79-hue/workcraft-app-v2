import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhoneE164 } from '../server/security.js';

test('normalizePhoneE164 accepts and canonicalizes international numbers', () => {
  assert.equal(normalizePhoneE164('+92 300 1234567'), '+923001234567');
  assert.equal(normalizePhoneE164('+1 (415) 555-2671'), '+14155552671');
  assert.equal(normalizePhoneE164('+44-20-7946-0958'), '+442079460958');
});

test('normalizePhoneE164 rejects national-only numbers without country code', () => {
  assert.equal(normalizePhoneE164('0300 1234567'), '');
  assert.equal(normalizePhoneE164('3001234567'), '');
  assert.equal(normalizePhoneE164('0092 300 1234567'), '');
});

test('normalizePhoneE164 rejects malformed and out-of-range E.164 values', () => {
  assert.equal(normalizePhoneE164('+0 300 1234567'), '');
  assert.equal(normalizePhoneE164('+92 0300 1234567'), '');
  assert.equal(normalizePhoneE164('+1234567'), '');
  assert.equal(normalizePhoneE164('+1234567890123456'), '');
  assert.equal(normalizePhoneE164('+92abc3001234567'), '');
  assert.equal(normalizePhoneE164(''), '');
});
