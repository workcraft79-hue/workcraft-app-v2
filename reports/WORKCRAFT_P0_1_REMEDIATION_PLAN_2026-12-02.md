# WORKCRAFT P0-1 Remediation Plan

Date: 2026-12-02
Scope: Security remediation planning only; no implementation or database changes
Status: **FAILED / NOT READY**

## 1. Executive Result

P0-1 is not fixed and is not ready for staging migration review. The current application issues enrollment and Agent-state SQL under a `PUBLIC_FLOW` actor that the verified live RLS policies do not authorize. Migration 005 defines a candidate `SECURITY DEFINER` enrollment function, but the application does not call it, the function has no explicit owner or runtime EXECUTE grant, its search path includes `public`, and important live schema facts remain unknown.

The smallest safe direction is to keep the invitation flow behind a narrowly scoped database operation, wire the application to that operation, and separately make Agent-state lookup use the existing self-read RLS context or an equally narrow function. Before changing SQL or granting any role, verify the live object definitions and the actual Preview runtime principal. Do not use the bypass-RLS database owner or add broad public table policies.

This report uses:

- The independent review at `reports/WORKCRAFT_P0_1_INDEPENDENT_SECURITY_REVIEW_2026-12-02.md`.
- The prior authorized read-only Neon catalog observations supplied for this task.
- Current source/migration line references confirmed in the worktree.

No Neon connection or SQL was used for this remediation-planning task.

## 2. Findings and Smallest Safe Repairs

### Critical 1 — Agent enrollment writes are blocked by observed RLS

**Evidence**

- `server/postgresRepo.ts:1057-1064`: enrollment begins using `withPgTransaction(createPublicFlowLookupActor(), ...)`.
- `server/postgresRepo.ts:1075-1121`: that transaction reads and locks `agent_invite_tokens`, inserts `app_users` and `agent_profiles`, then updates `used_at`.
- `db/migrations/001_production_rls.sql:488-492`: source policy for invite tokens is Founder-only.
- `db/migrations/001_production_rls.sql:279-288`: source `app_users` policies are Founder-all and self-SELECT.
- `db/migrations/003_reconcile_authoritative_schema.sql:1909-1922`: source `agent_profiles` policies are Founder-all and Agent-self-SELECT.
- Verified live evidence states these tables have RLS enabled and forced; the invitation table has a Founder-only ALL policy; no public-flow INSERT policy exists for `app_users` or `agent_profiles`.

**Smallest safe repair**

Replace direct public-flow write access with a narrow operation that accepts only the token hash and enrollment fields, locks/revalidates the invitation, creates the inactive user and pending profile, and consumes the invite atomically. Migration 005's `redeem_agent_invitation()` is a candidate, but it must first be hardened, owned and granted as specified below, and the repository must actually call it.

For forced RLS, do not assume `SECURITY DEFINER` alone bypasses policy. Use an explicitly controlled, non-login, non-BYPASSRLS function owner with only required table privileges, and narrowly scoped RLS policies for that function owner where needed. Never use `neondb_owner` or broad PUBLIC privileges. Policies and function behavior must be tested as the actual runtime principal.

Remove the separate `inspectAgentInviteInPostgres()` preflight from the redemption decision. Eligibility checks in the redemption function must be authoritative. The public GET validation endpoint may use a separate read-only narrow operation, but it must not expose invite data through an unauthorized PUBLIC_FLOW table read.

### Critical 2 — Persisted Agent-state lookup uses PUBLIC_FLOW

**Evidence**

- `server/postgresRepo.ts:1234-1243`: `getAgentOperationalStateInPostgres()` starts a transaction with `createPublicFlowLookupActor()`.
- `server/postgresRepo.ts:1248-1257`: it joins `app_users` and `agent_profiles`.
- `server/app.ts:407-423`: the `/api` middleware invokes this lookup for Agent requests.
- `server/app.ts:448-463`: `/api/auth/session` invokes it for Agent sessions.
- The observed live `app_users` policies have no PUBLIC_FLOW read policy, and the observed Agent profile policy is Agent self-SELECT.

**Smallest safe repair**

Prefer the existing self-read policies: execute the lookup in a validated Agent actor context containing the signed JWT's `userId` and `agentId`, so the `app_users` self-SELECT and `agent_profiles` self-SELECT predicates apply. Do not use client-submitted identity. Ensure the context is built from a verified token and the query binds both identities. If live RLS evaluation or query requirements make this unsuitable, use a dedicated read-only function with narrowly scoped ownership/EXECUTE instead.

