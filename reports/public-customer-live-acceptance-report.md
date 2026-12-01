# Public Customer Live Acceptance Report

**Current decision (2026-12-01): PARTIALLY COMPLETE — EXTERNAL BLOCKER**

The latest executed acceptance attempt and per-requirement results are recorded in **Final completion attempt — 2026-12-01** below. That section supersedes earlier snapshot-level statuses and test totals in this report.

The Public Customer repairs are committed and deployed to the existing `staging-phase0b` Preview. The known RLS assertion failure is fixed. Live acceptance is blocked because the confirmed staging database is missing required migration-003 objects, the available database role cannot apply DDL, the expected synthetic salons do not exist in the current branch snapshot, and the Preview is SSO-protected while the Vercel CLI remains logged out. A user-reported earlier successful seed and live test result conflicts with this observation; the earlier run's database identity and output are not available in the checked workspace/history, so the discrepancy remains unresolved.

## Commit and Preview

- Branch: existing `staging-phase0b`; pushed with a normal fast-forward.
- Application commit: `1dac5651b58e65986cdbfff7ed911ce009d10837`
- Preview: https://workcraft-app-git-staging-phase0b-workcraft79-8944.vercel.app
- Vercel deployment: https://vercel.com/workcraft79-8944/workcraft-app/7CefRSUi7Tp5hTqbFgZRqzuM8oiw
- Status for the application commit: **success / deployment completed**.
- Preview access check redirected to Vercel login/SSO. Protection was not disabled.

## Reconciliation with earlier staging verification

The current read-only database check conclusively identifies its Neon target:

- Host / endpoint: `ep-red-bonus-be8ncre4-pooler.c-9.us-east-2.aws.neon.tech` / endpoint ID `ep-red-bonus-be8ncre4`
- Neon project ID: `withered-resonance-47980505`
- Neon branch ID: `br-cold-hall-beahmb64` (matches the supplied existing `staging-phase0` branch ID)
- Neon timeline ID observed for this connection: `a05be4e807f1731ee62e67e5183dbd3d`
- Database / schema: `neondb` / `public`
- Connected role: `workcraft_staging_verify`

On that exact branch, the read-only check found zero salons and confirmed `bookings.usage_counted` is absent, as are `get_public_stylist_busy_blocks(...)`, `upsert_public_booking_client(...)`, and `increment_salon_monthly_booking_usage(...)`. The required tables and extensions are present, and RLS remains enabled and forced on `salons`, `clients`, `bookings`, and `booking_access_tokens`.

The user reports an earlier verification that seeded both QA salons and passed customer/booking persistence and cross-salon isolation tests. No matching run output, connection identity, migration evidence, or seed record was found in the accessible repository reports, Git history, or session records. The existing implementation progress reports instead say no live database was contacted at those points. Therefore, the earlier endpoint, database, schema, and Neon branch cannot be independently established or compared. It would be incorrect to treat the two results as interchangeable or to dismiss the earlier result.

**Cause of the discrepancy: undetermined.** Possibilities include a different endpoint/branch, a later rollback/reset/cleanup, or an earlier report based on a different state; none is proven by available evidence. The current result is definitively from the supplied branch ID, but it does not explain the earlier reported success.

Migration 003 is genuinely incomplete on the confirmed branch: the direct catalog checks and live integration failures independently confirm missing required objects. There is no migration ledger table to resolve whether it was never applied or only partially applied. No DDL or seed data was executed during this reconciliation.

