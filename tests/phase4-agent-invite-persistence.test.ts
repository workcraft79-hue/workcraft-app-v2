import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

import {
  consumeAgentInviteInPostgres,
  getAgentOperationalStateInPostgres,
  reviewAgentStatusInPostgres,
  setPgPoolOverrideForTests,
} from '../server/postgresRepo.js';
import { signSessionToken, verifySessionToken } from '../server/security.js';

const savedEnv = {
  nodeEnv: process.env.NODE_ENV,
  databaseUrl: process.env.DATABASE_URL,
  postgresUrl: process.env.POSTGRES_URL,
  stagingDatabaseUrl: process.env.STAGING_DATABASE_URL,
  actorSecret: process.env.PG_ACTOR_CONTEXT_SECRET,
  jwtSecret: process.env.JWT_SECRET,
};

process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.STAGING_DATABASE_URL;
process.env.PG_ACTOR_CONTEXT_SECRET = 'phase4-offline-actor-context-secret-0123456789';
process.env.JWT_SECRET = 'phase4-focused-jwt-secret-0123456789';

const inviteToken = 'test-single-use-agent-token-001';
const inviteHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
const agentActor = {
  role: 'AGENT' as const,
  salonId: null,
  agentId: 'agent-test-1',
  userId: '95f79cc4-8968-4c7b-8b2e-2b12fdbd4a0f',
};

