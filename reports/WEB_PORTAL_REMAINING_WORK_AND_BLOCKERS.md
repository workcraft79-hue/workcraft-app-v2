# WORKCRAFT Web Portal — Remaining Work and Blockers

**Audit time:** 2026-12-02 06:52:49 UTC  
**Workspace:** `/workspaces/workcraft-staging-implementation`  
**HEAD:** `27df6bbb672963f3b8a62c37e980fa58d42915bf`  
**Branch state:** detached HEAD; the local `staging-phase0b` ref is `c366a2bb9bb9bf26ee17225818f02bedc0ee2811`. It is an ancestor of HEAD; HEAD is 106 commits ahead of that ref.  
**Database target stated for this audit:** Neon branch `staging-phase-zero`, database `neondb`. Neither target nor runtime role was live-verified.  
**Overall verdict:** **BLOCKED** for staging acceptance and launch.

## 1. Executive verdict

The source contains a substantial web-based customer booking implementation and PostgreSQL-oriented booking, invitation, payment-review, and RLS code. That is source evidence, not proof that the current Neon branch has the expected schema or that these routes work under the deployed runtime role.

The portal is not ready for controlled four-role acceptance. Three material integration blockers are visible in source:

1. Agent enrollment uses `PUBLIC_FLOW` to select and consume an invitation and to insert `app_users` and `agent_profiles`; the checked-in policies do not permit those operations for `PUBLIC_FLOW`.
2. Agent salon submission checks that PostgreSQL is configured but then records the salon and owner in local state and returns `billingStatus: 'ACTIVE'`. It is not a durable PostgreSQL salon-submission/approval flow.
3. The Owner dashboard fetches `/api/salons/:salonId/bookings`, but no matching GET route was found in `server/app.ts` or elsewhere in the workspace. Its UI silently ignores non-OK responses. The PostgreSQL booking-list function exists but is not connected to this URL.

No live Neon connection, schema write, migration, test command, browser test, or deployment was performed during this audit. The configured database environment variables were previously found unset. The test scripts and browser acceptance test can mutate local or staging data, so they were not run.

## 2. Scope and evidence boundaries

This review is based on source, migration files, existing reports, and the read-only Git state. It did not connect to Neon or Vercel. Database object names below describe repository migration expectations only; they do not prove that those objects exist in the requested staging branch.

Evidence labels:

- **SOURCE VERIFIED:** behavior or dependency is present in the inspected source.
- **HISTORICAL LOCAL EVIDENCE:** a prior report records a command/result; it was not rerun here.
- **NOT VERIFIED:** requires live database, deployed application, browser, or environment access unavailable during this audit.
- **BLOCKER:** source-level defect or missing integration prevents the stated workflow from being accepted.

## 3. Current Git state

Read-only status at the start of this report:

```text
HEAD: 27df6bbb672963f3b8a62c37e980fa58d42915bf
Branch: detached (branch name empty)
```

All implementation modifications are uncommitted in the worktree; none are included in a commit at HEAD. The `staging-phase0b` branch ref is 106 commits behind HEAD in ancestry terms, but the uncommitted worktree changes are not part of that ref. No branch was switched and no Git state was changed.

**Modified tracked files (9):**

```text
api/index.mjs
server/app.ts
server/conciergeEngine.ts
server/postgresRepo.ts
src/components/CustomerBookingFlow.tsx
tests/browser/public-customer.spec.ts
tests/phase0c-booking-lifecycle.test.ts
tests/phase0c-customer-flow-repairs.test.ts
tests/phase0c-quota-trigger-integration.test.ts
```

The tracked diff against HEAD is 9 files, 2,976 insertions and 339 deletions. The 2,256-line `api/index.mjs` change is a generated API bundle change; it has not been rebuilt or parity-checked during this read-only audit.

**Untracked paths present before this report (8):**