**Authorized migration action required:** an authorized Neon project/database owner must open the existing Workcraft Portal project and existing `staging-phase0` branch (`br-cold-hall-beahmb64`) in Neon Console, use its SQL Editor (or `psql`) against endpoint `ep-red-bonus-be8ncre4`, database `neondb`, and owner/DDL-capable role `neondb_owner`. Before any DDL, run the read-only identity check `SELECT current_setting('neon.branch_id'), current_database(), current_schema();` and proceed only if it returns `br-cold-hall-beahmb64`, `neondb`, and `public`. Review the checked-in `db/migrations/003_reconcile_authoritative_schema.sql`, then apply only that forward migration to this existing branch. Do not use the rollback migration or modify production. Because migration 003 drops and recreates several RLS policies, the authorized operator must review those policy statements and verify the resulting protections before approval; this report does not authorize applying it. The available `workcraft_staging_verify` role is not a member of `neondb_owner`, does not own the tables, and cannot create in `public`, so it cannot perform this action.

## Exact files changed

- `package.json`
- `package-lock.json`
- `playwright.config.ts`
- `server/app.ts`
- `server/conciergeEngine.ts`
- `server/postgresRepo.ts`
- `server/security.ts`
- `src/components/CustomerBookingFlow.tsx`
- `tests/browser/public-customer.spec.ts`
- `tests/phase0b2a-rls-context.test.ts`
- `tests/phase0c-customer-flow-repairs.test.ts`
- `reports/public-customer-live-acceptance-report.md`

`.data/` and generated `test-results/` were not staged or committed.

## Defects repaired

- The Founder RLS-context test expected five queries although the transaction now executes four (`BEGIN`, GUC setup, caller query, `COMMIT`). The assertion now checks the actual four-query sequence without weakening the context assertions.
- Pakistani mobile validation now checks mobile prefixes and national length after trunk-zero normalization; invalid Pakistani landline prefixes are rejected.
- A configured PostgreSQL customer lookup failure no longer degrades to a successful “not found” response or process-local fallback.
- Public availability now requires an active selected service and derives duration from PostgreSQL service data. Missing/invalid database hours fail closed, and the booking UI waits for service selection and displays the returned availability reason.
- Browser acceptance now defines journeys for both requested synthetic salon codes, checks duplicate phone behavior, persisted registration/booking data, returning links, availability, stylist selection, and booking-link retrieval. These journeys are implemented but not yet executable against the current staging database state.

## Staging database verification

The connection target was independently checked against the supplied staging identity before database access:

- Host: `ep-red-bonus-be8ncre4-pooler.c-9.us-east-2.aws.neon.tech`
- Database: `neondb`
- Role: `workcraft_staging_verify`; `rolsuper=false`, `rolbypassrls=false`.
- This URL came from the existing local `.env` only after explicit authorization and exact host/database verification. The Vercel Preview environment could not be injected because `vercel whoami` continued to report `Logged out`.
- No production database was accessed.

Read-only schema checks found the expected public tables, `pgcrypto`, `btree_gist`, text IDs, `public_code`, the booking overlap exclusion constraint, and `ENABLE/FORCE ROW LEVEL SECURITY` on the protected tables checked. However, the live integration suite found migration-003 requirements missing: `bookings.usage_counted`, `get_public_stylist_busy_blocks(...)`, and `upsert_public_booking_client(...)`. There is no migration metadata table to establish a recorded migration version. Repository migration `db/migrations/003_reconcile_authoritative_schema.sql` contains these missing objects; **no migration was applied**.

The connected role is not a member of `neondb_owner`, cannot create in `public`, and does not own the affected tables. Applying migration 003 with this role would fail, so migration execution stopped. No schema or RLS policy was changed.

At the time of the current read-only check, both `wc_qa_a_20261130` and `wc_qa_b_20261130` were absent from the confirmed branch. Read-only counts after the failed integration run confirmed zero rows in `salons`, `clients`, `services`, `stylists`, `bookings`, `app_users`, and `barbers`; no test data was left behind. This does not establish whether the user-reported earlier seed occurred on the same branch at an earlier time. No synthetic salons were seeded during this task because the required schema migration could not be applied.

## Tests and checks

Commands executed in `/workspaces/workcraft-public-customer`:

