# WORKCRAFT Source-Only Integration Review

**Review date:** 2026-12-02  
**Mode:** Source-only review; no source edits, mutating Git operations, database changes, or deployments performed  
**Original:** `/workspaces/workcraft-app-v2` at `c366a2bb9bb9bf26ee17225818f02bedc0ee2811`  
**Staging:** `/workspaces/workcraft-staging-implementation` at `27df6bbb672963f3b8a62c37e980fa58d42915bf`  
**Result:** Do not merge or cherry-pick the 106 commits wholesale. The staging line is a linear descendant, but the original worktree is dirty, already contains some staging-equivalent content, and has conflicting in-progress edits. Integrate only reviewed functional slices while preserving the original web portal.

## Executive summary

The staging revision is exactly 106 commits ahead of the original commit, with merge base `c366a2bb9bb9bf26ee17225818f02bedc0ee2811`; it changes 36 tracked paths (6,530 insertions / 1,578 deletions). It is not a replacement application: the original already contains the React web portal, public booking entry points, Owner dashboard, Agent and Founder surfaces, and PostgreSQL foundations. The staging line mainly evolves public booking into a browser-first, PostgreSQL-backed experience, adds QR/customer and Owner synchronization, and removes selected WhatsApp booking handoffs.

The original current worktree and staging current worktree are both dirty. The historical 106-commit comparison excludes each worktree's uncommitted changes. In particular, the current staging worktree contains additional uncommitted backend changes that are not in commit `27df6bb`; some of those are attempts at Agent invite persistence. They must not be mistaken for reviewed or committed staging implementation.

All three named P0 issues remain blockers. At the specified commit, Agent invite and salon workflows still use local state; the current uncommitted staging attempt at durable invitation redemption is still incompatible with checked-in RLS/status policies. The Owner dashboard requests a bookings URL for which the server route is absent. Do not treat source reports, mocks, or the staging commit as live database/browser acceptance.

## 1. History reviewed

The 106 commits form one linear descendant chain; there is no divergent merge to resolve. Major functional strands in the reviewed history:

1. **Voice/localization and deployment hygiene:** translation/security validation, locale persistence and tests; migration rollback work; API build and Vercel configuration cleanup. The history removes `api/translate-voice.mjs` and `server/vercelTranslateVoice.ts`.
2. **Agent invitation UX and WhatsApp containment:** invitation form fail-closed behavior and reduced sample data; browser booking share, customer management and public booking surfaces move away from WhatsApp handoffs. WhatsApp operations are not removed wholesale.
3. **Browser-first booking lifecycle:** customer self-service links, browser status updates, booking notifications for Owners, rescheduling/cancellation behavior, PostgreSQL-backed Owner queue work, idempotent public booking retries and booking quota protections.
4. **Persisted public customer / QR flows:** E.164 phone handling, persisted customer profiles, returning-customer identity, QR registration inbox, public salon lookup and tenant-scoped Owner/Founder views.
5. **PostgreSQL security and staging reliability:** signed actor context and RLS scoping, explicit database failure handling, migration additions, deterministic test cleanup, staging seed tooling, browser/unit tests and final customer-flow repairs.

The top of the history records final Public Customer acceptance blockers, not a complete four-role/live deployment acceptance. The separate audit reports document that live database and browser evidence remained blocked. This review did not rerun tests or repeat those environment checks.

## 2. Changed paths and purpose

### Runtime, persistence and database

| Changed path | Purpose in the staging line |
|---|---|
| `server/app.ts` | Adds/repairs public customer, booking and Owner synchronization routes; retires selected WhatsApp-facing customer paths; adds rate limits and explicit persistence failures. |
| `server/conciergeEngine.ts` | Coordinates PostgreSQL-backed customer, booking and salon state with legacy/local concierge behavior; includes lifecycle and error-handling changes. |
| `server/postgresRepo.ts` | Adds tenant-scoped booking/customer/QR persistence, idempotency and actor-context operations used by the browser portal and Owner views. |
| `server/security.ts` | Adds signed PostgreSQL actor context and related request/security helpers. |
| `server/voicePipeline.ts`, `server/voiceStore.ts` | Locale/voice pipeline and persisted voice interface/type updates. |
| `src/types/concierge.ts` | Extends shared concierge/public-flow types to support the new source behavior. |
| `db/migrations/003_rollback.sql` | Revises rollback handling for schema changes; must be checked against the exact migration state before any database use. |
| `db/migrations/004_counter_notifications_runtime_grant.sql` | Adds a scoped runtime grant for booking/counter notification writes. |
| `db/migrations/20261128_public_qr_registration.sql` | Adds persistence support for public QR customer registration and its timestamp/inbox behavior. |
| `api/translate-voice.mjs` *(deleted)*, `server/vercelTranslateVoice.ts` *(deleted)* | Removes the legacy voice translation API implementation. This is not equivalent to removing WhatsApp booking or messaging behavior. |