```text
.data/
reports/FOUR-ROLE-END-TO-END-ACCEPTANCE.md
reports/MASTER-REPAIR-IMPLEMENTATION-LOG.md
reports/PUBLIC_CUSTOMER_IMPLEMENTATION_PROGRESS_20261130.md
reports/WORKCRAFT_COMPLETE_PORTAL_LAUNCH_READINESS.md
tests/phase0b2b-preview-database-selection.test.ts
tests/phase0c-booking-idempotency.test.ts
tests/phase4-agent-invite-persistence.test.ts
```

`.data/` was not opened or altered. This report is the only file created by the current audit. No other source, report, data, or Git state was changed.

## 4. Changed implementation review

| File | Intended repair and actual source behavior | Concern / database dependency |
|---|---|---|
| `server/postgresRepo.ts` | Adds Preview-specific database URL selection and host checking, verified TLS for remote PostgreSQL, booking idempotency, booking persistence, public-customer data access, invitation persistence/consumption, and status/payment review functions. | Host comparison does not attest the Neon branch, database name, or connected PostgreSQL role. Agent enrollment runs under `PUBLIC_FLOW` but directly accesses invite/user/profile tables in ways denied by the checked-in policies. Requires the migration objects listed below. |
| `server/app.ts` | Connects public customer endpoints and selected Founder/payment/Agent operations to PostgreSQL; adds Founder review routes and strict database-unavailable responses for some paths. | `/api/agent/salons` is not a durable database operation: it creates local assignment/owner records and responds with an active salon. No matching Owner bookings GET route was found. Founder list/review UI is not shown to consume durable pending lists. |
| `server/conciergeEngine.ts` | Adds or uses PostgreSQL booking and Owner-state mapping, lifecycle updates, and persistence mirroring. | Several Owner workflows still rely on the local concierge state; mirror behavior is not proof of durable primary writes. No live RLS or database-failure behavior was exercised. |
| `src/components/CustomerBookingFlow.tsx` | Removes WhatsApp-specific wording from customer phone and personal-link copy; retains browser booking/profile paths. | UI source does not prove PostgreSQL persistence, token resolution, or actual slot correctness. |
| `api/index.mjs` | Generated API bundle contains the application implementation changes. | Generated output is a separately modified large file; source/bundle consistency was not rebuilt or checked. Vercel’s deployed artifact is unknown. |
| `tests/browser/public-customer.spec.ts` | Adds a real-browser customer journey test with staging PostgreSQL reads and verified TLS. | It requires `STAGING_DATABASE_URL` and `EXPECTED_STAGING_DB_HOST`, assumes fixed QA salon codes, and creates customer/booking records. It was not run because it writes staging data. |
| `tests/phase0c-booking-lifecycle.test.ts` | Adds lifecycle/idempotency test coverage around booking routes and mocked database interactions. | Offline mock coverage only; does not establish live exclusion constraints, RLS, or quota behavior. |
| `tests/phase0c-customer-flow-repairs.test.ts` | Adds customer-flow repair regression cases. | Source/mock evidence only; not live PostgreSQL or browser acceptance. |
| `tests/phase0c-quota-trigger-integration.test.ts` | Adds three guarded live PostgreSQL checks for function security, `usage_counted` protection, and quota rollback. | These are write-capable integration tests. They were not run. Their host confirmation does not verify role or Neon branch identity. |

### Public Customer

**SOURCE VERIFIED:** API and UI paths exist for profile save, customer experience, availability, booking, signed booking-management link, reschedule, and cancellation. Migration source includes a constrained public client upsert and transaction-based booking design. The customer browser test describes registration persistence, duplicate phone recognition, a personal link, availability selection, booking, and tenant scoping.

**NOT VERIFIED:** no live customer registration, returning-customer access, booking, duplicate request, availability-versus-booking concurrency, token management, or persistence across process restarts was exercised. Existing mock tests do not prove database acceptance.

### Salon Owner

**SOURCE VERIFIED:** Owner-scoped APIs and PostgreSQL lifecycle functions exist for some settings, staff, services, and appointment status operations. The dashboard explicitly expects PostgreSQL bookings through `/api/salons/:salonId/bookings`.

**BLOCKER:** that GET endpoint is absent from the inspected route definitions. `listSalonBookingsFromPostgres()` exists, and a state-building helper calls it, but neither establishes that the dashboard URL works. The component returns silently on non-OK responses. Dashboard appointment synchronization is therefore not verified and appears disconnected.

