import test from 'node:test';
import assert from 'node:assert/strict';
import { sameStylist } from '../server/stylistName.js';

test('a booking for Tariq Mehmood does not block Bilal Tariq', () => {
  assert.equal(sameStylist('Tariq Mehmood', 'Bilal Tariq'), false);
  assert.equal(sameStylist('Bilal Tariq', 'Tariq Mehmood'), false);
});

test('the same stylist matches whatever the case or spacing', () => {
  assert.equal(sameStylist('Tariq Mehmood', '  tariq   mehmood '), true);
  assert.equal(sameStylist('', ''), false);
});