### Web application

| Changed path | Purpose in the staging line |
|---|---|
| `src/components/CustomerBookingFlow.tsx` | Browser-first customer registration and booking, persisted identity/profile handling, validation, and explicit error behavior. |
| `src/components/MyBookingPage.tsx` | Browser self-service booking status/actions and customer-facing links; removes WhatsApp dependence from the management path. |
| `src/components/PublicSalonDealPage.tsx` | Public QR/deal page and registration flow improvements with database-backed customer links. |
| `src/components/SalonOwnerDashboard.tsx` | PostgreSQL-backed booking/QR registration views, lifecycle synchronization and browser-first customer handling. |
| `src/components/AddNewAgentModal.tsx` | Fail-closed invitation creation UX; does not itself make redemption durable or approved. |
| `src/components/SalonRetentionSettingsPanel.tsx` | Removes/adjusts selected WhatsApp demo and retention controls; does not remove all legacy WhatsApp features. |
| `src/components/phoneE164input.tsx` *(added)* | Shared international phone input and normalization UI. |
| `index.html` | Browser app metadata adjustment. |

`src/App.tsx`, `src/components/FieldAgentHub.tsx`, and `src/components/TabsSection.tsx` are not among the 36 paths changed by the 106 commits. Their existing application behavior therefore remains an integration dependency; do not replace them with staging assumptions.

### Build, tests and staging support

| Changed path | Purpose in the staging line |
|---|---|
| `package.json`, `package-lock.json` | Adds/updates browser, staging and test tooling/scripts and corresponding lock data. |
| `playwright.config.ts` *(added)* | Browser-test configuration. |
| `scripts/build-api.mjs`, `tsconfig.server.json`, `vercel.json` | Align API compilation/deployment inputs with removed translation endpoint and current server build. |
| `scripts/clean-test-state.mjs` *(added)* | Resets local test state; it is state-mutating and was not run in this review. |
| `scripts/seed-staging-salon.mjs` *(added)* | Creates synthetic staging salon data; it was not run. |
| `reports/public-customer-live-acceptance-report.md` *(added)* | Records Public Customer source/live acceptance state and blockers. |
| `tests/browser/public-customer.spec.ts` *(added)* | Browser-level Public Customer scenarios. |
| `tests/phase0b2a-rls-context.test.ts` | RLS actor-context test adjustment. |
| `tests/phase0c-booking-lifecycle.test.ts` | Booking lifecycle and PostgreSQL integration test additions. |
| `tests/phase0c-customer-flow-repairs.test.ts` *(added)* | Focused customer-flow persistence, validation and failure-path tests. |
| `tests/phase0c-local-handling.test.ts` *(added)* | Local/offline behavior and explicit failure-path tests. |
| `tests/phase0c-voice-security.test.ts` *(added)* | Voice endpoint authorization/validation tests. |
| `tests/phone-e164.test.ts` *(added)* | Phone normalization and validation tests. |

## 3. Web portal versus legacy WhatsApp

The integration target is the **web-based portal**: public salon/QR entry, browser booking and management, PostgreSQL-backed Owner queue, Agent onboarding/submission, and Founder review. `CustomerBookingFlow`, `MyBookingPage`, `PublicSalonDealPage`, and the Owner booking view are web surfaces. Browser booking should remain authoritative and usable without WhatsApp.

The staging history deliberately removes WhatsApp handoffs from parts of the public customer flow and retires selected demo/endpoints. That does **not** make every WhatsApp reference obsolete. The original app still has WhatsApp status/pairing/invitation surfaces, Agent workflow copy and webhook/billing paths; these live in areas including `src/App.tsx`, `src/components/FieldAgentHub.tsx`, salon components and `server/app.ts`. Preserve these legacy/optional workflows unless separately approved. In particular, do not interpret voice-translation endpoint deletion as blanket WhatsApp retirement.

## 4. What is already present in the original worktree

The original base already has the web application and portal components. The staging line does not introduce `src/App.tsx` or the whole public booking architecture; it enhances existing components and persistence paths.

Comparing current file bytes across the two worktrees, these staging-changed files are identical at review time:

- `db/migrations/003_rollback.sql`
- `scripts/build-api.mjs`
- `server/voicePipeline.ts`
- `server/voiceStore.ts`
- `src/components/PublicSalonDealPage.tsx`
- `tsconfig.server.json`
- `vercel.json`

The original current worktree also has the two removed translation endpoint files absent, matching the staging deletion outcome. This is a current-worktree comparison, not proof that the content was committed in the original branch.