Owner login/session durability is also **NOT VERIFIED**. `server/security.ts` contains seeded/local identity and session-related state; no deployed Owner session or database-backed identity/session-version check was exercised. Owner settings, client, package/quota, and notification behavior is a mixture of local concierge state and selected PostgreSQL paths, not one proven authoritative flow.

### Field Agent

**SOURCE VERIFIED:** Founder invite creation uses a random raw token returned to the inviter and stores a hash. Consumption uses a transaction and `FOR UPDATE`, and the invite is marked used within that transaction. These are sound source-level building blocks for expiry and one-use behavior.

**BLOCKER:** the enrollment transaction is assigned a `PUBLIC_FLOW` actor. It then selects/locks `agent_invite_tokens`, inserts `app_users`, inserts `agent_profiles`, and updates the invitation. In migrations 001/003, invite-token write/read policies are Founder-scoped; `app_users` does not permit public insertion; `agent_profiles` has Founder-all and agent-self-select policies, not public insertion. With forced RLS and a non-bypass application role, the checked-in policy model denies this flow unless the actual database has additional unreviewed policies.

Additionally, migration 003 constrains `agent_profiles.status` to `ACTIVE`, `SUSPENDED`, or `DEACTIVATED`, and enrollment inserts `ACTIVE`. That bypasses a pending Founder-approval state. The `/api/agent/salons` endpoint then keeps registration in local state and returns an active salon, rather than a pending durable submission.

### Founder/Admin

**SOURCE VERIFIED:** Founder-only POST routes exist for invitation creation, Agent status, Salon status, and payment review. Payment submissions are recorded as `PENDING_REVIEW`, and responses state that Founder approval is required.

**BLOCKER / NOT VERIFIED:** the inspected API does not expose durable Founder list routes for pending agents, salons, or payment submissions. Parts of Founder/Agent UI contain static sample data. Approval is not proven to drive a linked durable Salon/Agent state transition, and payment approval is not proven to activate a subscription transactionally. No real Founder login or approval session was tested.

## 5. Cross-role integration findings

| Journey link | Status | Evidence / blocker |
|---|---|---|
| Founder creates invitation → token stored | SOURCE VERIFIED | PostgreSQL invite function and Founder route exist; not executed live. |
| Agent consumes invitation → durable user/profile | BLOCKED | `PUBLIC_FLOW` actor conflicts with checked-in RLS policies; no live role/policy test. |
| Founder approves Agent | SOURCE PARTIAL | Status POST exists; no durable pending-agent list or live state transition verified. |
| Agent submits Salon → Founder reviews | BLOCKED | Agent Salon route writes local state and labels it active; no durable submission/list flow evidenced. |
| Founder approves Salon → Owner account authenticates | NOT VERIFIED | No complete durable account/membership/session journey demonstrated. |
| Customer registers → PostgreSQL client | SOURCE VERIFIED, LIVE NOT VERIFIED | Public upsert path and tests exist; no live registration run. |
| Customer books → PostgreSQL booking | SOURCE VERIFIED, LIVE NOT VERIFIED | Transactional repository path exists; all live database tests skipped historically and not run here. |
| Customer booking → correct Owner queue | BLOCKED | Dashboard requests an endpoint with no matching server route. |
| Owner changes appointment → customer sees state | SOURCE PARTIAL, LIVE NOT VERIFIED | Management/status paths exist; no deployed/browser lifecycle verification. |
| Tenant isolation across salons | SOURCE/MOCK ONLY | Migration policies and mock context tests exist; live role and cross-salon query evidence absent. |
| Payment submission → review → activation | SOURCE PARTIAL | Submission and review functions exist; no complete atomic approval-to-activation evidence. |

## 6. Database and Neon

### Connection selection

`server/postgresRepo.ts:getDatabaseUrl()` behaves as follows:

