# Public Customer Live Acceptance Report

**Decision: PARTIALLY COMPLETE — EXTERNAL BLOCKER**

The Public Customer repairs are committed and deployed to the existing `staging-phase0b` Preview. The known RLS assertion failure is fixed. Live acceptance is blocked because the confirmed staging database is missing required migration-003 objects, the available database role cannot apply DDL, the expected synthetic salons do not exist, and the Preview is SSO-protected while the Vercel CLI remains logged out.

## Commit and Preview

- Branch: existing `staging-phase0b`; pushed with a normal fast-forward.
- Application commit: `1dac5651b58e65986cdbfff7ed911ce009d10837`
- Preview: https://workcraft-app-git-staging-phase0b-workcraft79-8944.vercel.app
- Vercel deployment: https://vercel.com/workcraft79-8944/workcraft-app/7CefRSUi7Tp5hTqbFgZRqzuM8oiw
- Status for the application commit: **success / deployment completed**.
- Preview access check redirected to Vercel login/SSO. Protection was not disabled.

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

Both `wc_qa_a_20261130` and `wc_qa_b_20261130` were absent. Read-only counts after the failed integration run confirmed zero rows in `salons`, `clients`, `services`, `stylists`, `bookings`, `app_users`, and `barbers`; no test data was left behind. No synthetic salons were seeded because the required schema migration could not be applied.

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

The existing implementation progress report records prior isolated mock runs of `tests/phase0c-customer-flow-repairs.test.ts` (**10/10 PASS**) and `tests/phase0c-booking-lifecycle.test.ts` (**13/13 PASS**). Those were not repeated because those test results predated no subsequent application-code changes. They are not live PostgreSQL evidence.

## Browser and tenant-isolation evidence

- The RLS-context unit suite passes **7/7** and verifies transaction-local context reset on a reused connection using its test pool.
- Live PostgreSQL inspection confirmed RLS is enabled and forced on the checked protected tables, but live cross-salon read/write requests were **not run** because the migration objects and both salons are missing.
- No customer registration, duplicate-phone submission, actual slot selection, stylist selection, booking write, personal-link retrieval, owner appointment API request, or complete Playwright journey was executed against the live application.
- The two browser tests are discoverable, but execution is blocked by the missing database schema/data and Preview SSO access.

## Remaining external blockers

1. A staging database owner/DDL-capable credential or authorized migration execution is required to apply the already-reviewed forward migration `003_reconcile_authoritative_schema.sql`. The current `workcraft_staging_verify` role cannot perform the required DDL.
2. After migration, seed the two requested synthetic salons in the existing staging Neon branch, with active services, stylists, and operating hours.
3. Vercel CLI authentication must be available in this workspace to use the configured Preview environment variables. The deployment itself completed, but Preview requests redirect to SSO; do not disable protection.
4. Rerun the failed live PostgreSQL suite, then execute both live Playwright journeys and actual cross-tenant owner/API tests against the deployed Preview and verified staging database.

**Final decision: PARTIALLY COMPLETE — EXTERNAL BLOCKER**
