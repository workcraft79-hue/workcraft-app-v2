# Workcraft P0-1 Independent Security and Migration Review

Date: 2026-12-02
Mode: Read-only

## Overall Result: FAIL

P0-1 is not ready for controlled staging migration review. The implementation is incomplete against the verified live-catalog RLS model, migration 005 is not wired into the application, and mocked tests do not establish PostgreSQL concurrency or RLS acceptance.

## Findings Ranked

### Critical

1. **Direct enrollment writes remain blocked by live RLS**
   - `server/postgresRepo.ts:1057-1124` performs direct public-flow SQL against `agent_invite_tokens`, `app_users`, and `agent_profiles`.
   - `server/postgresRepo.ts:1062-1063` uses `createPublicFlowLookupActor()`.
   - Verified live evidence: `agent_invite_tokens` has only a Founder ALL policy; `app_users` has Founder ALL and self-SELECT; `agent_profiles` has Founder ALL and Agent self-SELECT; no public-flow INSERT policy exists for `app_users` or `agent_profiles`.
   - Migration 005 does not change these policies and does not add a narrow runtime role grant.
   - The application never calls migration 005's `redeem_agent_invitation()` function.

   **Repair required:** wire a verified restricted database operation or narrow RLS principal/context into the app, and verify runtime role privileges.

2. **Persisted Agent authorization lookup is also public-flow scoped**
   - `server/postgresRepo.ts:1234-1260` joins `app_users` and `agent_profiles` under `createPublicFlowLookupActor()`.
   - `server/app.ts:407-423` uses the lookup for `/api` Agent requests.
   - `server/app.ts:448-463` uses it for `/api/auth/session`.
   - Verified live policies do not grant PUBLIC_FLOW access to these reads. The exact live runtime behavior is not established.

   **Repair required:** use verified Agent GUC context or a restricted, owned server-side function.

### High

3. **Migration 005 has no safe owner or runtime EXECUTE grant**
   - `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:20-81` creates `redeem_agent_invitation`.
   - It neither sets an explicit owner nor grants EXECUTE to a verified role.
   - `REVOKE ALL FROM PUBLIC` leaves the function unusable by the unverified runtime principal.

4. **Migration 005 has an unsafe search_path**
   - `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:25-26` sets `pg_catalog, public`.
   - The task requires a fixed safe search_path. `public` should not be included; live object references should be explicitly qualified.

5. **Migration 005 assumes the live status constraint name**
   - `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:8-14` drops `agent_profiles_status_check`.
   - The live constraint name was not catalog-verified. Another live constraint name or additional constraint would prevent the intended pending constraint from being assured.

6. **Migration 005 does not establish live audit support**
   - `server/postgresRepo.ts:1211-1228` inserts `audit_logs`.
   - Migration 005 does not verify `audit_logs`, ownership, grants, RLS, or live schema.
   - Live catalog evidence did not establish that the transaction can write audit data.

### Medium

7. **Enrollment has a separate inspection before the decisive transaction**
   - `server/postgresRepo.ts:1057-1061` calls `inspectAgentInviteInPostgres()` first.
   - `server/postgresRepo.ts:1062-1124` then locks and revalidates the row `FOR UPDATE`.
   - The second transaction is authoritative and repeats used/revoked/expiry checks. The separate precheck is redundant but not a bypass.

8. **Phone normalization is not proven to match a live canonical uniqueness rule**
   - `server/postgresRepo.ts:1081-1092` uses E.164 normalization.
   - Migration 005 stores `btrim(p_phone)` without canonicalization at `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:49-67`.
   - Live evidence confirms only exact `app_users.phone` uniqueness, not a normalized/canonical trigger or expression index.

9. **Session revocation is middleware-scoped, not JWT verifier-scoped**
   - `server/security.ts:841-888` intentionally skips Agent global session-version validation.
   - `server/app.ts:407-423` checks Agent state only on mounted `/api` middleware.
   - `server/app.ts:448-463` explicitly checks `/api/auth/session`.
   - A future non-`/api` Agent route or changed mount could bypass this check.

10. **Status transition logic allows possible invalid transitions after approval**
   - `server/postgresRepo.ts:1191-1207` permits suspension/deactivation only from ACTIVE/SUSPENDED/DEACTIVATED. It increments session version for every successful status change.
   - Reactivation of SUSPENDED or DEACTIVATED Agents uses `status = ACTIVE` but requires profile status `PENDING_APPROVAL`, because approval handling rejects every non-pending state. That is a conservative but potentially intentional design gap for reactivation.

### Low

11. **Migration 005 does not explicitly establish owner or function return behavior**
   - No `ALTER FUNCTION ... OWNER TO ...` exists.
   - No live function owner or existing function signature was catalog-verified.

12. **Migration 005 assumptions extend beyond catalog evidence**
   - Exact live `agent_profiles.status` constraint name/type.
   - Exact live `app_users.session_version` type/check/default.
   - Live `agent_invite_tokens.revoked_at` and `created_by`.
   - Live `audit_logs` existence/schema.
   - Live `gen_random_uuid()` setup.
   - Live function owner and privileges.
   - Live runtime role and role membership.

## Atomic Enrollment