- On Vercel Preview (`VERCEL_ENV === 'preview'`), requires `STAGING_DATABASE_URL` and `EXPECTED_STAGING_DB_HOST`, rejects a mismatched host, and returns the staging URL.
- Outside Preview, prefers `DATABASE_URL`, then `POSTGRES_URL`.
- Outside production only, it may fall back to `STAGING_DATABASE_URL`.
- Remote pool connections use `ssl: { rejectUnauthorized: true }`.

This is a useful Preview fail-closed guard, but it does not inspect the Neon branch/database name or query `current_user`. The role is selected by the URL’s credentials; application code does not enforce an allowed runtime role. The task’s intended branch is `staging-phase-zero`; earlier repository/session records refer to `staging-phase0`. This naming discrepancy and the actual `neondb` target are **NOT VERIFIED**.

### Required migration objects visible in source

The web-first booking/public-customer paths require, at minimum:

- Tables: `salons`, `app_users`, `clients`, `services`, `stylists`, `service_stylists`, `stylist_leaves`, `deals`, `bookings`, `booking_audit_log`, `booking_access_tokens`, `salon_usage_monthly`, and `counter_notifications`.
- Important columns: salon `id`, `public_code`, `billing_status`, `plan_tier`, `monthly_booking_limit`, `grace_overage_limit`, `operating_hours`, contact/timezone/currency fields; client `id`, `salon_id`, `phone`, `phone_e164`, language and visit fields; service/stylist IDs, salon IDs, active state, duration/price/buffer; booking `id`, tenant/client/stylist IDs, start/end, status, idempotency key, `usage_counted`, proof hash, snapshots and booking reference; access-token hash/expiry/revocation; usage-month counters; audit and notification event fields.
- Function signatures: `get_public_stylist_busy_blocks(text, timestamptz, timestamptz, text)`, `upsert_public_booking_client(text, text, text, text, text)`, and `increment_salon_monthly_booking_usage(text, uuid, text)`.
- Trigger functions/triggers: `guard_salon_billing_status_update()` / `trg_guard_salon_billing_status`; `guard_auth_challenges_update()` / `trg_guard_auth_challenges_update`; `guard_booking_access_tokens_public_update()` / `trg_guard_booking_access_tokens_public_update`; `guard_bookings_public_update()` / `trg_guard_bookings_public_update`.
- Booking constraints/indexes: unique `(salon_id, idempotency_key)`, `bookings_no_stylist_overlap` GiST exclusion over stylist and occupied time, and the migration’s booking/audit/token/staff/notification/usage indexes. Requires `pgcrypto` and `btree_gist`.
- Agent and Founder paths require `agent_invite_tokens`, `agent_profiles`, `payment_submissions`, `audit_logs`, and (for the schema’s authentication design) `auth_challenges`, `salon_memberships`, and `founder_biometrics`, with the corresponding migration columns and role/tenant fields.
- RLS: FORCE RLS is enabled in the checked-in migrations on the 001 core tables and 003 web-first tables. Policies are based on transaction-local `app.current_*` settings read by `current_workcraft_*()` helper functions. Public booking policies are narrow; public booking mutation is constrained by booking/token context; quota increments are intended to go through the security-definer function.
- Roles/grants: source migration 004 grants `INSERT` on `counter_notifications` to a role literally named `staging_app_role` (underscore). The prior infrastructure description instead named `staging-app-role` (hyphens) and `workcraft-staging-verify`. Those are distinct identifiers. Actual roles, grants, function owners, `BYPASSRLS`, and the connected role are **NOT VERIFIED**.

### Migration compatibility risk

The repository contains materially different schema tracks:

- `001_production_rls.sql` defines TEXT salon/client IDs and tables such as `app_users`, `barbers`, and `appointments`.
- `002_web_first_production.sql` separately defines UUID salon/client IDs and a different `users`/`salon_memberships` model.
- `003_reconcile_authoritative_schema.sql` says it reconciles the 001 TEXT-key schema and creates web-first objects on that basis.

`CREATE TABLE IF NOT EXISTS` does not convert an already-existing conflicting column type or reconcile a different table shape. Without reading the live migration history/catalog, applying 002/003 in the wrong order or against an unexpected baseline could fail or leave incompatible schema. No migration was executed or recommended as already safe. Exact live schema, trigger/function/index/policy state, privileges, and missing columns are **NOT VERIFIED**.