Keep the fail-closed behavior: DB/RLS errors must deny Agent access, not become success-shaped fallback. Apply this check consistently to Bearer and cookie auth and all Agent routes.

### High 3 — Migration 005's function owner and EXECUTE grant are unresolved

**Evidence**

- `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:23-31`: creates the function as `SECURITY DEFINER`.
- `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:107-108`: revokes PUBLIC and explicitly leaves runtime grant blocked.
- The exact Preview runtime role is not verified. `staging_app_role` exists and is non-bypass, but its use by Preview is not established. The database owner is bypass-RLS and must not be used as runtime.

**Smallest safe repair**

1. Establish the migration executor, function owner and Preview runtime role from authorized catalog/runtime evidence.
2. Set function owner explicitly to a dedicated least-privilege NOLOGIN, non-BYPASSRLS owner; do not make the Preview role the function owner.
3. Give the owner only the minimum table/function privileges and RLS policy access required by the function.
4. Revoke function EXECUTE from PUBLIC.
5. Grant EXECUTE only to the verified Preview runtime role, after confirming exact role name and membership. Do not grant to an assumed role.
6. If a distinct `agent_session_state` function is selected, apply the same ownership and grant discipline, with only read access.

Until runtime identity and owner design are evidenced, keep the grant **BLOCKED** and do not apply the migration.

### High 4 — SECURITY DEFINER search path includes `public`

**Evidence**

- `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:25-26`: `SET search_path = pg_catalog, public`.

**Smallest safe repair**

Set a fixed catalog-only search path, for example `SET search_path = pg_catalog`, and schema-qualify application objects (`public.agent_invite_tokens`, `public.app_users`, `public.agent_profiles`) and required functions. Verify function body resolution and privileges against the live schemas before migration. Do not rely on mutable `public` name resolution inside a privileged function.

### High 5 — Status constraint name and definition are assumed

**Evidence**

- `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:10-15`: drops and recreates the guessed name `agent_profiles_status_check`.
- Verified live evidence establishes that current `agent_profiles.status` permits only `ACTIVE`, `SUSPENDED`, and `DEACTIVATED`; it does not establish the live constraint name, number of related constraints, or exact expression.

**Smallest safe repair**

Before migration authoring, inspect every live CHECK constraint on `agent_profiles`, including catalog name, expression, validation state and owning relation. The migration must target the actual restrictive constraint(s), preserve unrelated constraints, and verify afterward that exactly the intended status domain is enforced. Do not rely on `DROP CONSTRAINT IF EXISTS` for a guessed name as proof of reconciliation.

### High 6 — Approval audit table and write path are assumed

**Evidence**

- `server/postgresRepo.ts:1211-1228`: approval updates the linked account and inserts into `audit_logs` in the same transaction.
- `db/migrations/003_reconcile_authoritative_schema.sql:681-691` defines an `audit_logs` shape in source migrations; this is not proof of the live table definition or grants.
- The available verified live observations do not specify live `audit_logs` columns, RLS, owner or privileges.

**Smallest safe repair**

Catalog-verify live `audit_logs` existence, exact column names/types/nullability, RLS/FORCE flags, policies, owner and effective write privileges for the approval actor. Confirm that `actor_user_id` accepts the Founder ID as supplied, target fields match, and the action metadata fits. If the live table differs, adapt the write to verified schema or add a narrowly scoped additive audit object/policy only after review. Keep audit insertion in the approval transaction so audit failure rolls back the state transition.

### High 7 — Application never calls `redeem_agent_invitation()`

**Evidence**

- `server/postgresRepo.ts:1057-1124`: application performs the direct SQL redemption path.
- `db/migrations/005_p0_1_agent_invitation_pending_approval.sql:23-105`: defines `redeem_agent_invitation()`.
- `server/app.ts:929-950`: enrollment route calls `consumeAgentInviteInPostgres()`, not the migration function.

**Smallest safe repair**

Change `consumeAgentInviteInPostgres()` to hash the raw token and invoke the exact, catalog-verified function signature in one RPC call. Validate function result shape and map stable database error codes to HTTP outcomes without exposing internals. Remove the direct `INSERT`/`UPDATE` statements from the public-flow repository path. The endpoint must continue returning pending status and must not create an Agent cookie/JWT.

Ensure GET invitation validation does not continue to depend on a disallowed PUBLIC_FLOW read; either make it informational and rely on redemption for final validation, or call a separately authorized read-only function.

### Adjacent required guard — Unknown approval status currently defaults to ACTIVE

