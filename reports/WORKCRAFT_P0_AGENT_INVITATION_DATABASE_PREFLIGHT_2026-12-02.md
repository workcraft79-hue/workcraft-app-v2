# WORKCRAFT P0-1 Agent Invitation Database and Security Preflight

**Date:** 2026-12-02  
**Mode:** Read-only source/configuration review; no database connection, SQL execution, migration, source edit, or deployment  
**Repository/worktree:** `/workspaces/workcraft-staging-implementation`  
**Source revision:** `27df6bbb672963f3b8a62c37e980fa58d42915bf`, with existing uncommitted changes preserved  
**Overall status:** **BLOCKED** for authoritative Neon project/branch, live catalog, migration history, grants, RLS, and runtime-role verification. The local migration definitions and current source do expose material policy and schema conflicts that must be resolved before implementing P0-1.

## Summary

No Neon project or branch could be identified from available local metadata or authorized provider configuration. No database URL/role environment variable is present in the current process environment; only `.env.example` exists, containing variable names and no live values. `.neon`/`.vercel` project metadata is absent, `psql` and `neonctl` are unavailable, and GitHub Actions variable access returned HTTP 403. No connection string or credential was read or printed.

Accordingly, actual database objects cannot be compared to the repository migrations, the applied migration history is unknown, and the application runtime role is unknown. The migration files are evidence of **intended/source schema only**, not evidence of deployed state.

The source definitions have two independent blockers for the intended enrollment:

1. Invite redemption would operate as a public-flow actor, but `agent_invite_tokens` is Founder-only under the checked-in RLS policy, and there is no public insert policy for `app_users` or `agent_profiles`.
2. `agent_profiles.status` excludes a pending-approval status. The current uncommitted repository attempt inserts `ACTIVE`, creates `app_users.is_active = TRUE`, and the route signs a session immediately. The Founder status update currently changes the profile status only; `requireAuth` validates the signed token but does not re-check persisted approval state.

The migration files also contain incompatible `salons`/`salon_memberships` definitions across migrations 001, 002 and 003. Until the live schema and applied history are known, do not implement a migration against assumed table types or membership relationships.

## VERIFIED — local source and configuration facts

### Configuration and access discovery

- The application source selects database configuration as follows (`server/postgresRepo.ts:95-140`):
  - Vercel Preview requires `STAGING_DATABASE_URL` and `EXPECTED_STAGING_DB_HOST`, and checks the parsed host against the expected host.
  - Production uses `DATABASE_URL` or `POSTGRES_URL`.
  - Non-production may fall back to `STAGING_DATABASE_URL`.
- The current process environment contains none of the relevant `DATABASE_URL`, `STAGING_DATABASE_URL`, `POSTGRES_URL`, `NEON_*`, or PostgreSQL variables. Only key names in `.env.example` were inspected; its placeholder entries are not active configuration.
- No local `.neon`, `.vercel`, `neon.json`, `neonctl` configuration or equivalent tracked project metadata was found. `vercel.json` contains routing/function configuration, not a Neon project or branch identity.
- `psql` and `neonctl` are not installed. GitHub repository Actions-variable listing was denied with HTTP 403 (`Resource not accessible by integration`); no variable values were obtained. The `gh` credential was not used to retrieve or print secrets.
- No database connection was attempted: there was no configured URL, provider project/branch identity, or local PostgreSQL client with which to make a safely attributable read-only connection.

### Migration files declare the following objects and policies

This is the checked-in migration expectation only:

| Object | Source-defined shape and policy evidence |
|---|---|
| `agent_invite_tokens` | `001_production_rls.sql:173-184` defines UUID ID, unique `token_hash`, Agent details, `expires_at`, nullable `used_at` and timestamps. `003_reconcile_authoritative_schema.sql:254-258` adds `permissions_json`, `revoked_at` and `created_by`. Migration 001 enables and forces RLS (`:262-272`) and defines only `agent_invite_tokens_founder_all` (`:488-492`), conditioned on `current_workcraft_role() = 'FOUNDER'`. No PUBLIC_FLOW redemption policy is defined. |
| `app_users` | Migration 001 defines UUID identity, unique `email` and unique `phone`, `user_role`, nullable salon/Agent bindings and `is_active` defaulting true (`:58-75`). RLS is enabled and forced (`:254-272`); policies are Founder-all and self-SELECT (`:279-288`). No public insert policy or pending-approval field is declared. Migration 003 adds auth/session/MFA columns (`:214-225`), not an enrollment insert policy. |
| `agent_profiles` | Migration 003 defines a primary-key `agent_id`, unique `user_id`, profile/contact fields and `status` constrained to `ACTIVE`, `SUSPENDED`, or `DEACTIVATED` (`:371-385`). RLS is enabled and forced; policies are Founder-all and Agent-self-SELECT (`:1909-1922`). No public insert policy or pending state is defined. |
| `salons` | Migration 001 declares a `TEXT` primary key and `assigned_agent_id` (`001_production_rls.sql:28-56`). It allows Agent SELECT for the assigned Agent and Agent INSERT with matching assignment (`:309-324`). Migration 003 adds web-first fields and constraints but no `id` type conversion was found. |
| `salon_memberships` | Migration 002 declares `user_id UUID REFERENCES users(id)` and `salon_id UUID REFERENCES salons(id)` (`002_web_first_production.sql:67-73`). Migration 003 separately declares `CREATE TABLE IF NOT EXISTS salon_memberships` with `user_id REFERENCES app_users(id)` and `salon_id TEXT REFERENCES salons(id)` (`003_reconcile_authoritative_schema.sql:341-348`). Its generic RLS setup includes Founder-all and Owner-isolated policies for this table (`:1453-1473`); no Agent enrollment policy is defined. |