function createInvitePool(options: {
  inspectionOutcome?: 'READY' | 'NOT_FOUND' | 'USED' | 'REVOKED' | 'EXPIRED';
  redemptionOutcome?: 'PENDING' | 'PHONE_CONFLICT';
  profileFailure?: boolean;
  concurrent?: boolean;
} = {}) {
  const persistedUserId = '95f79cc4-8968-4c7b-8b2e-2b12fdbd4a0f';
  let invitationConsumed = false;
  const queries: string[] = [];
  const paramsByQuery: unknown[][] = [];
  const client = {
    async query(text: string, params: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      queries.push(sql);
      paramsByQuery.push(params);
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('set_config(')) return { rows: [], rowCount: 1 };
      if (sql.includes('public.inspect_agent_invitation(')) {
        const outcome = options.inspectionOutcome || 'READY';
        return {
          rows: [{
            outcome,
            agent_id: outcome === 'READY' ? 'agent-test-1' : null,
            agent_name: outcome === 'READY' ? 'Test Agent' : null,
            agent_phone: outcome === 'READY' ? '+923001112233' : null,
            territory: outcome === 'READY' ? 'Lahore' : null,
            country_name: outcome === 'READY' ? 'Pakistan' : null,
            expires_at: outcome === 'READY' ? new Date(Date.now() + 60_000) : null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('public.redeem_agent_invitation(')) {
        if (options.profileFailure) throw new Error('profile insertion failed inside function');
        if (options.concurrent && invitationConsumed) {
          return {
            rows: [{ outcome: 'USED', user_id: null, agent_id: null, pending_approval: false }],
            rowCount: 1,
          };
        }
        if (options.concurrent) invitationConsumed = true;
        const outcome = options.redemptionOutcome || 'PENDING';
        return {
          rows: [{
            outcome,
            user_id: outcome === 'PENDING' ? persistedUserId : null,
            agent_id: outcome === 'PENDING' ? 'agent-test-1' : null,
            pending_approval: outcome === 'PENDING',
          }],
          rowCount: 1,
        };
      }
      throw new Error(`Unexpected mock SQL: ${sql}`);
    },
    release() {},
  } as unknown as PoolClient;
  const pool = { async connect() { return client; } } as unknown as Pool;
  return { pool, persistedUserId, queries, paramsByQuery };
}

test('Enrollment calls the exact hashed-token function contract and returns pending without session data', async () => {
  const mock = createInvitePool();
  setPgPoolOverrideForTests(mock.pool);
  try {
    const result = await consumeAgentInviteInPostgres({
      rawToken: inviteToken,
      name: 'Test Agent',
      phone: '+92 300 111 2233',
      city: 'Lahore',
    });

    assert.deepEqual(result, {
      ok: true,
      pendingApproval: true,
      userId: mock.persistedUserId,
      agentId: 'agent-test-1',
      displayName: 'Test Agent',
      phone: '+923001112233',
    });
    const redeemQueryIndex = mock.queries.findIndex((query) => query.includes('public.redeem_agent_invitation('));
    assert.notEqual(redeemQueryIndex, -1);
    assert.match(mock.queries[redeemQueryIndex], /\$1::text, \$2::text, \$3::text, \$4::text/);
    assert.deepEqual(mock.paramsByQuery[redeemQueryIndex], [
      inviteHash,
      'Test Agent',
      '+923001112233',
      'Lahore',
    ]);
    assert.equal(mock.queries.some((query) => /INSERT INTO (public\.)?(app_users|agent_profiles)/i.test(query)), false);
    assert.equal(JSON.stringify(mock.paramsByQuery).includes(inviteToken), false);
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('Expired, revoked, used, and missing invitations are returned by the inspection function', async () => {
  for (const [outcome, expectedStatus] of [
    ['EXPIRED', 410],
    ['REVOKED', 410],
    ['USED', 410],
    ['NOT_FOUND', 404],
  ] as const) {
    const mock = createInvitePool({ inspectionOutcome: outcome });
    setPgPoolOverrideForTests(mock.pool);
    try {
      const result = await consumeAgentInviteInPostgres({ rawToken: inviteToken });
      assert.deepEqual(result, {
        ok: false,
        status: expectedStatus,
        error: outcome === 'NOT_FOUND'
          ? 'Agent invite link not found.'
          : outcome === 'USED'
            ? 'This single-use agent invite link has already been used.'
            : outcome === 'REVOKED'
              ? 'This agent invite link has been revoked.'
              : 'This agent invite link has expired.',
      });
      assert.equal(mock.queries.some((query) => query.includes('public.redeem_agent_invitation(')), false);
    } finally {
      setPgPoolOverrideForTests(null);
    }
  }
});

test('Phone conflict is surfaced without direct table writes from the application', async () => {
  const mock = createInvitePool({ redemptionOutcome: 'PHONE_CONFLICT' });
  setPgPoolOverrideForTests(mock.pool);
  try {
    const result = await consumeAgentInviteInPostgres({ rawToken: inviteToken });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.status, 409);
    assert.equal(mock.queries.some((query) => /INSERT INTO|UPDATE public\.agent_invite_tokens/i.test(query)), false);
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('A function failure aborts the caller transaction', async () => {
  const mock = createInvitePool({ profileFailure: true });
  setPgPoolOverrideForTests(mock.pool);
  try {
    await assert.rejects(
      () => consumeAgentInviteInPostgres({ rawToken: inviteToken }),
      /profile insertion failed inside function/
    );
    assert.equal(mock.queries.includes('ROLLBACK'), true);
    const redemptionIndex = mock.queries.findIndex((query) => query.includes('public.redeem_agent_invitation('));
    assert.ok(redemptionIndex >= 0);
    assert.equal(mock.queries.slice(redemptionIndex + 1).at(-1), 'ROLLBACK');
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('Two mock redemptions allow one pending result and reject the second as used', async () => {
  const mock = createInvitePool({ concurrent: true });
  setPgPoolOverrideForTests(mock.pool);
  try {
    const results = await Promise.all([
      consumeAgentInviteInPostgres({ rawToken: inviteToken }),
      consumeAgentInviteInPostgres({ rawToken: inviteToken }),
    ]);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(results.filter((result) => !result.ok && result.status === 410).length, 1);
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

function createReviewPool(options: {
  profileStatus?: string;
  isActive?: boolean;
  sessionVersion?: number;
} = {}) {
  let status = options.profileStatus || 'PENDING_APPROVAL';
  let isActive = options.isActive ?? false;
  let sessionVersion = options.sessionVersion ?? 1;
  const auditActions: string[] = [];
  const actorGucs: unknown[][] = [];
  const queries: string[] = [];
  const client = {
    async query(text: string, params: unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      queries.push(sql);
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('set_config(')) {
        actorGucs.push(params);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM public.agent_profiles AS p') && sql.includes('FOR UPDATE')) {
        return { rows: [{ user_id: agentActor.userId, status, is_active: isActive }], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE agent_profiles')) {
        status = String(params[1]);
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE app_users')) {
        isActive = params[1] === true;
        sessionVersion += 1;
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {
        auditActions.push(String(params[2]));
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM public.app_users u')) {
        return { rows: [{ is_active: isActive, session_version: sessionVersion, status }], rowCount: 1 };
      }
      throw new Error(`Unexpected mock SQL: ${sql}`);
    },
    release() {},
  } as unknown as PoolClient;
  const pool = { async connect() { return client; } } as unknown as Pool;
  return {
    pool,
    actorGucs,
    queries,
    get status() { return status; },
    get isActive() { return isActive; },
    get sessionVersion() { return sessionVersion; },
    auditActions,
  };
}

test('Founder approval updates the account/profile, invalidates sessions, and audits in one transaction', async () => {
  const mock = createReviewPool();
  setPgPoolOverrideForTests(mock.pool);
  try {
    const result = await reviewAgentStatusInPostgres({
      actor: { role: 'FOUNDER', salonId: null, agentId: null, userId: 'founder-user-id' },
      agentId: 'agent-test-1',
      status: 'ACTIVE',
    });
    assert.deepEqual(result, { ok: true });
    assert.equal(mock.status, 'ACTIVE');
    assert.equal(mock.isActive, true);
    assert.equal(mock.sessionVersion, 2);
    assert.equal(mock.auditActions.length, 1);
    assert.equal(mock.queries.at(-1), 'COMMIT');
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('Non-Founder, self-approval, duplicate approval, and unknown status fail closed', async () => {
  await assert.rejects(
    () => reviewAgentStatusInPostgres({
      actor: agentActor,
      agentId: 'agent-test-1',
      status: 'ACTIVE',
    }),
    /Only Founder/
  );
  const self = createReviewPool();
  setPgPoolOverrideForTests(self.pool);
  try {
    const result = await reviewAgentStatusInPostgres({
      actor: { role: 'FOUNDER', salonId: null, agentId: null, userId: agentActor.userId },
      agentId: 'agent-test-1',
      status: 'ACTIVE',
    });
    assert.deepEqual(result, { ok: false, reason: 'SELF_APPROVAL' });
    assert.equal(self.queries.includes('COMMIT'), true);
    assert.equal(self.auditActions.length, 0);
  } finally {
    setPgPoolOverrideForTests(null);
  }
  await assert.rejects(
    () => reviewAgentStatusInPostgres({
      actor: { role: 'FOUNDER', salonId: null, agentId: null, userId: 'founder-user-id' },
      agentId: 'agent-test-1',
      status: 'UNKNOWN' as never,
    }),
    /Unsupported Agent status/
  );
  const duplicate = createReviewPool({ profileStatus: 'ACTIVE', isActive: true });
  setPgPoolOverrideForTests(duplicate.pool);
  try {
    const result = await reviewAgentStatusInPostgres({
      actor: { role: 'FOUNDER', salonId: null, agentId: null, userId: 'founder-user-id' },
      agentId: 'agent-test-1',
      status: 'ACTIVE',
    });
    assert.equal(result.ok, false);
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('Agent persisted-state lookup uses verified Agent GUCs and enforces pending and session revocation', async () => {
  const pending = createReviewPool({ profileStatus: 'PENDING_APPROVAL' });
  setPgPoolOverrideForTests(pending.pool);
  try {
    const result = await getAgentOperationalStateInPostgres({
      actor: agentActor,
      claimedSessionVersion: 1,
    });
    assert.deepEqual(result, { ok: false, reason: 'PENDING' });
    assert.deepEqual(pending.actorGucs[0], ['AGENT', '', 'agent-test-1', agentActor.userId]);
    assert.match(pending.queries.find((query) => query.includes('FROM public.app_users u')) || '', /current_setting\('app.current_user_id'/);
  } finally {
    setPgPoolOverrideForTests(null);
  }
  const active = createReviewPool({ profileStatus: 'ACTIVE', isActive: true, sessionVersion: 5 });
  setPgPoolOverrideForTests(active.pool);
  try {
    const revoked = await getAgentOperationalStateInPostgres({
      actor: agentActor,
      claimedSessionVersion: 4,
    });
    assert.deepEqual(revoked, { ok: false, reason: 'SESSION_REVOKED' });
    await assert.rejects(
      () => getAgentOperationalStateInPostgres({
        actor: { role: 'PUBLIC_FLOW', userId: null, agentId: null, salonId: null },
        claimedSessionVersion: 5,
      })
    );
  } finally {
    setPgPoolOverrideForTests(null);
  }
});

test('Existing Founder and Salon Owner JWT authentication remains functional', () => {
  for (const role of ['FOUNDER', 'SALON_OWNER'] as const) {
    const user = {
      userId: role === 'FOUNDER' ? 'founder-user' : 'owner-user',
      userRole: role,
      displayName: role,
      email: `${role.toLowerCase()}@example.test`,
      phone: '+923001112233',
      salonId: role === 'SALON_OWNER' ? 'salon-text-id' : null,
      agentId: null,
      allowedSalonIds: role === 'SALON_OWNER' ? ['salon-text-id'] : [],
      sessionVersion: 1,
    };
    const token = signSessionToken(user);
    assert.equal(verifySessionToken(token)?.userRole, role);
  }
});

test.after(() => {
  const restore = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  restore('NODE_ENV', savedEnv.nodeEnv);
  restore('DATABASE_URL', savedEnv.databaseUrl);
  restore('POSTGRES_URL', savedEnv.postgresUrl);
  restore('STAGING_DATABASE_URL', savedEnv.stagingDatabaseUrl);
  restore('PG_ACTOR_CONTEXT_SECRET', savedEnv.actorSecret);
  restore('JWT_SECRET', savedEnv.jwtSecret);
  setPgPoolOverrideForTests(null);
});