**Evidence**

- `server/app.ts:774-781` maps `SUSPENDED` and `DEACTIVATED`, then defaults every other body value to `ACTIVE`.

**Smallest safe repair**

Validate `status` against the exact supported enum and return HTTP 400 for missing/unknown values. Do not turn malformed status input into an approval request. This is directly coupled to the Founder approval boundary.

### Medium — Phone canonicalization must match the unique key

**Evidence**

- `server/postgresRepo.ts:1081-1092`: application normalizes the phone with the existing E.164 normalizer and inserts into `app_users.phone`.
- Migration 005 lines 49-67 only trims `p_phone`; it does not enforce canonical E.164.
- Verified live evidence says `app_users.phone` is unique, but does not establish a canonicalization trigger/index.

**Smallest safe repair**

Use the existing normalizer before the function call and have the function reject noncanonical input (for example, require an exact canonical E.164 form using validated rules). Confirm the live unique constraint is on the same canonical stored value. Preserve handling of unique violations as a conflict and do not consume the invite on conflict.

## 3. Correct Dependencies and Implementation Order

1. **Read-only catalog/runtime preflight (blocking prerequisite).** Confirm current project/branch/database, migration history, exact Preview `current_user`/`session_user`, role memberships and `BYPASSRLS`, table definitions, grants, RLS policies, function ownership/security/EXECUTE privileges, and audit schema. No implementation should guess these.
2. **Choose and document the narrow privilege model.** Prefer strict `SECURITY DEFINER` operations with dedicated NOLOGIN/non-BYPASS owner plus narrowly scoped RLS policies, or self-scoped Agent RLS for reads. Avoid broad table grants and public-flow write policies.
3. **Revise migration 005 as a review draft.** Use verified constraint/object names; harden function owner/search path/qualification/input validation; define least privilege and exact runtime EXECUTE grant only after runtime identity is verified; verify `session_version` and audit needs from live catalog.
4. **Wire repository operations.** Replace direct enrollment SQL with the function call; remove/replace the PUBLIC_FLOW invite inspection. Rework Agent state lookup to the verified Agent self-context or restricted read function. Keep failures fail-closed.
5. **Harden approval endpoint.** Validate status input; preserve Founder-only checks; ensure linked profile/account/audit writes are one transaction; session version increments on approval/suspension/deactivation.
6. **Add tests at increasing fidelity.** Unit/mocked coverage first, then isolated real PostgreSQL tests using the actual policy/function design and runtime-equivalent role. Route-level checks follow. Do not use destructive clean/reset scripts or shared database state.
7. **Independent migration review and explicit authorization.** Only after real PostgreSQL/RLS tests and diff review should a separate task consider applying the migration. This plan does not authorize application or deployment.

## 4. Database Facts Still Requiring Verification

### Already supplied as verified live observations

- Neon project `withered-resonance-47980505`, branch `br-cold-hall-beahmb64`, database `neondb`; branch name `staging-phase0`, parent `production`.
- Inspection role `workcraft_staging_verify` has `rolsuper=false` and `rolbypassrls=false`.
- `agent_invite_tokens`, `agent_profiles`, `app_users`, `salons`, and `salon_memberships` have RLS enabled and forced.
- `agent_profiles.status` permits only `ACTIVE`, `SUSPENDED`, and `DEACTIVATED`.
- `agent_profiles.user_id` references `app_users.id`.
- `app_users.phone` is unique.
- `salon_memberships.salon_id` references TEXT `salons.id`.
- Invite table has Founder-only ALL policy; `agent_profiles` has Founder ALL and Agent self-SELECT; `app_users` has Founder ALL and self-SELECT; no public-flow INSERT policy exists for `app_users` or `agent_profiles`.
- `staging_app_role` exists and is non-bypass, but Preview's use of it is not verified.
- `neondb_owner` has `rolbypassrls=true` and must not be used as application runtime.
- No migration ledger was found in the inspected non-system schemas.

These observations support the identified RLS blocker. They do not prove that the local migration history matches live state or identify Preview's connecting role.

### Still required before implementation/migration