### Source migration and grant/RLS conflicts

- **Potentially incompatible migration chain:** Migration 001 declares `salons.id TEXT`; migration 002 declares `salons.id UUID` and creates `salon_memberships` against a separate `users` table. Migration 003 uses `CREATE TABLE IF NOT EXISTS` for a different `salon_memberships` definition against `app_users` and `TEXT` salon IDs. It does not reconcile the earlier primary-key/FK types or switch an existing membership table from `users` to `app_users`. If migrations were applied sequentially to a database starting with migration 001, migration 002's UUID FK to the existing text `salons.id` is a direct incompatibility unless an unreviewed intervening schema change exists. If migration 002 created the membership table first, migration 003's `IF NOT EXISTS` does not transform it. The actual applied path is unknown.
- **RLS does not imply SQL privileges:** The reviewed migration files explicitly grant selected function EXECUTE privileges in migration 003 (`:1279-1326`) and INSERT on `counter_notifications` to `staging_app_role` in migration 004. No direct table grants for `agent_invite_tokens`, `app_users`, or `agent_profiles` were found in the checked-in SQL. External/default grants may exist, but cannot be inferred here.
- Migration 003's function-grant logic references `staging_app_role` and also examines login roles with INSERT on `public.bookings` (`:1308-1326`). This does **not** establish that the deployed runtime connects as `staging_app_role`.
- No migration ledger/table reference (for example `schema_migrations`) was found in the scanned repository sources. This says nothing about a live provider-side migration table.
- Later checked-in migrations include `004_counter_notifications_runtime_grant.sql` and `20261128_public_qr_registration.sql`; neither declares Agent invite redemption or pending Agent approval. `003_rollback.sql` is rollback logic, not evidence that forward migration 003 was applied.

### Current source behavior relevant to P0-1

The following describes the **current uncommitted staging worktree**, not commit `27df6bb` and not proven deployed behavior:

- `server/postgresRepo.ts:975-1030` inspects invite hashes under a public-flow lookup actor. `consumeAgentInviteInPostgres()` begins at `:1039`; it calls the separate inspection function before starting another transaction, then selects the invite `FOR UPDATE`. That leaves a check-then-lock split; the authoritative check must happen again atomically in the consuming transaction.
- The consume transaction inserts into `app_users` with role `AGENT` and `is_active = TRUE`, inserts an `agent_profiles` row with status `ACTIVE`, then sets `used_at` (`server/postgresRepo.ts:1070-1117`). Database uniqueness on `app_users.phone` can help reject exact duplicates, but canonical phone normalization and successful all-or-nothing rollback must be enforced.
- `server/app.ts:890-901` calls the consume helper and signs/sets an Agent session immediately after success. This conflicts with a pending-approval workflow.
- `reviewAgentStatusInPostgres()` (`server/postgresRepo.ts:1144-1176`) updates `agent_profiles.status` and writes an audit row, but does not update `app_users.is_active` or invalidate existing sessions. The Founder route is protected by `requireAuth` and `requireRole('FOUNDER')` (`server/app.ts:736-763`).
- `requireAuth` verifies the JWT/cookie and attaches its claims (`server/security.ts:1422-1443`); it does not query the persisted Agent profile/account status. A signed operational Agent token could therefore remain valid if the database profile is later suspended unless another revocation/version check covers it. No such persisted approval check was established by this inspection.

## NOT VERIFIED — facts requiring authoritative database/provider evidence

