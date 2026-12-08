import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.STAGING_DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase0d-offline-test-jwt-secret-key-32bytes';

import { createApiApp } from '../server/app.js';
import { signSessionToken } from '../server/security.js';
import type { AuthUser } from '../src/types/auth.js';

const OWNER_SALON_1: AuthUser = {
  userId: 'usr-owner-1',
  userRole: 'SALON_OWNER',
  displayName: 'Owner 1',
  email: 'owner1@workcraft.local',
  phone: '+923001112233',
  salonId: '1',
  allowedSalonIds: ['1'],
  agentId: null,
};

test('Review requests: owner feedback route is protected and fails loudly without a database', async () => {
  const server = http.createServer(createApiApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const auth = { Authorization: `Bearer ${signSessionToken(OWNER_SALON_1)}` };

    const anon = await fetch(`${baseUrl}/api/salons/1/review-feedback`);
    assert.equal(anon.status, 401);

    const cross = await fetch(`${baseUrl}/api/salons/2/review-feedback`, { headers: auth });
    assert.equal(cross.status, 403);

    const own = await fetch(`${baseUrl}/api/salons/1/review-feedback`, { headers: auth });
    assert.equal(own.status, 503);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Review requests: public rating route rejects bad input before touching anything', async () => {
  const server = http.createServer(createApiApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const post = (body: unknown) =>
      fetch(`${baseUrl}/api/public/salons/wc_nonexistent/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    const badAction = await post({ action: 'DELETE_EVERYTHING', bookingId: 'x' });
    assert.equal(badAction.status, 400);

    const badRating = await post({ action: 'RATE', rating: 9, bookingId: 'x' });
    assert.equal(badRating.status, 400);

    // Valid shape but unknown salon and no customer identity: never a 200 and never a server error.
    const unknown = await post({ action: 'SKIP', bookingId: 'x' });
    assert.ok([401, 404].includes(unknown.status), `unexpected status ${unknown.status}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