| Command | Result |
|---|---|
| `npx tsx --test tests/phase0b2a-rls-context.test.ts` | **PASS 7/7**, including pooled-connection GUC reset and route spoofing checks. |
| `npm run lint` | **PASS** (`tsc --noEmit`). |
| `npx playwright test --list` | **PASS**, discovered both salon journey tests. This is discovery only, not browser execution. |
| `npx vite build --outDir /tmp/workcraft-customer-vite-build-live` | **PASS**, existing large-chunk warning. |
| `npx esbuild server/vercelIndex.ts --bundle --format=esm --platform=node --target=node20 --packages=external --outfile=/tmp/workcraft-customer-api-live.mjs` | **PASS**. |
| `npx tsx --test tests/phase0c-quota-trigger-integration.test.ts` with the exact-host-verified staging URL and `CONFIRM_STAGING_PG_TESTS=1` | **FAIL 0/3; skipped 0**. Test 1: missing `get_public_stylist_busy_blocks(...)`; test 2: missing `bookings.usage_counted`; test 3: booking fails with missing `upsert_public_booking_client(...)`. Cleanup ran; subsequent table counts were zero. |

The existing implementation progress report records prior isolated mock runs of `tests/phase0c-customer-flow-repairs.test.ts` (**10/10 PASS**) and `tests/phase0c-booking-lifecycle.test.ts` (**13/13 PASS**). Those were not repeated because no subsequent application-code changes required regression verification. They are not live PostgreSQL evidence.

## Browser and tenant-isolation evidence

- The RLS-context unit suite passes **7/7** and verifies transaction-local context reset on a reused connection using its test pool.
- Live PostgreSQL inspection confirmed RLS is enabled and forced on the checked protected tables, but live cross-salon read/write requests were **not run** because the migration objects and both salons are missing.
- No customer registration, duplicate-phone submission, actual slot selection, stylist selection, booking write, personal-link retrieval, owner appointment API request, or complete Playwright journey was executed against the live application.
- The two browser tests are discoverable, but execution is blocked by the missing database schema/data and Preview SSO access.

## Remaining external blockers

1. Reconcile the user-reported earlier successful staging run by providing its endpoint/branch/database identity and test/seed output, or confirm the current verified branch snapshot is authoritative.
2. An authorized Neon owner must review and apply migration 003 to the existing confirmed staging branch, including review of its RLS policy changes. The current `workcraft_staging_verify` role cannot perform DDL.
3. After the approved migration, prepare/restore the two requested synthetic salons in that same branch with active services, stylists, and operating hours; verify their persistence before browser testing.
4. Vercel CLI authentication must be available in this workspace to use the configured Preview environment variables. The deployment completed, but Preview requests redirect to SSO; do not disable protection.
5. Rerun the failed live PostgreSQL suite, then execute both live Playwright journeys and actual cross-tenant owner/API tests against the deployed Preview and the same verified staging branch.

**Final decision: PARTIALLY COMPLETE — EXTERNAL BLOCKER**

---

## Final completion attempt — 2026-12-01

**Overall status: PARTIALLY COMPLETE — EXTERNAL BLOCKER.** The application fix in this attempt was committed and deployed successfully to the existing Preview, but no authorized DDL credential, usable Vercel Preview session, or existing QA salon data was available. Requirements 1–5 therefore do not all pass. No production resource was accessed or changed; no database DDL, seed, branch, or RLS policy change was made.

### Results for the five requirements

