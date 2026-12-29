
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Pool, PoolClient } from 'pg';

import {
  derivePgActorFromAuthUser,
  listActiveSalonStylistRecordsInPostgres,
  setPgPoolOverrideForTests,
} from '../server/postgresRepo.js';

import type { AuthUser } from '../src/types/auth.js';

const OWNER_USER: AuthUser = {
  userId: 'usr-salon-1',
  userRole: 'SALON_OWNER',
  displayName: 'Owner 1',
  email: 'owner1@workcraft.local',
  phone: '+923001112233',
  salonId: '1',
  allowedSalonIds: ['1'],
  agentId: null,
};

test('active stylist records return PostgreSQL chair labels for the salon owner', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];

  const client = {
    async query(sql: string, params: unknown[] = []) {
      const normalizedSql = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ sql: normalizedSql, params: [...params] });

      if (normalizedSql.includes('FROM stylists')) {
        return {
          rows: [
            {
              id: 'stylist-1',
              name: 'Master Aslam',
              chairLabel: 'Premium Chair',
            },
            {
              id: 'stylist-2',
              name: 'Tariq Mehmood',
              chairLabel: 'Chair 2',
            },
          ],
          rowCount: 2,
        };
      }

      return { rows: [], rowCount: 1 };
    },
    release() {},
  };

  const pool = {
    connect: async () => client as unknown as PoolClient,
  } as unknown as Pool;

  setPgPoolOverrideForTests(pool);

  try {
    const actor = derivePgActorFromAuthUser(OWNER_USER, {
      targetSalonId: '1',
    });

    const records = await listActiveSalonStylistRecordsInPostgres('1', actor);

    assert.deepEqual(records, [
      {
        id: 'stylist-1',
        name: 'Master Aslam',
        chairLabel: 'Premium Chair',
      },
      {
        id: 'stylist-2',
        name: 'Tariq Mehmood',
        chairLabel: 'Chair 2',
      },
    ]);

    const stylistQuery = calls.find((call) =>
      call.sql.includes('FROM stylists')
    );

    assert.ok(stylistQuery, 'Expected a PostgreSQL stylist query');
    assert.match(stylistQuery.sql, /chair_label AS "chairLabel"/);
    assert.match(stylistQuery.sql, /active = TRUE/);
    assert.deepEqual(stylistQuery.params, ['1']);
  } finally {
    setPgPoolOverrideForTests(null);
  }
});
