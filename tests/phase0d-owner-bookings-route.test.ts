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

test('Owner bookings route exists, requires login, isolates salons, and fails loudly without a database', async () => {
  const server = http.createServer(createApiApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const auth = { Authorization: `Bearer ${signSessionToken(OWNER_SALON_1)}` };

    // Not logged in: must be rejected (and must not be a 404 "route missing").
    const anon = await fetch(`${baseUrl}/api/salons/1/bookings`);
    assert.equal(anon.status, 401);

    // Logged in as the owner of salon 1 but asking for salon 2: tenant isolation.
    const cross = await fetch(`${baseUrl}/api/salons/2/bookings`, { headers: auth });
    assert.equal(cross.status, 403);

    // Own salon but no database configured: an explicit error, never an empty "ok" queue.
    const own = await fetch(`${baseUrl}/api/salons/1/bookings`, { headers: auth });
    assert.equal(own.status, 503);
    const body = (await own.json()) as { ok?: boolean; bookings?: unknown };
    assert.equal(body.ok, false);
    assert.equal(body.bookings, undefined);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});