| Requirement | Result | Evidence |
|---|---|---|
| 1. Apply and verify migration 003 | **BLOCKED** | Read-only connection verified Neon branch `br-cold-hall-beahmb64`, database `neondb`, schema `public`, role `workcraft_staging_verify`. The role is not a member of `neondb_owner`, is not superuser or RLS-bypass, and lacks `CREATE` on `public`. `bookings.usage_counted` and all three required migration functions are absent. No migration was applied. |
| 2. Restore both synthetic salons | **BLOCKED** | Read-only query on the same verified branch returned `qa_salon_count=0` for `wc_qa_a_20261130` and `wc_qa_b_20261130`. No authorized staging write role was available, so neither salon was seeded. |
| 3. Real PostgreSQL customer/booking tests | **BLOCKED** | The previously executed live quota/booking integration command failed **0/3** because migration-003 objects are missing. No successful live registration, duplicate-phone, availability, booking persistence, or personal-link retrieval run is evidenced. |
| 4. Both complete Playwright journeys | **BLOCKED** | Both browser tests were executed against the existing Preview. **2 failed at page entry** because Preview SSO redirected to a Vercel “Log in to Vercel” screen; neither customer journey reached the application. Browser evidence is in `test-results/` (untracked, not committed). |
| 5. Real API cross-tenant isolation | **BLOCKED** | No real cross-salon customer, booking, owner appointment, or API requests could pass Preview SSO. Staging catalog read confirmed RLS is enabled and forced on the four checked tables and found 14 relevant policies, but this is not proof of actual application/API tenant isolation. Pooled-context unit checks and mocked route-isolation tests pass; they are not a substitute for live checks. |

### Identity, permissions, migration and security

The latest identity query again returned endpoint host `ep-red-bonus-be8ncre4-pooler.c-9.us-east-2.aws.neon.tech`, Neon branch `br-cold-hall-beahmb64`, database `neondb`, schema `public`, and role `workcraft_staging_verify`. It returned `rolsuper=false`, `rolbypassrls=false`, `is_owner_member=false`, and `can_create_public=false`. Catalog checks returned `usage_counted=false`, `busy_blocks_fn=false`, `upsert_client_fn=false`, `increment_usage_fn=false`, `qa_salon_count=0`, `relevant_policy_count=14`, and `rls_force_count=4`.

The migration `db/migrations/003_reconcile_authoritative_schema.sql` was inspected. It creates the missing booking functions/column and changes policies, so applying it requires owner/DDL authorization and post-migration security verification. No authorized DDL credentials are present in this workspace. The exact unblock action remains: an authorized Neon owner must verify the same branch/database/schema, review migration 003 including its policy changes, apply only the forward migration there, and verify resulting constraints, function privileges, and RLS policies. Do not apply the rollback migration or use production.

The Vercel CLI is not installed and there is no local Vercel auth file or token in the current environment. The Preview remains SSO-protected; no protection setting was changed. A Vercel-authorized identity must provide an approved way to access the existing Preview (or an authorized Preview environment session) before browser/API acceptance can proceed.

### Repair and exact changed files

This continuation repaired a reproducible returning-customer identity defect: if the local customer cache already contained a matching phone under a stale ID, the customer link could be signed for that stale ID rather than PostgreSQL’s authoritative customer ID. The cache now prefers the authoritative ID, removes duplicate stale cache entries for that salon/phone, and relinks cached appointments. A focused regression assertion checks that the returned client ID equals the persisted mock-PostgreSQL ID. The repair does not alter database policies or seed data.

Files changed by the complete Public Customer work on `staging-phase0b`:

- `package.json` — test/build dependencies and scripts.
- `package-lock.json` — corresponding lockfile updates.
- `playwright.config.ts` — local/Preview browser target configuration.
- `server/app.ts` — customer-flow API behavior and request handling.
- `server/conciergeEngine.ts` — customer profile identity reconciliation, validation, availability, and booking flow.
- `server/postgresRepo.ts` — PostgreSQL-backed public customer persistence/context handling.
- `server/security.ts` — phone/token security helpers.
- `src/components/CustomerBookingFlow.tsx` — service/availability flow.
- `tests/browser/public-customer.spec.ts` — two real-journey acceptance cases; not passed live.
- `tests/phase0b2a-rls-context.test.ts` — corrected four-query expectation and pooled GUC checks.
- `tests/phase0c-customer-flow-repairs.test.ts` — customer-flow regression coverage, including authoritative ID consistency.
- `reports/public-customer-live-acceptance-report.md` — this acceptance evidence and status.