- **Lock:** decisive transaction uses `SELECT ... FOR UPDATE` at `server/postgresRepo.ts:1065-1075`.
- **Revalidation:** used, revoked, and expiry are rechecked inside the lock at `server/postgresRepo.ts:1076-1080`.
- **Concurrency:** this SQL is the correct row-lock pattern, but it is not proven against real PostgreSQL concurrent execution.
- **Rollback:** writes and consume update run inside `withPgTransaction`; thrown failures invoke ROLLBACK at `server/postgresRepo.ts:537-570`.
- **Phone:** app normalizes submitted phone before insert and `ON CONFLICT (phone) DO NOTHING` prevents a duplicate row.
- **Partial writes:** mock rollback is unverified real database rollback.
- **Raw token:** PostgreSQL stores only a SHA-256 hash at `server/postgresRepo.ts:940` and `server/postgresRepo.ts:1061`. The local fallback stores only `tokenHash`; no raw SQL token parameter or raw-token logging was found.

## Pending Agent Security

- `POST /api/agent/enroll/complete` calls redemption and clears the session cookie, returning HTTP 202 pending status at `server/app.ts:929-950`.
- It does not sign an Agent JWT in the durable success path.
- The UI handles `pendingApproval` and no longer applies a session at `src/App.tsx:405-440` and `src/App.tsx:895-915`.
- `/api/auth/session` rejects pending/inactive/revoked Agents at `server/app.ts:448-463`.
- Mounted `/api` middleware rejects pending/inactive/revoked Agents at `server/app.ts:407-423`.
- `requireAuth` and `requireRole` do not independently verify persisted Agent state at `server/security.ts:1422-1452`.
- Founder and Salon Owner signing/verification remain intact at `server/security.ts:822-888`.

The security check is source-visible but RLS/runtime-principal behavior is not verified.

## Founder Approval

- Route uses `requireAuth, requireRole('FOUNDER')` at `server/app.ts:768-797`.
- Repository requires actor role Founder at `server/postgresRepo.ts:1167-1175`.
- Profile is locked `FOR UPDATE` at `server/postgresRepo.ts:1176-1190`.
- Founder actor profile approval rejects an actor whose `userId` equals the profile `user_id` at `server/postgresRepo.ts:1181-1187`.
- Approval requires `PENDING_APPROVAL`; profile and account update, session increment, and audit write are in one transaction at `server/postgresRepo.ts:1208-1228`.
- Suspension/deactivation set `is_active=false` and increment `session_version`.
- The route rejects non-Founder role before repository access.

The genuine self-approval case is only mocked weakly: tests do not use a Founder actor with a matching profile `user_id`.

## Migration 005 Readiness

**NOT READY**

What it contains:

- Adds `revoked_at` and `created_by` to invitation tokens.
- Drops and recreates the source-named status constraint.
- Adds `app_users.session_version` with default 1.
- Defines a `SECURITY DEFINER` redemption function with `FOR UPDATE` and a one-function transaction.
- Revokes PUBLIC EXECUTE.

What is unsafe or unverified:

- The live status constraint name and exact live definition.
- The live `app_users.session_version` state.
- Live `audit_logs`.
- Live function owner and privileges.
- Live runtime role.
- Live RLS behavior under the function owner.
- Function search_path.
- Application call to the function.
- Real `gen_random_uuid()` and table privilege availability.

## Test Classification

No test is real PostgreSQL integration, live RLS, or browser/end-to-end.

All tests in `tests/phase4-agent-invite-persistence.test.ts` are mocked repository/database or unit JWT tests:

- Valid pending enrollment: mocked Pool/PoolClient.
- Duplicate phone: mocked zero-row insert, not real unique constraint.
- Expired/revoked/already-used: mocked row fields.
- Concurrent redemption: in-memory boolean lock, not PostgreSQL `FOR UPDATE`.
- Profile failure rollback: thrown mock exception plus mock ROLLBACK, not real rows.
- Approval: mocked profile/account/audit state.
- Non-Founder and duplicate approval: repository unit/mock cases.
- Pending/suspended operational state: mocked joined row.
- Suspension: mocked session-version increment.
- Founder/Salon Owner JWT: unit signing/verification only.

Untested:

- Real concurrent PostgreSQL redemption.
- Real RLS denial/permission behavior.
- Real user/profile/invite rollback.
- Real live audit insertion.
- HTTP pending/suspended/deactivated route access with Bearer and cookie.
- Genuine Founder self-approval.
- Deactivation-specific session invalidation.
- Normalized-phone uniqueness across real formatting variants.
- Browser pending-approval result and cookie absence.

## Security Repair Required Before Migration

1. Wire and verify a narrow redemption operation under the live runtime principal or restrict RLS accordingly.
2. Wire and verify Agent persisted-state lookup under Agent context or restricted function ownership.
3. Catalog-verify and migrate the actual live status constraint, not the source-named constraint assumption.
4. Catalog-verify audit table, permissions, owner, and RLS.
5. Set explicit function owner and role-specific EXECUTE grants only after runtime role verification.
6. Use catalog-only search_path and qualified database objects.
7. Add real PostgreSQL integration, concurrency, RLS, rollback, audit, and route-level tests.

## Controlled Staging Migration Readiness

**NO**

No source or migration files were modified during this review.