- Exact live columns, types, nullability, defaults and constraints for all three Agent tables, particularly `revoked_at`, `created_by`, `session_version`, `status`, and all IDs.
- Exact live `agent_profiles.status` CHECK name(s), expression(s), and validation state.
- Exact live `audit_logs` table and policy/privilege definitions.
- Exact effective runtime principal for Vercel Preview, including `current_user`, `session_user`, membership chain, `rolsuper`, `rolbypassrls`, and direct table/function grants.
- Existing function signatures that could conflict with `CREATE OR REPLACE`; owners, `prosecdef`, `proconfig`, and EXECUTE ACLs.
- Exact RLS policy evaluation for a function executing as its selected owner with FORCE RLS.
- `gen_random_uuid()` availability/qualification and function-owner execute privileges.
- Applied migration history/checksums and whether any manual schema changes exist.
- Whether audit logging is currently writable in the Founder transaction context.

No role, grant, policy, migration ledger, constraint or function fact should be inferred from local migration files alone.

## 5. Required Tests

### Existing tests (mocked; useful but insufficient)

`tests/phase4-agent-invite-persistence.test.ts` uses a mocked `Pool`/`PoolClient` for enrollment, concurrency, rollback, review and state checks. Its concurrency case is an in-memory lock simulation; rollback is an exception plus mock `ROLLBACK`; no real PostgreSQL row or RLS behavior is exercised. The Founder/Salon Owner token test is a JWT unit test.

Keep these focused tests, but do not describe them as PostgreSQL concurrency/RLS acceptance.

### New mocked/unit tests

- Repository maps the function's typed result and stable error codes to pending/specific failures; no raw SQL writes remain in the public-flow redemption path.
- Malformed/noncanonical phone rejected before consumption.
- Unknown approval status rejected at the HTTP route.
- Founder actor ID matching profile user ID is rejected as self-approval.
- Failure in account/profile/audit operation leaves no successful pending response.
- Bearer and cookie Agent identities invoke the same persisted status gate.

### Required real PostgreSQL integration tests

Run only against a disposable/isolated test database or isolated branch with schema matching the verified live shape; not against shared staging state.

- Two concurrent redemptions of one token on separate PostgreSQL connections: exactly one succeeds, exactly one pending account/profile exists, token consumed once.
- Expired, revoked, used, malformed and duplicate-phone paths: no partial rows and invite not consumed.
- Force a profile insert and audit insert failure: verify user/profile/invite changes roll back together.
- Run function as actual runtime-equivalent role: no direct table DML, permitted function EXECUTE only, correct safe function owner, and expected RLS behavior with FORCE RLS.
- Query Agent state through self-select RLS; pending, inactive, suspended, deactivated and stale session versions denied.
- Founder approval updates linked profile/account/session version and audit row atomically; duplicate/invalid/self transitions fail.
- Confirm non-Founder cannot execute approval or write audit.

### Route/integration tests

- Enrollment returns explicit pending result and sends no operational Agent JWT/cookie.
- Pending/suspended/deactivated Agent is denied on every protected Agent endpoint through both cookie and Bearer authentication.
- Founder and Salon Owner existing login/session and tenant checks remain functional.
- No API path bypasses Agent state validation.

### Browser tests

After server/database behavior is verified, confirm the invite UI submits enrollment, displays pending approval, and does not transition into an authenticated Agent dashboard. Browser tests do not replace RLS/database tests.

## 6. Exact Next Implementation Task

**Next task:** “Implement P0-1 RLS-safe Agent enrollment and approval after catalog verification.”

**Entry gate:** first obtain and review the read-only catalog/runtime facts listed in Section 4, especially the Preview database role, exact constraint/audit schema, function owner/ACLs, and FORCE-RLS behavior. If these facts cannot be obtained, implementation remains blocked; do not guess or grant a role.

**Scope once unblocked:**

- Revise the migration draft to use verified schema/constraint names, catalog-only fixed search path, explicit least-privilege owner, narrowly scoped RLS/privileges, and exact runtime EXECUTE grant.
- Wire `consumeAgentInviteInPostgres()` to `redeem_agent_invitation()` and remove the public-flow direct writes/preflight read.
- Change `getAgentOperationalStateInPostgres()` to validated Agent self-read context or a separately scoped read function.
- Validate Founder status enum strictly and preserve atomic account/profile/session/audit transitions.
- Add isolated real PostgreSQL concurrency, rollback, RLS, approval, and route tests.

**Likely files:** `server/postgresRepo.ts`, `server/app.ts`, `db/migrations/005_p0_1_agent_invitation_pending_approval.sql`, `tests/phase4-agent-invite-persistence.test.ts`, and a new isolated PostgreSQL integration test file/fixture if the existing test setup supports it. `server/security.ts` should change only if route-level Agent checks need centralization to guarantee coverage.

This is a plan only. No source code or migration was modified or applied, and P0-1 is not claimed fixed or ready.
