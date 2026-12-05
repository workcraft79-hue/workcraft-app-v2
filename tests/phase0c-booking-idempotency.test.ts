import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { generateBookingManagementToken } from '../server/conciergeEngine.js';
import { recordBookingInPostgres, setPgPoolOverrideForTests } from '../server/postgresRepo.js';

const previousDatabaseEnv = {
  databaseUrl: process.env.DATABASE_URL,
  postgresUrl: process.env.POSTGRES_URL,
  stagingDatabaseUrl: process.env.STAGING_DATABASE_URL,
  vercelEnv: process.env.VERCEL_ENV,
  cookieSecret: process.env.COOKIE_SIGNING_SECRET,
  jwtSecret: process.env.JWT_SECRET,
  nodeEnv: process.env.NODE_ENV,
};

delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.STAGING_DATABASE_URL;
delete process.env.VERCEL_ENV;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SIGNING_SECRET = 'offline-booking-token-test-secret-0123456789';
process.env.JWT_SECRET = 'offline-booking-token-jwt-secret-0123456789';
setPgPoolOverrideForTests(null);

test('idempotent booking management tokens are stable but signed with a server secret', () => {
  const first = generateBookingManagementToken('wc_test_code', 'retry-key-1');
  const retry = generateBookingManagementToken('wc_test_code', 'retry-key-1');
  const differentRequest = generateBookingManagementToken('wc_test_code', 'retry-key-2');
  const publicHash = crypto
    .createHash('sha256')
    .update('wc_test_code:retry-key-1')
    .digest('base64url');

  assert.equal(first, retry);
  assert.notEqual(first, differentRequest);
  assert.notEqual(first.split('.')[1], publicHash);
});

test('public booking persistence fails closed when PostgreSQL is not configured', async () => {
  const result = await recordBookingInPostgres({
    salonPublicCode: 'wc_test_code',
    bookingRef: 'BK-OFFLINE-1',
    clientName: 'Offline Test',
    clientPhoneE164: '+923001234567',
    preferredLang: 'en',
    stylistName: 'Test Stylist',
    servicesSnapshot: [],
    totalPrice: 0,
    totalDurationMins: 35,
    startsAtIso: '2026-12-10T10:00:00.000Z',
    endsAtIso: '2026-12-10T10:35:00.000Z',
    source: 'WEB_LINK',
    idempotencyKey: 'offline-no-db',
    proofHash: 'offline-proof',
    billingMonth: '2026-12',
    monthlyLimit: 10,
    accessTokenHash: 'offline-token-hash',
    accessTokenExpiresAtIso: '2026-12-17T10:35:00.000Z',
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 'DB_UNAVAILABLE');
  }
});

test.after(() => {
  const restore = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  restore('DATABASE_URL', previousDatabaseEnv.databaseUrl);
  restore('POSTGRES_URL', previousDatabaseEnv.postgresUrl);
  restore('STAGING_DATABASE_URL', previousDatabaseEnv.stagingDatabaseUrl);
  restore('VERCEL_ENV', previousDatabaseEnv.vercelEnv);
  restore('COOKIE_SIGNING_SECRET', previousDatabaseEnv.cookieSecret);
  restore('JWT_SECRET', previousDatabaseEnv.jwtSecret);
  restore('NODE_ENV', previousDatabaseEnv.nodeEnv);
  setPgPoolOverrideForTests(null);
});