The repository migration `20261128_public_qr_registration.sql` adds `clients.public_qr_registered_at`, its partial index, and replaces the public upsert function. Those are source expectations, not live Neon evidence.

## 7. Security and reliability assessment

| Priority | Finding | Source evidence and impact |
|---|---|---|
| P0 | Agent invite enrollment conflicts with RLS | `consumeAgentInviteInPostgres()` uses `PUBLIC_FLOW` to read/write invitation data and insert user/profile rows. Migration policies do not allow those writes. Likely fails closed under the intended app role; actual runtime failure is NOT VERIFIED. |
| P0 | Agent salon submission is local and prematurely active | `/api/agent/salons` checks for PostgreSQL configuration but persists assignment/owner in local state and returns `billingStatus: 'ACTIVE'`. This bypasses durable review and can create false launch state. |
| P0 | Customer booking is disconnected from Owner dashboard | Owner UI requests `/api/salons/:salonId/bookings`; no matching route was found. UI silently ignores errors. A PostgreSQL read helper alone does not provide synchronization. |
| P1 | Identity/session durability is incomplete or unproven | Static/local user directory, local assignments, and in-memory challenge/session-related state exist in `server/security.ts`. JWT validation is not evidence that user activation/session version/tenant membership is rechecked in PostgreSQL on each request. |
| P1 | Founder review lacks evidenced durable inbox/list path | POST review endpoints exist, but no matching pending-agent/salon/payment list API was found in the inspected route inventory; UI sample data is present. |
| P1 | Schema/role assumptions are inconsistent | 001/002 ID and table models diverge; 003 assumes 001; app/migration role identifiers vary. A host-only URL guard does not identify database or role. |
| P1 | Quota and payment effects are not live-verified | Booking quota function and payment review tables exist in migration source, but actual runtime role privileges and approval-to-activation transaction are unproven. |
| P2 | Notification and local mirror reliability is partial | Migration 004’s role-specific grant may not match the deployed role. Snapshot mirror can be best-effort outside production; local state mutations and PG writes are not universally atomic. |
| P2 | Legacy WhatsApp code remains | Customer core has web paths and no mandatory WhatsApp API requirement was found in the core booking journey; optional/legacy WhatsApp UI and server modules remain. Do not treat them as required architecture. |

**Fail-open / false-success points to correct or prove safe:** the Agent Salon route can return success based on local state despite checking that PostgreSQL is configured; some snapshot-mirror paths catch PostgreSQL errors outside production; Owner UI silently ignores booking endpoint errors; some operations can mutate local state before a database mirror is attempted. These behaviors prevent treating HTTP/UI success as proof of durable database success.

No evidence was obtained that a live database role has `BYPASSRLS`; no assumption that a role is safe should be made from its name. Do not use `neondb_owner` as application runtime.

## 8. Staging and Vercel

**Required by source for Preview database selection:** `STAGING_DATABASE_URL`, `EXPECTED_STAGING_DB_HOST`; Vercel supplies `VERCEL_ENV=preview`. Application security configuration also uses `PG_ACTOR_CONTEXT_SECRET` and `JWT_SECRET`; production rate-limit paths may require the configured distributed limiter credentials. Never place production database credentials in Preview.

**Required by the live PG test harness:** `STAGING_DATABASE_URL`, `EXPECTED_STAGING_DB_HOST`, and explicit `CONFIRM_STAGING_PG_TESTS=1`. The harness checks URL host equality but does not check branch/database identity or runtime role.

**NOT VERIFIED:** Preview variable values/presence in the current Vercel project, deployment SHA, deployment URL, actual selected target, connected PostgreSQL role, public browser behavior, API/frontend compatibility, and live build output. Earlier audit evidence found database/deployment variables unset in this workspace; no Vercel or Neon credentials/CLI were available.

### TypeScript `vite/client` diagnostic