`.data/` and `test-results/` were not staged or committed.

### Deployment

- Existing branch: `staging-phase0b` (normal fast-forward; no new branch).
- Latest application code commit: `6bf7f779ffadc019ffdea4c04299a6ce2aa3704d`.
- Existing Preview URL: https://workcraft-app-git-staging-phase0b-workcraft79-8944.vercel.app
- Vercel deployment status for the latest application commit: **success / completed**. GitHub Vercel status target: https://vercel.com/workcraft79-8944/workcraft-app/BcomftcGVABSdPM43oC5WDoxJEhb
- The Preview URL redirects to Vercel SSO. Successful deployment is not evidence that the protected application journey was completed.

### Commands and actual results in this continuation

| Command | Result |
|---|---|
| `npx tsx --test tests/phase0b2a-rls-context.test.ts` | **PASS 7/7**, including pooled-connection GUC reset, transaction rollback, and route identity checks. |
| `npx tsx --test tests/phase0c-customer-flow-repairs.test.ts tests/phone-e164.test.ts` | **PASS 13/13**, including the stale in-memory ID vs. PostgreSQL customer ID regression and phone validation. Expected simulated database-failure logs appeared in fail-closed tests. |
| `npx tsx --test tests/phase0c-booking-lifecycle.test.ts tests/phase0c-voice-security.test.ts` | **PASS 16/16**. These are unit/mock-backed behavior checks, not live PostgreSQL tenant evidence. |
| `npm run lint` | **PASS** (`tsc --noEmit`). |
| `npx vite build --outDir /tmp/workcraft-customer-vite-build-final` | **PASS**, with the existing large-chunk warning. |
| `npx esbuild server/vercelIndex.ts --bundle --format=esm --platform=node --target=node20 --packages=external --outfile=/tmp/workcraft-customer-api-final.mjs` | **PASS**. |
| Read-only staging identity/catalog query (using the pre-existing `.env` URL only after exact host/database verification) | **PASS for identity verification**; confirmed exact staging branch and showed migration objects/salons absent as listed above. No writes. |
| `npx playwright test tests/browser/public-customer.spec.ts` with `PLAYWRIGHT_BASE_URL=https://workcraft-app-git-staging-phase0b-workcraft79-8944.vercel.app` and verified staging test variables | **BLOCKED; 2 failed at entry**. Both page snapshots show Vercel login/SSO, not the application. No booking or API journey was performed. |
| `npx tsx --test tests/phase0c-quota-trigger-integration.test.ts` with `STAGING_DATABASE_URL`, exact `EXPECTED_STAGING_DB_HOST`, and `CONFIRM_STAGING_PG_TESTS=1` (previous live execution) | **FAIL 0/3, skipped 0**: missing `get_public_stylist_busy_blocks(...)`, missing `bookings.usage_counted`, and missing `upsert_public_booking_client(...)`. Test cleanup left no data. This was not rerun because the branch schema did not change. |

Earlier successful unit/build results and the historical reconciliation remain documented above; they do not upgrade the blocked real-database, browser, or application/API isolation results.

### Remaining blockers

1. An authorized Neon owner/DDL-capable staging credential is required to review and apply migration 003 on the exact existing staging branch, then verify its security changes.
2. The same authorized staging writer must restore/create both requested QA salons with active services, stylists, and operating hours and verify their persistence.
3. Vercel-authorized access to the already deployed, SSO-protected Preview is required to run the real customer journeys and actual cross-tenant API tests.
4. After those blockers are resolved, rerun live PostgreSQL registration/duplicate/availability/booking/link tests, both Playwright journeys, and application/API cross-tenant customer, booking, and appointment tests. Acceptance remains incomplete until all pass against this same branch and Preview.

**Final decision: PARTIALLY COMPLETE — EXTERNAL BLOCKER.**