Other overlapping staging/original paths exist in both worktrees but differ in content, including `server/app.ts`, `server/conciergeEngine.ts`, `server/postgresRepo.ts`, `server/security.ts`, and `src/components/SalonOwnerDashboard.tsx`. Staging enhancements to `CustomerBookingFlow`, `MyBookingPage`, `AddNewAgentModal`, types and retention settings also differ from their original counterparts. These are not safe file-copy/overwrite candidates; compare and port reviewed hunks while retaining original interfaces and local edits.

The original has 24 tracked modified paths plus untracked reports, tests, and other artifacts. The staging worktree has 9 tracked modified paths plus untracked data, reports and tests. Current staging modifications include `api/index.mjs`, `server/app.ts`, `server/conciergeEngine.ts`, `server/postgresRepo.ts`, `CustomerBookingFlow.tsx` and tests; those changes are **after** the specified `27df6bb` commit and are not part of the 106-commit history. The original has its own different uncommitted changes on several of the same paths. Preserve both worktrees exactly.

## 5. Conflict and duplicate-functionality assessment

- **Core backend overlap:** `server/app.ts`, `server/conciergeEngine.ts`, `server/postgresRepo.ts` and `server/security.ts` are high-conflict integration points: route contracts, actor context, transaction helpers and existing in-progress edits overlap.
- **Portal UI overlap:** The staging diff substantially rewrites `SalonOwnerDashboard.tsx` and updates public booking components. Porting whole files risks replacing original interface work. The original web portal is not a duplicate to delete; it is the base to retain.
- **Booking persistence duplication:** The original already has local and PostgreSQL booking pathways. Avoid introducing a second endpoint/state source. Keep one authoritative PostgreSQL-backed customer booking and Owner queue path, with existing local/demo behavior only where explicitly intended.
- **Schema overlap:** The staging migration additions and the original's dirty migration edits require an exact schema/migration comparison. `003_rollback.sql` is byte-identical across current worktrees, but this does not establish deployed migration state or authorize DDL.
- **Translation build cleanup:** The translation endpoint deletions overlap the original's current deletion state. Do not repeat cleanup or remove adjacent WhatsApp functionality.
- **Worktree-only staging work:** Do not merge uncommitted staging `api/index.mjs` or other dirty deltas as though they belong to the requested 106 commits. They differ from original current files and have not received this review.
- **Tests and scripts:** Browser/test/seed tooling is useful, but scripts that clean or seed state must only run in a separately authorized test environment. They were not executed here.

## 6. P0 blocker review

The specified commit `27df6bb` is older than the current dirty staging worktree. At that commit, Agent invite redemption and salon creation are local-state paths. The current uncommitted staging backend attempts to add durable Agent invitation calls; those changes are not part of the 106 commits and still do not close the blocker. This distinction must be maintained during integration.

### P0-1 — Agent invitation redemption and pending approval

**At `27df6bb`:** `server/app.ts` enrollment routes use the local invitation inspection/consume flow. This is not durable PostgreSQL redemption.

**Current dirty staging attempt:** `server/app.ts` calls `inspectAgentInviteInPostgres()` and `consumeAgentInviteInPostgres()`, but the checked-in policies make the PUBLIC_FLOW approach fail closed for an ordinary non-bypass role: `agent_invite_tokens` is Founder-only in `db/migrations/001_production_rls.sql`; `app_users` has no public insert policy; and `agent_profiles` in `db/migrations/003_reconcile_authoritative_schema.sql` has no public insert policy and does not permit a pending status. The attempted repo helper inserts the profile as `ACTIVE`, and the route immediately creates an Agent session. Its separate inspection and consumption steps also leave a check/lock race. The invite is therefore neither safely redeemable under verified policies nor gated for Founder approval.

**Files and dependencies:** `server/postgresRepo.ts` (`inspectAgentInviteInPostgres`, `consumeAgentInviteInPostgres`, `reviewAgentStatusInPostgres`); `server/app.ts` (GET/POST Agent enrollment and Founder Agent status route); `db/migrations/001_production_rls.sql`, `db/migrations/003_reconcile_authoritative_schema.sql`, and a reviewed additive enrollment/RLS migration (the existing plan proposed a `005_...` migration name, not an authorized migration); `server/security.ts` only if a narrow pending-account access gate is needed; `tests/phase4-agent-invite-persistence.test.ts` and guarded PostgreSQL RLS/concurrency tests.

Resolve the exact live schema, migration history, runtime role/grants, and approval semantics first. Then implement atomic token lock + user/profile creation + invite consumption, narrow row-scoped policies, pending status, and an approval transaction that activates only the matched account. Do not issue an operational Agent cookie before approval.

### P0-2 — Durable Agent salon submission and Founder pending queue