Source declares `"types": ["vite/client"]` in `tsconfig.json`; `package.json` lists Vite as a dependency and the lockfile includes Vite. Existing reports say local `npm run lint`/build passed, while a prior Vercel build log reportedly showed TS2688 for `vite/client`. This audit did not access the current Vercel log or run a build, so the cause is **NOT VERIFIED**. Do not suppress the diagnostic. Compare the exact Vercel install/build command, checkout root, lockfile install, and installed Vite package with the local configuration, then rerun the real type-check.

## 9. Test evidence

### Historical local evidence only

Existing repository reports dated 2026-12-01 record:

```text
npm run lint       exit 0
npm test           exit 0; report records 43 passed, 0 failed, 3 skipped
npm run build      exit 0; Vite built 1,912 modules
```

A later prior-session summary records 48 passed, 0 failed, 3 skipped. These are historical outcomes and were not rerun in this audit; the discrepancy between the two recorded passing counts is unresolved. The reports classify the live PostgreSQL tests as skipped. Mock/source tests are not live database acceptance.

The current package scripts confirm `npm test` first runs `scripts/clean-test-state.mjs`; `npm run build` invokes `npm test`, Vite build, and API bundle generation. Those commands were not run to preserve local data and honor the read-only restriction. Browser tests were not run because they can write staging customer/booking rows.

### Three live PostgreSQL tests

File: `tests/phase0c-quota-trigger-integration.test.ts`. Each test requires either isolated `TEST_POSTGRES_URL` plus `CONFIRM_INTEGRATION_TESTS=1`, or staging `STAGING_DATABASE_URL`, matching `EXPECTED_STAGING_DB_HOST`, and `CONFIRM_STAGING_PG_TESTS=1`.

| Test | Result in this audit | What it checks |
|---|---|---|
| `PG Integration 1: SECURITY DEFINER functions pin search_path=pg_catalog, public, pg_temp, revoke PUBLIC EXECUTE, and have safe ownership` | **NOT RUN** (historically recorded SKIPPED) | Function existence, definer status, owner, safe `search_path`, and PUBLIC EXECUTE revocation. |
| `PG Integration 2: guard_bookings_public_update rejects direct PUBLIC_FLOW usage_counted changes (even with forged internal GUC) while allowing controlled RPC usage marking` | **NOT RUN** (historically recorded SKIPPED) | Trigger protection, direct public-flow mutation denial, RLS denial, status transition guards. |
| `PG Integration 3: recordBookingInPostgres succeeds under quota and rolls back atomically on SQLSTATE P0002` | **NOT RUN** (historically recorded SKIPPED) | Booking transaction success under quota and full rollback on quota exhaustion. |

**No live PostgreSQL test passed in this audit.** Confirmation flags alone are not sufficient: identify the exact staging branch/database, use a least-privilege non-owner role, verify its actual `current_user`/`BYPASSRLS`, inspect intended test side effects, and use isolated synthetic data before enabling live writes.

### Test classification

- **Unit/offline:** locale/phone normalization, actor-context validation, route-level behavior with mock pools, booking lifecycle mocks, invitation mocks, and idempotency mocks.
- **PostgreSQL-specific/live:** the three guarded tests above; all skipped in prior reports and not run here.
- **Browser:** `tests/browser/public-customer.spec.ts` uses Playwright plus a real PostgreSQL pool; it creates customer and booking data. No run recorded in this audit.
- **Four-role end-to-end:** no executed test covers Founder invite → Agent enrollment → durable Salon submission/approval → Owner login/booking queue → Customer booking → Owner status update. **NOT TESTED.**

## 10. Complete remaining-work register

