# Workcraft P0-1 Agent Invitation and Founder Approval

Date: 2026-12-02

## Worktree Status

### Starting status

The worktree was not on a named branch and had the following pre-existing dirty/untracked state:

- Modified: `api/index.mjs`
- Modified: `server/app.ts`
- Modified: `server/conciergeEngine.ts`
- Modified: `server/postgresRepo.ts`
- Modified: `src/components/CustomerBookingFlow.tsx`
- Modified: `tests/browser/public-customer.spec.ts`
- Modified: `tests/phase0c-booking-lifecycle.test.ts`
- Modified: `tests/phase0c-customer-flow-repairs.test.ts`
- Modified: `tests/phase0c-quota-trigger-integration.test.ts`
- Untracked: `.data/`
- Untracked: several existing reports and `tests/phase0b2b-preview-database-selection.test.ts`
- Untracked: `tests/phase0c-booking-idempotency.test.ts`

No existing P0-1 files were reset or replaced. Pre-existing edits in `server/app.ts`, `server/postgresRepo.ts`, and related files were preserved.

### Ending status

P0-1 additionally changed:

- `server/postgresRepo.ts`
- `server/app.ts`
- `server/security.ts`
- `src/App.tsx`
- `tests/phase4-agent-invite-persistence.test.ts`
- `db/migrations/005_p0_1_agent_invitation_pending_approval.sql`

Other pre-existing dirty and untracked files remain present and unchanged from this task.

## Files Changed and Why

- `server/postgresRepo.ts`: normalized redemption phone numbers, made invitation consumption validate expiry, revocation, prior use, and row lock in the redemption transaction, created inactive pending accounts and profiles, and added atomic Founder status review plus persisted Agent operational-state lookup.
- `server/app.ts`: stopped enrollment from issuing sessions, returned explicit pending-approval responses, added persisted Agent checks to API authorization and session lookup, and mapped approval/status transition failures.
- `server/security.ts`: updated local fallback redemption to remain pending and avoid issuance of an Agent operational JWT; adjusted session signing for persisted Agent session versions.
- `src/App.tsx`: shows an explicit pending-approval enrollment result and does not activate an Agent session.
- `tests/phase4-agent-invite-persistence.test.ts`: added focused P0-1 enrollment, approval, revocation, concurrency, rollback, session, and existing-role tests.
- `db/migrations/005_p0_1_agent_invitation_pending_approval.sql`: additive reviewed migration draft for pending status, revocation, session version, and a restricted redemption function.

## Already Present Versus Newly Implemented

Already present:

- Raw invitation tokens were generated, hashed with SHA-256, and stored as token hashes.
- `FOR UPDATE` invitation locking was used by a PostgreSQL redemption transaction.
- Founder-only invitation creation and status routes existed.
- JWT/cookie session infrastructure and Founder/Salon Owner role middleware existed.

Newly implemented or corrected:

- Redemption now creates `app_users.is_active = FALSE` and `agent_profiles.status = 'PENDING_APPROVAL'`.
- Phone numbers are normalized with the existing E.164 normalizer before uniqueness insertion.
- Revoked invitations are rejected.
- Enrollment no longer signs or sets an Agent cookie.
- The UI receives an explicit `pendingApproval` result.
- Founder approval transitions profile and account together and records audit.
- Approval/suspension/deactivation increment `app_users.session_version`.
- Agent API authorization and `/api/auth/session` verify persisted account/profile/session state.
- Duplicate approval and self-approval are rejected.

## Migration Draft

Draft path:

- `db/migrations/005_p0_1_agent_invitation_pending_approval.sql`

The draft is additive and reviewable only. It does not execute. It does not alter salon or membership ID types and does not create broad public write policies.

**BLOCKED — runtime-role grant:** The actual Vercel Preview runtime role is not verified. The draft deliberately revokes public EXECUTE and assigns no runtime-role EXECUTE grant. This grant remains blocked until the deployed role is verified.

## Tests

Focused P0-1 test command:

- `node --import tsx --test tests/phase4-agent-invite-persistence.test.ts`
- 10 pass, 0 fail, 0 skipped

TypeScript:

- `npx tsc --noEmit`
- PASS

Coverage in the focused test file includes valid pending enrollment, expired/revoked/already-used invitations, concurrent redemption, duplicate normalized phone, profile insertion rollback, pending and suspended Agent operational state, Founder approval, non-Founder rejection, session suspension revocation, and existing Founder/Salon Owner JWT verification.

## Verification Status

### VERIFIED

- Source implementation for pending account/profile creation.
- Source implementation for atomic enrollment locking and rollback behavior.
- No enrollment JWT/cookie issuance in the application route.
- Pending-approval UI result.
- Atomic Founder profile/account update and audit write.
- Session-version increment on approval and suspension.
- Persisted Agent operational-state checks.
- Focused P0-1 tests and TypeScript compile.

### NOT VERIFIED

- Live Neon execution, RLS behavior, grants, and function ownership.
- Real concurrent PostgreSQL behavior under the deployed database role.
- Whether the live `agent_profiles` constraint name or `revoked_at` column matches the draft assumptions exactly.
- Whether Vercel Preview uses `staging_app_role` or another role.
- End-to-end browser behavior against live staging.

### BLOCKED

- Migration application.
- Runtime-role EXECUTE grant for any SECURITY DEFINER enrollment operation.
- Live RLS policy verification for the runtime principal.
- Deployment and Vercel environment changes.

## Security Review

- Invitation raw tokens are never inserted; PostgreSQL stores SHA-256 token hashes.
- Redemption locks and revalidates the invitation in the same transaction that creates account/profile and consumes the invitation.
- Duplicate normalized phones use E.164 normalization and database uniqueness conflict handling.
- Transaction rollback prevents profile/user writes or invitation consumption when insertion fails.
- New profiles require `PENDING_APPROVAL`; new app users are inactive.
- Agent authorization rechecks persisted `is_active`, profile status, and session version before Agent API access.
- Approval and suspension/deactivation increment session version, preventing stale operational sessions.
- Founder status changes require Founder actor context and reject duplicate, invalid, and self-approval transitions.

## Remaining Blockers

- The migration is not applied and no live role grant is assigned.
- Live Neon catalog/RLS behavior remains runtime-dependent.
- Real Vercel role identity and end-to-end browser/deployment verification remain unavailable.

## Explicit Restriction Statement

No database migration was applied and no deployment occurred.
