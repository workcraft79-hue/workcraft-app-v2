import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhoneToE164 } from '../server/security.js';

function e164(value: string): string {
  const result = normalizePhoneToE164(value);
  return result.ok ? result.e164 : '';
}

test('normalizePhoneToE164 accepts and canonicalizes international numbers', () => {
  assert.equal(e164('+92 300 1234567'), '+923001234567');
  assert.equal(e164('+1 (415) 555-2671'), '+14155552671');
  assert.equal(e164('+44-20-7946-0958'), '+442079460958');
  assert.equal(e164('0092 300 1234567'), '+923001234567');
  assert.equal(e164('+92 0300 1234567'), '+923001234567');
});

test('normalizePhoneToE164 rejects national-only numbers without country code', () => {
  assert.equal(e164('0300 1234567'), '');
  assert.equal(e164('3001234567'), '');
});

test('normalizePhoneToE164 rejects malformed and out-of-range values', () => {
  assert.equal(e164('+0 300 1234567'), '');
  assert.equal(e164('+1234567'), '');
  assert.equal(e164('+1234567890123456'), '');
  assert.equal(e164('+92abc3001234567'), '');
  assert.equal(e164('++923001234567'), '');
  assert.equal(e164(''), '');
});