| Priority | Problem / location | Required correction | Dependencies | Verification |
|---|---|---|---|---|
| P0 | `server/app.ts` `/api/agent/salons`; `server/conciergeEngine.ts` local salon/owner registration | Persist an Agent-owned Salon submission in PostgreSQL as pending; do not activate or return success until authoritative writes succeed. Add Founder review/list integration against the same records. | Confirmed schema, deliberate RLS/role design, durable owner/membership identity. | Database-backed Agent submission, Founder sees it, reject/approve persists, restart preserves state, no local success on DB failure. |
| P0 | `server/postgresRepo.ts:consumeAgentInviteInPostgres`; migrations 001/003 RLS | Reconcile the enrollment transaction with least-privilege RLS. Do not simply broaden public policies. Implement a narrowly scoped secure database operation/context for one-use enrollment and an approval state. | Exact role privileges, migration review, safe ownership/EXECUTE grants. | Live tests for valid, expired, reused, concurrent, duplicate-phone, and cross-identity invitations; verify actual runtime role and RLS. |
| P0 | `src/components/SalonOwnerDashboard.tsx` bookings fetch; `server/app.ts` route inventory | Add and authorize the missing Owner bookings GET route, connect it to `listSalonBookingsFromPostgres`, and surface errors instead of silently showing an empty queue. | Owner auth/membership and database-backed booking model. | Customer creates a booking; correct Owner sees it; other salon cannot; transient DB failure is visibly distinct from empty queue. |
| P1 | `server/security.ts` and Owner/Agent auth routes | Replace or constrain local/static identity and challenge state with durable validated identities, expiry, attempt limits, revocation/session-version checks, and secure delivery; fail closed if unavailable. | `app_users`, `auth_challenges`, membership tables/policies; delivery configuration. | Login/challenge/expiry/replay/session-revocation tests across process restart and real database. |
| P1 | Founder/Admin API and `TabsSection.tsx` / `FieldAgentHub.tsx` | Provide authenticated, paginated database-backed pending Agent, Salon, and payment lists; replace operational sample data. Ensure approval is a transaction that updates the correct state and audit. | Durable Agent/Salon/payment workflows and role policies. | Founder sees only authoritative records; approve/reject paths survive restart; non-Founder receives 403. |
| P1 | Migration set `001`, `002`, `003`, QR migration | Establish one authoritative schema baseline and ordered migration chain; compare exact live migration history/catalog before proposing any DDL. Reconcile text/UUID IDs and table names. | Read-only Neon access and explicit user approval before any migration. | Clean database migration test, upgrade-from-current-staging test, catalog diff, rollback review. |
| P1 | PostgreSQL grants and `db/migrations/004_counter_notifications_runtime_grant.sql` | Confirm exact role names; grant only required object privileges to the actual non-owner runtime role. Never use owner/bypass role for application requests. | Positively identified staging target and `current_user` query. | Catalog/grant report plus runtime query proving role and `rolbypassrls=false`; test under that role. |
| P1 | `server/postgresRepo.ts:getDatabaseUrl()` / Vercel Preview | Confirm Preview variables point only to the intended branch/database and intended app role. Add runtime attestation for database and role as appropriate; a hostname check alone is not branch identity. | Vercel access and secret-safe Neon metadata. | Preview startup/health evidence records non-secret host/database/role/branch identifiers; prove Production variables untouched. |
| P1 | Payment submission/review in `server/app.ts` and `postgresRepo.ts` | Prove submission, Founder decision, audit, and subscription activation are transactional and tied to the same Salon. Do not activate from TID/submission alone. Add durable Founder queue. | Schema and role policy alignment. | Submit then approve/reject; verify persisted status, audit, and billing state after restart; ensure submitter cannot self-approve. |
| P1 | Booking/quota/concurrency and `usage_counted` | Confirm live objects match migration code; run the three guarded tests with correct role and isolated synthetic staging records; test duplicate retry and overlap constraints. | Exact branch/database/role, approved confirmation, safe test-data plan. | Actual command/exit code and per-test result; inspect rollback/no residual test data without deleting existing data. |
| P1 | Vercel `vite/client` TS2688 | Inspect exact Vercel build log, working directory, install command, lockfile, and installed Vite package. Fix dependency/config cause; do not suppress TS diagnostics. | Vercel build access. | Reproduce exact Preview build and require zero TypeScript diagnostics. |
| P2 | `server/conciergeEngine.ts` snapshots/local state and error handling | Make database-authoritative operations atomic or fail closed; avoid local state mutation before durable commit and remove success-shaped fallback for required data. | Clear authoritative ownership for each operation. | Inject DB failure and prove no false success or stale local-state mutation. |
| P2 | `tests/browser/public-customer.spec.ts` | Run only against isolated synthetic staging salons after target/role checks; avoid fixed shared records or uncontrolled accumulated bookings. | Approved staging write window and isolated QA data. | Browser evidence for registration, duplicate recognition, personal link, real availability, booking, and owner queue. |
| P2 | Optional legacy WhatsApp surfaces | Keep optional handoff separate from core web workflow; confirm no required route or deployment variable depends on WhatsApp. | Product confirmation; no mandatory API automation. | Web customer booking remains functional without WhatsApp credentials/services. |