- Neon project ID/name, branch ID/name, database name, compute/endpoint identity and whether that target is the intended staging database.
- Which migrations actually ran, their checksums/order, whether a rollback or manual DDL occurred, and the current schema/table/column types.
- Live definitions and ownership of `agent_invite_tokens`, `app_users`, `agent_profiles`, `salons`, and `salon_memberships`; their actual RLS enabled/forced flags and policies.
- Live grants, default privileges, role memberships, function ownership/security mode, and whether the app role has `BYPASSRLS`.
- Database username/role used by the deployed application runtime. The URL-selection code is known; its environment values and resulting database principal are not.
- Whether live Agent status, `app_users.is_active`, session version, or login flows differ from checked-in definitions.
- Which membership model is authoritative (`app_users.salon_id`, `salon_memberships`, or another deployed relation).

## BLOCKED — why no authoritative catalog comparison was possible

There is no local database URL or Neon project/branch metadata, and the configured repository-variable API is inaccessible to this integration. No database client/provider CLI is installed. No query was issued and no live database data was changed. Do not treat source migrations, existing reports, `staging_app_role` references, or the branch name `staging-phase0b` as proof of the connected Neon project, branch, migration state, or runtime principal.

## Safest atomic invitation redemption and approval design

This is a source-level design recommendation, not an executed query or migration:

1. Receive the raw invite token only over the enrollment endpoint; hash it server-side and never persist/log/return the raw token after issuance. Normalize the submitted phone to the canonical format before uniqueness checks.
2. In **one database transaction**, find the invitation by its unique hash, require `expires_at > now()`, `used_at IS NULL`, and `revoked_at IS NULL`, then lock that exact row (`FOR UPDATE`). Recheck these predicates after lock acquisition. Do not rely on a preceding GET/inspection transaction for redemption eligibility.
3. Use a narrowly authorized transaction/RPC/RLS policy tied to that exact token hash and invite record. Derive `agent_id`, invited identity and territory from the locked database row, never from browser input. Avoid broad PUBLIC table privileges, general public INSERT/UPDATE policies, and a BYPASSRLS runtime role.
4. Insert the Agent's `app_users` row as inactive and the linked `agent_profiles` row in an explicit pending state. Rely on a database unique constraint for canonical phone/identity races; on duplicate phone or any user/profile/audit failure, abort the entire transaction so the invite remains unused.
5. Mark `used_at` only after all required inserts succeed, with a guarded update for the same hash and `used_at IS NULL`; require exactly one affected row. Commit all writes together. Concurrent redemption of one token serializes on the invite row; the second request sees consumed/revoked/expired state and fails without partial records.
6. Do not issue an operational Agent JWT/cookie on pending enrollment. Return an explicit pending result without Agent API access. Founder approval must be a Founder-authorized transaction that locks the pending profile, updates its status and matching `app_users.is_active`/session version together, records an audit event, and commits atomically. Reject duplicate/replayed approval transitions as appropriate.
7. Agent login and every operational authorization path must check the persisted active profile/account (or a revocable session version), not merely trust an old JWT role claim. Founder suspension/deactivation must invalidate existing sessions or be enforced by an equivalent DB-backed check.

The existing `agent_profiles.status` CHECK must be reconciled to represent pending approval, and narrow permissions/RLS (or a tightly scoped, audited database routine with a fixed safe `search_path` and exact runtime EXECUTE grant) must authorize the transaction. Choose between an invoker/RLS design and a restricted definer routine only after confirming the deployed role, ownership, FORCE-RLS behavior and grants.

## Additive migration recommendation

**Source expectation: an additive migration is required.** The checked-in schema has no pending profile status and no non-Founder enrollment policy or table privileges for the needed writes. A narrowly scoped migration would likely need to:

- Add a pending status to the Agent profile status constraint and define inactive-account semantics.
- Add the minimum RLS policy/privilege or dedicated routine permissions necessary for one-token-scoped enrollment; keep Founder approval exclusive.
- Ensure approval can atomically activate only the linked account/profile and record an audit row.
- Avoid broadening existing Founder-only invitation/profile policies to all PUBLIC_FLOW requests.

**Deployment recommendation: BLOCKED until catalog preflight.** Do not name, author, or apply the migration yet. First establish exact Neon project/branch/database identity, inspect live migration history and table types, verify the runtime role's memberships/`BYPASSRLS`/grants and function ownership, and reconcile the `users` versus `app_users` and UUID versus TEXT membership/salon divergence. The live catalog may already contain an approved equivalent migration or may differ materially from these files.

## Recommended next step

Obtain authorized read-only access to the **explicitly named staging Neon project and branch**. Run a catalog-only preflight that returns safe identifiers (project/branch/database, `current_user`, `session_user`, `current_database()`), role flags/memberships, table/column/FK definitions, RLS flags/policies, table/function grants and migration ledger rows. Keep connection credentials out of command arguments, logs and report output. Compare that evidence against migrations 001, 002, 003 and later migrations before designing the additive Agent enrollment migration. Until that is available, P0-1 database implementation remains **BLOCKED**.
