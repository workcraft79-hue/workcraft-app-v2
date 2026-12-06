import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateInviteToken,
  hashInviteToken,
  hashOwnerPin,
  isPlausibleInviteToken,
  isValidOwnerPin,
  isWeakOwnerPin,
  verifyOwnerPin,
} from '../server/ownerAccess.js';

test('owner PIN must be exactly 6 digits and not trivially guessable', () => {
  assert.equal(isValidOwnerPin('482915'), true);
  assert.equal(isValidOwnerPin('48291'), false);
  assert.equal(isValidOwnerPin('4829155'), false);
  assert.equal(isValidOwnerPin('48291a'), false);
  assert.equal(isValidOwnerPin(482915), false);
  assert.equal(isWeakOwnerPin('111111'), true);
  assert.equal(isWeakOwnerPin('123456'), true);
  assert.equal(isWeakOwnerPin('482915'), false);
});

test('owner PIN is stored salted and verifies only the right PIN', async () => {
  const first = await hashOwnerPin('482915');
  const second = await hashOwnerPin('482915');
  assert.notEqual(first, second, 'salted: same PIN must not hash the same twice');
  assert.equal(first.includes('482915'), false);
  assert.equal(await verifyOwnerPin('482915', first), true);
  assert.equal(await verifyOwnerPin('482916', first), false);
  assert.equal(await verifyOwnerPin('482915', 'not-a-hash'), false);
});

test('invite tokens are long, unique, and only their fingerprint is stored', () => {
  const a = generateInviteToken();
  const b = generateInviteToken();
  assert.notEqual(a, b);
  assert.equal(isPlausibleInviteToken(a), true);
  assert.equal(isPlausibleInviteToken('short'), false);
  assert.equal(isPlausibleInviteToken('../../etc/passwd'), false);
  const hash = hashInviteToken(a);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hash.includes(a), false);
  assert.equal(hashInviteToken(a), hash);
});