## 11. Recommended safe implementation order

1. Resolve the exact Neon Preview branch/database and actual runtime role using read-only metadata; confirm it is not Production and is not `neondb_owner`. Resolve the branch-name discrepancy before any write.
2. Obtain a live catalog/migration-history snapshot and compare it with migration 001/002/003/QR expectations. Propose exact schema changes separately; do not execute migrations until explicitly approved.
3. Repair the durable Agent submission/enrollment RLS path and add Founder pending-list APIs. Ensure submissions remain pending until Founder approval.
4. Repair the Owner bookings GET endpoint, identity/membership validation, tenant isolation, and visible database error handling.
5. Complete payment approval-to-activation transaction and audit trail.
6. With isolated synthetic data and a least-privilege staging role, run the three live PostgreSQL tests and targeted customer journey. Capture actual command, exit code, and cleanup-safe evidence.
7. Run browser/four-role acceptance against Preview; verify restart persistence and cross-tenant denial.
8. Rebuild API artifact from source, resolve the Vercel TypeScript diagnostic, deploy Preview only, then verify the exact deployment commit and target. No Production deployment is included in this plan.

## 12. Launch acceptance checklist

All items must be **PASS** with recorded evidence; source inspection or mocks alone do not count.

- [ ] Neon project, exact staging branch, `neondb`, and actual runtime role verified; role is least-privilege and `BYPASSRLS=false`.
- [ ] Staging migration history/catalog matches approved schema; no conflicting UUID/TEXT layout.
- [ ] RLS/FORCE RLS and cross-salon reads/writes verified using the actual application role.
- [ ] Founder login, invitation create/revoke, durable pending queues, and approval/rejection verified.
- [ ] Agent invitation expires and is consumed exactly once, including concurrent redemption; Agent and Salon states remain pending until Founder approval.
- [ ] Salon owner identity/membership and secure login survive restart; unauthorized salon access is denied.
- [ ] Customer registration persists; duplicate phone resolves to the same salon customer; personal link is scoped and revocable/expiring as designed.
- [ ] Availability reflects real services, stylist schedules, leaves, existing bookings, and timezone; booking race/overlap is rejected.
- [ ] Booking is idempotent, persisted with audit/quota effects, and appears in the correct Owner queue; another salon cannot read it.
- [ ] Owner status, reschedule/cancel, quota and notifications persist and synchronize to customer management view.
- [ ] Payment submission remains pending; only Founder approval changes billing; audit records actor and decision.
- [ ] Three PostgreSQL integration tests each report actual PASS with command/exit code; no skipped test is called passed.
- [ ] Four-role browser journey and failure/permission cases pass against isolated staging data.
- [ ] Preview deployment SHA, URL, build/type-check, API artifact, and staging-only environment selection verified; Production remains untouched.

## 13. Final answer

**What prevents the web portal from being fully functional:** Field Agent enrollment conflicts with the checked-in forced-RLS policy model; Agent Salon registration is local and reports an active state instead of persisting a pending submission; the Owner dashboard’s PostgreSQL booking endpoint has no matching server route; durable identity, Founder review lists, payment activation, and live database privileges are not demonstrated.

**Fix first:** establish the exact staging target and non-owner runtime role read-only, then repair the Agent enrollment/submission RLS and persistence path and the missing Owner bookings route. Do not run migrations until the exact schema delta is reported and approved. Live PostgreSQL, browser, Vercel Preview, and complete four-role acceptance remain **NOT VERIFIED**.

**Final verdict: BLOCKED.**
