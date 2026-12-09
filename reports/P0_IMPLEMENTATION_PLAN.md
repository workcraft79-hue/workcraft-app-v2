# WORKCRAFT P0 Implementation Plan

**Status:** Planning only — no implementation authorized or performed  
**Prepared:** 2026-12-02 07:08 UTC  
**Workspace:** `/workspaces/workcraft-staging-implementation`  
**Audit basis:** `reports/WEB_PORTAL_REMAINING_WORK_AND_BLOCKERS.md`, cross-checked against the current source and migration files.

## Summary and safety

The existing audit report is present. Its key findings match this plan's source checks: Agent invite redemption writes under a `PUBLIC_FLOW` actor despite Founder-only table policies; the Agent Salon route writes to local state and returns an active-looking result; and the Owner dashboard requests a bookings URL with no matching API route. The repository and migration files are the only evidence used here. No Neon, Vercel, Preview, or Production access was used.

This report does not authorize or perform source changes, SQL, migrations, tests, builds, deployment, or Git operations. The proposed schema migration must be reviewed as exact DDL before any execution. The intended staging branch/database, live schema, connected role, its grants, and its `BYPASSRLS` status remain unverified.

## 1. Field Agent enrollment and RLS

### Verified current behavior

- `server/app.ts`: `GET /api/agent/enroll` calls `inspectAgentInviteInPostgres()`. `POST /api/agent/enroll/complete` calls `consumeAgentInviteInPostgres()` and, on success, immediately signs a session token and sets the session cookie.
- `server/postgresRepo.ts:inspectAgentInviteInPostgres()` hashes the raw invitation token and reads `agent_invite_tokens` in a transaction using `createPublicFlowLookupActor()` and scoped public-flow GUCs.
- `server/postgresRepo.ts:consumeAgentInviteInPostgres()` first inspects the invitation, then starts another transaction, selects the invitation `FOR UPDATE`, inserts into `app_users`, inserts into `agent_profiles` with status `ACTIVE`, and sets `used_at`.
- `db/migrations/001_production_rls.sql` defines `agent_invite_tokens` and enables and forces RLS. Its `agent_invite_tokens_founder_all` policy is Founder-only. `app_users` is also forced through RLS, with `app_users_founder_all` and self-select policy; there is no checked-in public insert policy.
- `db/migrations/003_reconcile_authoritative_schema.sql` creates `agent_profiles`, enables and forces RLS, and defines Founder-all plus Agent-self-SELECT policies; there is no public insert policy. Its status check permits `ACTIVE`, `SUSPENDED`, and `DEACTIVATED`, not a pending-approval value.
- Therefore, under the checked-in policies and an ordinary non-bypass application role, the enrollment transaction's `PUBLIC_FLOW` reads/writes and user/profile inserts are denied. Exact live behavior depends on the unverified Neon catalog and role.

### Files/functions expected to change

- `server/postgresRepo.ts`
  - `inspectAgentInviteInPostgres()`
  - `consumeAgentInviteInPostgres()`
  - `reviewAgentStatusInPostgres()`
  - Add a small persistence result type/helper only if required by the chosen transaction contract.
- `server/app.ts`
  - `GET /api/agent/enroll`
  - `POST /api/agent/enroll/complete`
  - Founder Agent status route at `/api/founder/agents/:agentId/status`.
