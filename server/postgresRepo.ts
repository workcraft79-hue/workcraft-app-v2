The public customer workflow has been updated to be strictly PostgreSQL-authoritative and fail closed whenever PostgreSQL is configured, verified against offline mock PostgreSQL pools.
1. Exact Files Changed
server/conciergeEngine.ts
server/postgresRepo.ts
server/app.ts
tests/phase0c-customer-flow-repairs.test.ts
2. Source-Level Defects Repaired
PG-first salon code resolution (server/conciergeEngine.ts, server/postgresRepo.ts): resolveSalonIdByPublicCodeAsync() now verifies the public salon code in PostgreSQL before accepting any local in-memory match, preventing local seeded salons from validating absent database records, while preserving local-only lookup when PostgreSQL is unconfigured. findSalonByPublicCodeInPostgres() propagates query/connection failures so callers distinguish missing salons (404) from database outages (503 DatabaseUnavailableError).
Fail-closed customer experience & identity check (server/conciergeEngine.ts, server/app.ts): Added DatabaseUnavailableError (503, code DB_UNAVAILABLE). getCustomerExperienceConfigAsync() throws DatabaseUnavailableError when fetchPublicSalonConfigSnapshotFromPostgres() fails or returns null, verifies that pgSnapshot.salonId and pgSnapshot.publicCode match the requested salon, and sets base.barbers / store.barbersBySalon and base.services / settings.enabledServices directly from PostgreSQL's active stylists and services (keeping empty lists empty). Public routes in server/app.ts now return 503 for typed database-unavailable errors instead of 500.
Fail-closed availability calculation (server/conciergeEngine.ts): getAvailableSlotsAndBarbers() throws DatabaseUnavailableError (503) if fetchAvailabilitySnapshotFromPostgres() fails or returns null when PostgreSQL is configured, and evaluateAvailabilityFromSnapshot() uses the PostgreSQL snapshot's stylists and services arrays verbatim (including empty arrays) without falling back to local memory.
Durable client registration (server/conciergeEngine.ts): saveFirstTimeClientProfileAsync() requires upsertPublicClientProfileInPostgres() to succeed when PostgreSQL is configured, returning 503 without writing an in-memory profile, issuing a recognition token, or returning a personal share URL on failure.
Safe database-target diagnostics (server/postgresRepo.ts): Added parseSafePgTargetDiagnostics() and a one-time WORKCRAFT_DB_TARGET log on pool creation reporting only parsed host, db, vercel_env, and node_env (never credentials, connection strings, or query parameters).
3. Tests Executed & Actual Results
Targeted suite (npx tsx --test tests/phase0c-customer-flow-repairs.test.ts): 7 passed, 0 failed, 0 skipped (verifies local seeded salon rejection when missing from PG, 503 fail-closed snapshots and DB outages, snapshot publicCode mismatch rejection, empty PG stylists/services non-fallback, failed PG profile upsert 503 with no token/link issued, successful PG registration, safe URL target parsing, and offline non-PG mode preservation).
Regression suites (npx tsx --test tests/phase0b2a-rls-context.test.ts tests/phase0c-booking-lifecycle.test.ts tests/phase0c-locale-handling.test.ts tests/phase0c-quota-trigger-integration.test.ts tests/phase0c-voice-security.test.ts): 26 passed, 0 failed, 3 skipped (the 3 skipped tests require live TEST_POSTGRES_URL / STAGING_DATABASE_URL).
4. Build & Lint Results
TypeScript / Lint (npx tsc -p tsconfig.server.json --noEmit, npm run lint / tsc --noEmit, lint_applet): Passed with exit code 0 (0 errors).
Production Build (npm run build / vite build && node scripts/build-api.mjs, compile_applet): Passed (1913 modules transformed into dist/, api/index.mjs built at 549.0kb).
5. Database Migrations & Production Confirmation
No database migrations (db/migrations/*), staging seeder executions, Vercel environment variables, or main/production configurations were modified.
6. Safeguards & Remaining Live Verification
Parameterized PostgreSQL queries, tenant-scoped PUBLIC_FLOW context checks, credential-free target diagnostics, and fail-closed 503 handling prevent stale local data or unpersisted customer tokens from leaking when PostgreSQL is configured.
Remaining unverified: Live end-to-end verification against the deployed Vercel preview and Neon staging-phase0b database could not be executed from this offline workspace and must be verified after pushing these four updated files to staging-phase0b.