**At `27df6bb` and in the current dirty implementation:** `POST /api/agent/salons` is not a durable pending application. The current route checks that PostgreSQL is configured but then calls local `registerSalonAssignment()` / `registerSalonOwnerAccount()` and returns active-looking state. `GET /api/agent/salons` reads local state. `FieldAgentHub.tsx:handleDispatchStep1()` calls `onSalonCreated`; `src/App.tsx:handleSalonCreated()` creates local onboarding/invitation state. The schema has no `agent_salon_submissions` table, and the Founder view has no durable pending application queue. Billing status is not a substitute for application approval.

**Files and dependencies:** `server/app.ts` (Agent GET/POST and new Founder list/decision routes); `server/postgresRepo.ts` (create/list/review submission helpers); `src/components/FieldAgentHub.tsx` (submit and pending result); `src/App.tsx` (callback wiring and remove local success-as-persistence); `src/components/TabsSection.tsx` (render actual Founder queue); an additive migration defining `agent_salon_submissions`, indexes and Agent/Founder RLS; focused persistence/UI tests such as the proposed `tests/phase4-agent-salon-submission.test.ts`.

Define required form fields and whether approval/rejection provisions a salon before implementation. Submission must derive `agent_id` from the authenticated approved Agent, persist only sanitized collected fields, return success only after commit with `PENDING_REVIEW`, and never create/activate an operational salon on submission. Founder list/review must be database-backed and other Agents must not see the submission.

### P0-3 — Authenticated Owner bookings GET endpoint

`src/components/SalonOwnerDashboard.tsx` requests `GET /api/salons/${salonId}/bookings`; no matching `app.get('/api/salons/:salonId/bookings', ...)` exists in `server/app.ts`. The repository helper `listSalonBookingsFromPostgres()` exists, but does not implement the URL contract. The dashboard's non-OK response path returns without displaying an error, so an unavailable endpoint/database can look like an empty queue.

**Files and dependencies:** `server/app.ts` (authenticated GET); `server/postgresRepo.ts:listSalonBookingsFromPostgres()` and, if required, an active-membership assertion; `server/security.ts:requireSalonTenantAccess(false)` only if its authorization contract needs a narrowly scoped database membership check; `src/components/SalonOwnerDashboard.tsx` (distinct loading/empty/error/retry states); route and tenant-isolation tests in `tests/phase0c-booking-lifecycle.test.ts` or a focused Owner-route test.

Confirm whether active Owner membership is authoritative through `salon_memberships` or `app_users.salon_id`, and verify `app_users`, salons/bookings, RLS/grants and the runtime role. Bind authenticated user, active membership, actor context, RLS salon context and query parameter to the same salon. Deny unauthenticated, Agent and cross-tenant access; return visible 5xx on missing DB/query failure, never a successful empty fallback.

## 7. Recommended integration and implementation sequence

1. **Keep the current worktrees untouched.** Do not merge, cherry-pick, switch, reset, stash, clean or overwrite either worktree. Treat only the requested commit range as the 106-commit staging history; separately inventory any future use of dirty changes.
2. **Prepare a controlled integration branch/worktree from the original base after explicit authorization.** Port reviewed backend and UI hunks rather than applying the entire staging tip. Preserve the existing original web booking interface and all WhatsApp/legacy files unless specifically approved for removal.
3. **First implementation task: Agent invite redemption + pending approval.** Before migration work, establish the exact intended database/schema/role using authorized read-only evidence. Implement an atomic, narrowly scoped enrollment transaction and pending/Founder approval gate, then test rollback, replay, concurrency, RLS and post-approval auth. This is the first dependency because the other Agent workflows require a persisted, approved Agent identity.
4. **Second: durable Agent salon applications and Founder pending queue.** Add a separate pending-submission model, scoped RLS, repository/API/UI wiring and persistence/failure tests; do not activate a salon as a side effect of submission.
5. **Third: authenticated Owner bookings GET.** Resolve authoritative Owner membership, implement the route and visible dashboard error state, and test two-tenant isolation and database outage.
6. **Only after source/test completion:** request approval for isolated staging database tests, verify exact Preview commit/target and synthetic data, then run browser/four-role acceptance. No migration, seeding, deployment or production action is authorized by this source-only review.

## Remaining blockers and first task

**Recommended first implementation task:** make Agent invite redemption atomic and RLS-compatible while creating a pending, non-operational Agent; Founder approval must be the only path to an active Agent session. Begin only after the authoritative schema, migration state, runtime role/grants and pending-approval contract are confirmed.

**Remaining P0 blockers:** (1) durable Agent invitation redemption plus pending approval; (2) durable Agent salon submission plus Founder pending queue; (3) authenticated Owner bookings GET with active membership verification and visible UI error handling. Also unresolved before launch are live schema/migration and runtime-role verification, database-backed two-tenant acceptance, Preview/browser four-role acceptance, and confirmation that current uncommitted changes in both worktrees are not accidentally included.