- `db/migrations/005_agent_enrollment_rls.sql` (proposed name; first confirm the repository's migration sequence and live migration history).
- `server/security.ts` only if needed to ensure a pending Agent cannot use an operational session. Do not broaden all-role authentication as part of this fix.
- `tests/phase4-agent-invite-persistence.test.ts`; add focused enrollment/RLS coverage or extend the guarded PostgreSQL integration test file.

### Proposed implementation sequence

1. Make invitation verification and consumption one database transaction. Avoid a check-then-lock race between the separate inspection and consumption transactions.
2. Keep the token hash scoped to the exact invitation; lock the matching unexpired, unused row; create the user/profile; and consume the invite atomically. Duplicate identity or any insert failure must roll back without consuming the invitation.
3. Use narrow invoker permissions and RLS policies, not table-wide public access or a BYPASSRLS application role. Add policies bound to `PUBLIC_FLOW`, the transaction-scoped token hash, and the exact invitation's agent ID:
   - SELECT only the matching unexpired, unused invite.
   - INSERT only an `AGENT` user and its matching profile for that invite.
   - Update only `used_at` on that matching invite; use column-level UPDATE permission where supported by the established grants.
   - No public UPDATE/DELETE on profiles or unrelated invitations.
4. Preserve transaction-local actor context and validate it server-side. The database policy must independently constrain every row; a request body must not choose the Agent ID.
5. Store new Agent profiles as pending approval, not `ACTIVE`. Keep the account unable to access operational Agent endpoints until Founder approval. Update the Founder approval transaction to set the profile active and enable the matching account atomically. Do not issue an operational Agent cookie while the account is pending.
6. If the existing sign-in flow cannot resume an approved, database-backed Agent without the in-memory user directory, record that as a blocking dependency rather than falling back to a fabricated/local identity.

### Database/schema/RLS implications

Required existing tables and fields: `agent_invite_tokens(token_hash, agent_id, expires_at, used_at, ...)`, `app_users(id, phone, user_role, salon_id, agent_id, is_active, ...)`, `agent_profiles(agent_id, user_id, status, ...)`, and `audit_logs` for the Founder status change.

The proposed migration must reconcile the `agent_profiles.status` constraint with a pending state and add narrowly scoped policies/grants. Do not grant broad INSERT/UPDATE to `PUBLIC` or to all application paths. The current app role is not confirmed; prior notes use both `staging_app_role` and hyphenated role names. Migration grants must target the verified existing runtime role only; do not create a role or use `neondb_owner` for runtime requests.

### Security and tenant-isolation risks

- Keep token hashing and expiry checks in the database transaction; ensure concurrent redemption can produce at most one successful user/profile.
- Do not allow caller-provided `agentId`, role, approval status, or `is_active` to override invitation data.
- An invitation is a bearer credential. Do not return or log raw tokens beyond the existing issuance flow.
- Do not let a pending Agent's issued JWT bypass approval. Validate account/profile status before granting Agent API access.
- RLS custom GUCs are not a substitute for server-side authorization; continue to derive the actor on the server and keep policies row-specific.

### Tests and acceptance criteria

Update `tests/phase4-agent-invite-persistence.test.ts` for:

- Valid invite creates exactly one pending profile and matching inactive user, and consumes the invite atomically.
- Expired, unknown, and previously used tokens fail without creating users.
- Duplicate phone/identity and injected insert failures roll back all writes and leave the invite unconsumed.
- Two concurrent redemptions result in exactly one success.
- A pending Agent cannot access operational endpoints; Founder approval enables the matching account only.

Add guarded PostgreSQL tests using the actual least-privilege app role for:

- RLS denies unscoped invite/profile/user access.
- Scoped invite redemption succeeds only for its token and creates no cross-agent rows.
- Required grants exist; no PUBLIC execute/table-write path is introduced.

**PASS:** every branch above is tested; one-use and rollback behavior is verified under PostgreSQL; actual connected role is confirmed non-owner/non-BYPASSRLS; no unrelated table access is granted.  
**FAIL:** any redemption can be replayed, can create a non-pending Agent, succeeds outside its invite scope, or leaves partial records.

### Dependencies and unresolved questions

- Current Neon branch/database and migration history are unknown; earlier names differ (`staging-phase-zero` vs. `staging-phase0`).
- Actual runtime role and existing grants/policies/function ownership must be inspected read-only before finalizing DDL.
- The production-safe post-approval Agent login path is not established by this P0 source evidence. Confirm it before claiming the complete Agent workflow works.

## 2. Durable Agent Salon submission

### Verified current behavior

- `server/app.ts:POST /api/agent/salons` checks `isPostgresConfigured()`, validates basic fields, creates a generated salon ID, then calls local `registerSalonAssignment()` and `registerSalonOwnerAccount()`. It returns local concierge state with `billingStatus: 'ACTIVE'`. The PostgreSQL configuration check does not persist the submission.
- `server/app.ts:GET /api/agent/salons` calls the local `listSalonsForAgent()` store.
- `src/components/FieldAgentHub.tsx:handleDispatchStep1()` calls the `onSalonCreated` callback; it does not call `/api/agent/salons`.
- `src/App.tsx:handleSalonCreated()` creates a local onboarding token and reports that an invite was dispatched. This is not a database write or an approval.
- The current schema has `salons`, `app_users`, and `salon_memberships`, but no `agent_salon_submissions` table. `salons.billing_status` is not a reliable substitute for salon-registration approval because billing activation is a separate state.

### Files/functions expected to change

- `server/app.ts`
  - GET/POST `/api/agent/salons`
  - Add a Founder-only list route for pending Agent Salon submissions.
  - Add a Founder-only decision route if approval/rejection is included in this group.
- `server/postgresRepo.ts`
  - Add `createAgentSalonSubmissionInPostgres()`.
  - Add `listAgentSalonSubmissionsInPostgres()` with Agent/Founder scopes.
  - Add `reviewAgentSalonSubmissionInPostgres()` only if the approval decision is included.
- `src/components/FieldAgentHub.tsx:handleDispatchStep1()`.
- `src/App.tsx:handleSalonCreated()` and callback wiring.
- `src/components/TabsSection.tsx` for replacing the relevant Founder static salon list with the durable pending queue.
- `db/migrations/005_agent_enrollment_rls.sql` (same proposed additive migration, subject to schema review).
- Add `tests/phase4-agent-salon-submission.test.ts`.

### Proposed implementation sequence

1. Add an `agent_salon_submissions` table representing an application, not an active salon. Persist the sanitized information actually collected by the Agent form (name, owner/contact details, location/coordinates and category); do not infer missing data or silently create defaults that imply activation.
2. Require an authenticated, approved Agent identity. Derive `agent_id` from the verified session, never from request JSON.
3. Replace the local-state POST with a PostgreSQL transaction. Return `201` only after commit with submission ID and `PENDING_REVIEW`; return a visible non-success response on unavailable DB, permission failure, or constraint error.
4. Make Agent GET read only that Agent's persisted submissions. Add a Founder-only pending list so submissions are actually reviewable instead of hidden in a table.
5. If approval/rejection is included in this group, record the decision and reviewer in the submission record. Do not set `salons.billing_status = 'ACTIVE'` or create an active salon as a side effect of submission. Provisioning the operational Salon/Owner should be a separate, explicit transaction after approval and is not assumed by this plan.
6. Update the Field Agent form to await the API result before calling UI callbacks. Replace local “live/connected” success copy with a pending-review confirmation; display server failure and leave the form retryable.
7. Remove the local-only `handleSalonCreated()` behavior for the Agent submission path. Preserve unrelated self-serve Owner behavior and existing unrelated portal workflows.

### Database/schema/RLS implications

Proposed `agent_salon_submissions` fields: generated ID; `agent_id`; salon and owner names; phone/contact; address/location/coordinates; salon category; `status` constrained to `PENDING_REVIEW`, `APPROVED`, or `REJECTED`; created/reviewed timestamps; reviewer identity and notes. Add indexes for status/creation time and Agent/creation time.

Enable and FORCE RLS. Policies should allow:

- AGENT `INSERT` with `agent_id = current_workcraft_agent_id()` and status fixed to pending.
- AGENT `SELECT` only for its own `agent_id`.
- No AGENT `UPDATE` or `DELETE`.
- FOUNDER review/list access.

Grant only required SELECT/INSERT and Founder-review operations to the verified existing runtime role. If audit rows are written, include the required `audit_logs` policy/grant design; do not silently make that Founder-only table writable by Agents.

### Security and tenant-isolation risks

- Do not trust Agent IDs, approval status, salon activation state, billing tier, or reviewer fields supplied by the browser.
- Do not allow one Agent to inspect or alter another Agent's application.
- A `PENDING_REVIEW` response must not be presented as an operational salon, paired/live account, or approved payment.
- Handle duplicate submissions intentionally; do not use name-only uniqueness that would block legitimate branches.
- Preserve the boundary between registration approval and billing approval.

### Tests and acceptance criteria

Add `tests/phase4-agent-salon-submission.test.ts` for database unavailable/failure, persisted pending response, Agent scoping, invalid data, and retry behavior. Add guarded PostgreSQL RLS tests for Agent A vs. Agent B, Founder visibility/review, and rejection of Agent status mutation. Update Field Agent component tests for awaited API success, pending messaging, and visible failure. Add a Founder UI test that renders actual API results rather than fixture-only entries.

**PASS:** successful submission is present in PostgreSQL after restart, has `PENDING_REVIEW`, is visible to Founder, and is invisible to other Agents; database failure returns an error and does not display success; no submission is `ACTIVE`.  
**FAIL:** HTTP/UI success can occur without a committed row, another Agent can see the record, or submission activates an operational salon.

### Dependencies and unresolved questions

- This requires a new table and RLS/grants absent from current migrations; no live schema assumptions are safe.
- Confirm which exact form fields are required for an application and whether Founder decision/provisioning belongs in this group. This plan includes a pending queue and decision status but does not create an operational salon or owner account on approval.
- The Agent must already be approved/authenticated. That depends on the enrollment/approval path in blocker 1.

## 3. Authenticated Owner bookings endpoint

### Verified current behavior

- `src/components/SalonOwnerDashboard.tsx` requests `GET /api/salons/${currentSalon.id}/bookings` (around line 4132). On non-OK response it returns without showing an error.
- No matching `app.get('/api/salons/:salonId/bookings', ...)` route was found in `server/app.ts`.
- `server/postgresRepo.ts:listSalonBookingsFromPostgres()` exists. It checks Owner-or-Founder actor scope, reads joined booking records and audit rows filtered by `salon_id`, ordered newest first, with limits. It returns `null` when the pool is unavailable.
- `server/conciergeEngine.ts:buildOwnerStateFromPostgres()` calls the repository helper, but this does not implement the URL used by the dashboard.
- `server/security.ts:requireSalonTenantAccess(false)` checks the requested salon against authenticated salon IDs and denies Agent access. The current check is session-based; it does not itself prove a live database membership.

### Files/functions expected to change

- `server/app.ts`: add authenticated GET `/api/salons/:salonId/bookings`.
- `server/postgresRepo.ts:listSalonBookingsFromPostgres()`; add a focused active-membership assertion helper if needed.
- `server/security.ts:requireSalonTenantAccess()` only if its authorization contract needs a narrowly scoped database-backed membership check.
- `src/components/SalonOwnerDashboard.tsx`: bookings fetch state and visible error/retry behavior.
- `tests/phase0c-booking-lifecycle.test.ts` or a new `tests/phase0d-owner-bookings-route.test.ts`.

### Proposed implementation sequence

1. Add the route behind `requireAuth` and `requireSalonTenantAccess(false)`. Do not permit an Agent read path for this Owner queue.
2. For Salon Owner requests, verify the authenticated `app_users` row is active and that the user has an active `salon_memberships` row for the requested salon (or the explicitly supported owner binding, after schema verification). Founder access remains Founder-only and is not inferred from a salon ID.
3. Derive the PostgreSQL actor on the server from the authenticated user and requested salon. Call `listSalonBookingsFromPostgres()`; preserve its tenant filter and RLS transaction context.
4. Return the expected `{ ok: true, bookings, auditLog }` response with the UI’s required fields. Treat a null pool as `503`, tenant/identity mismatch as `403`, and database failure as an explicit `5xx`; log server-side details without exposing SQL or credentials.
5. Update the dashboard to show distinct loading, empty, and error states, with a retry action. Never turn a failed request into an empty appointment list.

### Database/schema/RLS implications

Requires existing `app_users`, `salon_memberships` (if that is the authoritative membership model), `salons`, `bookings`, `clients`, `stylists`, `services`, and `booking_audit_log`. Required RLS is Owner-only for the exact `current_workcraft_salon_id()`; the repository query filters by salon as defense in depth. The actual grants for the runtime role and whether this schema is deployed are unknown. If `salon_memberships` is not the live authoritative model, resolve the exact membership source before implementation rather than assuming it exists.

### Security and tenant-isolation risks

- Do not trust `currentSalon.id` or a request parameter alone as authorization.
- Bind authenticated user, active membership, derived actor, RLS GUC, and query salon ID to the same tenant.
- Confirm inactive/revoked users or memberships cannot use old session claims.
- Do not return another salon's client phone or booking details on a cross-tenant request.
- Fail visibly on database outage; do not fall back to local booking state for this authoritative queue.

### Tests and acceptance criteria

Add route tests for unauthenticated `401`; non-member/cross-salon `403`; Agent access denied; active Owner membership success; Founder access policy; empty database result returns an explicit empty success; missing pool and query failures return `5xx`, not empty success. Add DB-backed RLS tests using the intended application role for two separate salons and revoked/inactive membership.

End-to-end verification must create a synthetic customer booking in Salon A, authenticate its Owner, and assert the booking appears in A’s dashboard response and UI; assert Salon B’s Owner cannot retrieve it. Also verify the audit data and that a database outage is visible to the Owner.

**PASS:** authorized Owner sees the matching persisted booking; a different salon receives no booking data and is denied; unauthenticated/Agent requests are denied; database failure is visible and never rendered as an empty queue.  
**FAIL:** the route is absent, session claims alone authorize a stale membership, cross-tenant data is returned, or the UI hides API failure.

### Dependencies and unresolved questions

- Live migration state and actual membership model (`app_users.salon_id` versus `salon_memberships`) must be established.
- The current Owner authentication source may be local/static; no live identity/membership was verified. The endpoint must fail closed until the request identity is backed by the authoritative membership model.
- Runtime role grants and RLS policies are unknown.

## Recommended implementation order

1. **Enrollment/RLS first:** agree on pending-Agent behavior, verify intended schema/role read-only, prepare and review exact additive migration, then implement the atomic one-use redemption and approval gate.
2. **Agent Salon submission second:** add the durable pending application table/policies and repository/API paths; wire Agent submit and Founder pending queue without activating a salon.
3. **Owner bookings route third:** verify the Owner identity/membership source, add the authenticated route, and expose API errors in the dashboard.

Do not proceed to a later group until the preceding group’s tests pass at its stated level. Mock/unit tests are necessary but do not substitute for live PostgreSQL/RLS evidence. Live tests require explicit environment/role/branch confirmation and an approved isolated-data plan; none were run for this plan.

## Exact files expected to change by group

**Group 1 — Agent enrollment/RLS**

```text
server/postgresRepo.ts
server/app.ts
server/security.ts                 (only if required for pending-approval access gating)
db/migrations/005_agent_enrollment_rls.sql
tests/phase4-agent-invite-persistence.test.ts
tests/phase0c-quota-trigger-integration.test.ts or a focused new PostgreSQL enrollment test
```

**Group 2 — Durable Agent Salon submissions**

```text
server/postgresRepo.ts
server/app.ts
src/components/FieldAgentHub.tsx
src/App.tsx
src/components/TabsSection.tsx
db/migrations/005_agent_enrollment_rls.sql   (shared migration, if approved and sequenced)
tests/phase4-agent-salon-submission.test.ts
Founder/Field Agent component tests
```

**Group 3 — Owner bookings GET**

```text
server/app.ts
server/postgresRepo.ts
server/security.ts                 (only for DB-backed membership assertion)
src/components/SalonOwnerDashboard.tsx
tests/phase0d-owner-bookings-route.test.ts or tests/phase0c-booking-lifecycle.test.ts
```

If the deployment consumes the generated `api/index.mjs`, regenerate that artifact through the repository’s approved build process after source changes; do not hand-edit generated code. Test/build scripts require separate safety review because the package `test` script runs `scripts/clean-test-state.mjs`.

## Tests required before moving to the next group

1. **Before Group 2:** Group 1 mock and database tests pass for one-use, expiry, rollback, concurrency, RLS, pending status, and approval gating; record role/ownership/grants evidence.
2. **Before Group 3:** Group 2 tests pass for durable insert/read, pending Founder queue, cross-Agent denial, database failure, and no active-on-submit behavior.
3. **Before any acceptance claim:** Group 3 route/UI tests pass for identity/membership, two-tenant isolation, real booking visibility, empty-versus-error distinction, and database outage. Then run explicitly approved live staging integration/browser tests; no mock result counts as live acceptance.

## Still unverified

- Exact Neon project branch/database and migration history.
- Actual PostgreSQL runtime role, `BYPASSRLS`, grants, policies, function owner, and deployed schema.
- Whether `salon_memberships` or `app_users.salon_id` is the authoritative Owner membership in staging.
- Agent post-approval authentication against persisted user/profile status.
- Founder Salon application list and approval UI/API outside the proposed changes.
- Vercel Preview environment, deployment SHA/URL, and generated API artifact parity.
- Live PostgreSQL/RLS tests, customer-to-Owner synchronization, browser journey, and Production behavior.

**Final status: PLAN ONLY — awaiting approval. No implementation or environment changes have been made.**
