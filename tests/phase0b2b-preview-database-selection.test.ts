import test from 'node:test';
import assert from 'node:assert/strict';

import { getDatabaseUrl } from '../server/postgresRepo.js';

const DATABASE_ENV_KEYS = [
  'VERCEL_ENV',
  'DATABASE_URL',
  'POSTGRES_URL',
  'STAGING_DATABASE_URL',
  'EXPECTED_STAGING_DB_HOST',
] as const;

function withDatabaseEnv(
  values: Partial<Record<(typeof DATABASE_ENV_KEYS)[number], string>>,
  run: () => void
) {
  const previous = Object.fromEntries(
    DATABASE_ENV_KEYS.map((key) => [key, process.env[key]])
  ) as Record<(typeof DATABASE_ENV_KEYS)[number], string | undefined>;
  try {
    for (const key of DATABASE_ENV_KEYS) {
      const value = values[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const key of DATABASE_ENV_KEYS) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('Vercel Preview uses only verified STAGING_DATABASE_URL', () => {
  withDatabaseEnv(
    {
      VERCEL_ENV: 'preview',
      DATABASE_URL: 'postgres://production.invalid/neondb',
      STAGING_DATABASE_URL: 'postgres://staging.invalid/neondb',
      EXPECTED_STAGING_DB_HOST: 'staging.invalid',
    },
    () => assert.equal(getDatabaseUrl(), 'postgres://staging.invalid/neondb')
  );
});

test('Vercel Preview fails closed on missing or mismatched staging host', () => {
  withDatabaseEnv(
    {
      VERCEL_ENV: 'preview',
      DATABASE_URL: 'postgres://production.invalid/neondb',
      STAGING_DATABASE_URL: 'postgres://staging.invalid/neondb',
      EXPECTED_STAGING_DB_HOST: 'wrong.invalid',
    },
    () => assert.throws(getDatabaseUrl, /does not match/)
  );
});

test('Vercel Production continues using DATABASE_URL only', () => {
  withDatabaseEnv(
    {
      VERCEL_ENV: 'production',
      DATABASE_URL: 'postgres://production.invalid/neondb',
      STAGING_DATABASE_URL: 'postgres://staging.invalid/neondb',
      EXPECTED_STAGING_DB_HOST: 'staging.invalid',
    },
    () => assert.equal(getDatabaseUrl(), 'postgres://production.invalid/neondb')
  );
});
