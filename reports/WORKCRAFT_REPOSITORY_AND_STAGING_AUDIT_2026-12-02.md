# WorkCraft Repository and Staging Audit

**Audit date:** 2026-12-02 UTC
**Mode:** Read-only repository/workspace audit
**Verdict:** BLOCKED for staging acceptance and integration until live database, Preview, and test evidence are reconciled

## 1. Workspace and Git evidence

### VERIFIED

- Current shell workspace: `/workspaces/workcraft-app-v2`.
- Original application worktree: `/workspaces/workcraft-app-v2`.
- Original worktree Git root: `/workspaces/workcraft-app-v2`.
- Original worktree branch: `staging-phase0b`.
- Original worktree HEAD: `c366a2bb9bb9bf26ee17225818f02bedc0ee2811`.
- Staging implementation worktree: `/workspaces/workcraft-staging-implementation`.
- Staging implementation Git top-level: `/workspaces/workcraft-staging-implementation`.
- Staging implementation HEAD: `27df6bbb672963f3b8a62c37e980fa58d42915bf`.
- Detached HEAD: `HEAD (no branch)` in the staging implementation worktree.
- The staging implementation is not a separate repository. It is a worktree of the original repository, sharing the Git common directory `/workspaces/workcraft-app-v2/.git`.
- Remote: `origin https://github.com/workcraft79-hue/workcraft-app-v2`.
- `origin/staging-phase0b` also resolves to `27df6bbb672963f3b8a62c37e980fa58d42915bf`; the remote ref and detached staging implementation tip are identical.
- The staging implementation branch is an implementation lineage of the original repository. It is **106 commits ahead** of the original worktree's local `staging-phase0b` tip and is not an unrelated repository.
- Merge-base evidence:
  - Staging implementation and original worktree share merge base `c366a2bb9bb9bf26ee17225818f02bedc0ee2811`.
  - `git rev-list --left-right --count c366a2bb9bb9bf26ee17225818f02bedc0ee2811...27df6bbb672963f3b8a62c37e980fa58d42915bf` = `0 106`.
  - The staging implementation is one linear-descendant implementation line, not a divergent/unrelated commit.

### Existing worktrees

`git worktree list --porcelain` showed four worktrees:

| Worktree | HEAD | State |
|---|---|---|
| `/workspaces/workcraft-app-v2` | `c366a2bb9bb9bf26ee17225818f02bedc0ee2811` | `staging-phase0b`, dirty |
| `/workspaces/workcraft-public-customer` | `27df6bbb672963f3b8a62c37e980fa58d42915bf` | detached, untracked evidence only |
| `/workspaces/workcraft-staging-implementation` | `27df6bbb672963f3b8a62c37e980fa58d42915bf` | detached, dirty |
| `/workspaces/workcraft-staging-verification` | `27df6bbb672963f3b8a62c37e980fa58d42915bf` | detached, dirty evidence only |

No branch/worktree-switch or destructive Git operation was performed.

## 2. Original application versus legacy WhatsApp structure

### VERIFIED

- The original web-first application is the source tree in this repository, with React/TypeScript frontend routes and Express/PostgreSQL API code.
- Web-first customer surfaces are implemented in:
  - `src/App.tsx`
  - `src/components/CustomerBookingFlow.tsx`
  - `src/components/MyBookingPage.tsx`
  - `server/app.ts`
  - `server/postgresRepo.ts`
  - `server/conciergeEngine.ts`
- The implementation explicitly contains PostgreSQL-backed public customer profile, availability, booking, reschedule, cancellation and owner synchronization paths.
- Legacy WhatsApp-dependent structures remain present and must not be mistaken for the implementation target:
  - `server/app.ts` references WhatsApp webhook processing, WhatsApp billing activation and WhatsApp actions.
  - `src/App.tsx` retains WhatsApp status, pairing and invite UI.
  - `src/components/FieldAgentHub.tsx` and salon components retain WhatsApp invitation/manual-handoff copy.
- The audit target is the web-based portal architecture: public registration/link booking, Owner dashboard, Agent onboarding, and Founder approval over PostgreSQL. WhatsApp is optional/legacy where retained, not the authoritative target.

## 3. Staging implementation commit relationship

### VERIFIED

Latest staging implementation commit:

- SHA: `27df6bbb672963f3b8a62c37e980fa58d42915bf`
- Subject: `Record final Public Customer acceptance blockers`
- Parent: `6bf7f779ffadc019ffdea4c04299a6ce2aa3704d`

Recent staging commits:

1. `27df6bb` — Record final Public Customer acceptance blockers
2. `6bf7f77` — Honor persisted customer identity in returning links
3. `c58daf9` — Reconcile staging acceptance evidence
4. `88eec32` — Document Public Customer live acceptance status
5. `1dac565` — Complete Public Customer staging repairs

The implementation is based on the original repository and includes web customer, database, security and test changes, not a replacement application. It is currently committed in the remote/staging tip but not checked out on a branch in the implementation worktree.

## 4. Existing reports and latest report

### VERIFIED

Most relevant reports in `/workspaces/workcraft-staging-implementation/reports`:

- `public-customer-live-acceptance-report.md`
- `WORKCRAFT_COMPLETE_PORTAL_LAUNCH_READINESS.md`
- `WEB_PORTAL_REMAINING_WORK_AND_BLOCKERS.md`
- `FOUR-ROLE-END-TO-END-ACCEPTANCE.md`
- `MASTER-REPAIR-IMPLEMENTATION-LOG.md`
- `P0_IMPLEMENTATION_PLAN.md`
- `PUBLIC_CUSTOMER_IMPLEMENTATION_PROGRESS_20261130.md`

The latest implementation/evidence report is `public-customer-live-acceptance-report.md`. It states a final attempt on 2026-12-01 and supersedes earlier snapshot totals in that report.

The latest portal-wide report is `WORKCRAFT_COMPLETE_PORTAL_LAUNCH_READINESS.md`, prepared 2026-12-02T03:46:31Z. It records:

- Complete Portal launch verdict: `FAIL / BLOCKED`.
- Public Customer: source pass/live blocked.
- Owner, Agent, Founder and four-role E2E: live acceptance blocked.
- Build: local pass.
- Deployment: not verified or not deployed in that report snapshot.

`P0_IMPLEMENTATION_PLAN.md` is a planning-only report for the three P0 blockers. It changes no code and has no implementation status.

An empty/unusable `PUBLIC_CUSTOMER_IMPLEMENTATION_PROGRESS_20261130.md` was observed in the staging implementation worktree. It must not be cited as evidence of a passed repair.

## 5. Latest actual test evidence

### VERIFIED: executed unit and build evidence

The latest live-acceptance report records these executed commands:

| Command | Actual result |
|---|---|
| `npx tsx --test tests/phase0b2a-rls-context.test.ts` | PASS 7/7 |
| `npx tsx --test tests/phase0c-customer-flow-repairs.test.ts tests/phone-e164.test.ts` | PASS 13/13 |
| `npx tsx --test tests/phase0c-booking-lifecycle.test.ts tests/phase0c-voice-security.test.ts` | PASS 16/16 |
| `npm run lint` | PASS; `tsc --noEmit` |
| `npx vite build --outDir /tmp/workcraft-customer-vite-build-final` | PASS; existing large-chunk warning |
| `npx esbuild server/vercelIndex.ts --bundle --format=esm --platform=node --target=node20 --packages=external --outfile=/tmp/workcraft-customer-api-final.mjs` | PASS |

These are unit, source, mock, lint or build evidence. They are not live PostgreSQL or complete browser acceptance evidence.

### VERIFIED: live PostgreSQL attempt

The latest live-acceptance report records:

```text
npx tsx --test tests/phase0c-quota-trigger-integration.test.ts
```

with exact-host staging variables and `CONFIRM_STAGING_PG_TESTS=1`.

Actual result:

- 0/3 PASS
- Test 1 failed: missing `get_public_stylist_busy_blocks(...)`
- Test 2 failed: missing `bookings.usage_counted`
- Test 3 failed: missing `upsert_public_booking_client(...)`
- No live test passed
- Test cleanup ran and report evidence says no test rows remained

This run is an actual live database failure, not a skipped run.

### VERIFIED: browser evidence

The latest live-acceptance report records:

```text
npx playwright test tests/browser/public-customer.spec.ts
```

against the existing staging Preview.

Actual result:

- BLOCKED
- 2 browser tests failed at page entry
- Both snapshots showed Vercel login/SSO rather than the application
- No customer registration, booking or cross-tenant journey reached the application

### NOT VERIFIED

- Live customer registration persistence
- Real availability
- Duplicate booking prevention under real concurrency
- Personal booking link resolution
- Salon Owner dashboard synchronization
- Owner status/reschedule/cancellation behavior
- Agent invitation redemption in live PostgreSQL
- Agent/Founder/Salon approval journeys
- Live RLS cross-salon writes and reads
- Real four-role browser E2E acceptance

## 6. 47-passed versus 48-passed discrepancy

### VERIFIED

- Repository reports contain an explicit 43-passed, 0-failed, 3-skipped offline run in:
  - `reports/MASTER-REPAIR-IMPLEMENTATION-LOG.md`
  - `reports/FOUR-ROLE-END-TO-END-ACCEPTANCE.md`
- `reports/WORKCRAFT_COMPLETE_PORTAL_LAUNCH_READINESS.md` explicitly records:
  - Complete local test suite: `48 PASS, 0 FAIL, 3 SKIPPED`
- The latest live-acceptance report records focused suites as:
  - RLS 7/7
  - Customer/phone 13/13
  - Booking/voice 16/16
- It does not report a 47-passed full-suite run.
- No report or output in the inspected repository evidence contains `47 passed` or `47 PASS`. A 47-passed claim is therefore unverified.

### NOT VERIFIED / conclusion

The 48-passed report is a historical summary, not an artifact that was independently rerun in this read-only audit. The 43-passed report reflects an earlier suite snapshot and is not evidence of the same test files. The exact suite composition likely changed between runs when tests and source files were added or repaired, but that increase is not proven without the missing original full-suite console output.

The only safe classification is:

- 48 historical passing tests / 0 failed / 3 skipped: **VERIFIED AS REPORTED**, but not re-executed and not live database acceptance.
- 47 historical passed / 3 skipped: **NOT VERIFIED / NO supporting repository evidence found**.
- 43 earlier passed / 3 skipped: **VERIFIED AS REPORTED**, historical only.
- 3 live PostgreSQL tests: **ACTUAL FAIL 0/3** in the latest executed staging attempt.

`npm test` also first executes `scripts/clean-test-state.mjs`. It was not rerun because the requested audit is read-only and the script can alter local test state.

## 7. Uncommitted changes requiring protection

### VERIFIED

Staging implementation worktree status:

- `HEAD (no branch)`
- Nine tracked modified files:
  - `api/index.mjs`
  - `server/app.ts`
  - `server/conciergeEngine.ts`
  - `server/postgresRepo.ts`
  - `src/components/CustomerBookingFlow.tsx`
  - `tests/browser/public-customer.spec.ts`
  - `tests/phase0c-booking-lifecycle.test.ts`
  - `tests/phase0c-customer-flow-repairs.test.ts`
  - `tests/phase0c-quota-trigger-integration.test.ts`
- Untracked or newly protected items include:
  - `.data/`
  - reports in `reports/`
  - `tests/phase0b2b-preview-database-selection.test.ts`
  - `tests/phase0c-booking-idempotency.test.ts`
  - `tests/phase4-agent-invite-persistence.test.ts`

The original worktree `/workspaces/workcraft-app-v2` is also dirty and has extensive unrelated pre-existing modifications and untracked reports. It must not be cleaned or overwritten. The staging implementation was also not checked out on a named branch and must not be switched or reset.

## 8. Outstanding verified risks

### BLOCKED

- Live migration 003 objects are absent from the confirmed staging database snapshot described in the live report.
- The connected role `workcraft_staging_verify` is described as non-owner and non-RLS-bypass, unable to apply migration DDL.
- Synthetic salon data described by browser tests was absent.
- Vercel Preview was protected by login/SSO.
- No live cross-role Owner/Customer/Agent/Founder journey was completed.
- The actual runtime role and live RLS behavior were not positively established for the deployed application.
- The Owner bookings GET route is absent from the inspected server route inventory.
- Agent enrollment is designed with public-flow actor writes that conflict with the checked-in Founder-only policies.
- Agent salon submission currently changes local state and is not a durable pending PostgreSQL submission.

### NOT VERIFIED

- Whether the migration 003 objects existed on an earlier user-reported database state.
- Whether the earlier customer/booking success run used a different endpoint, branch or database snapshot.
- Current Vercel environment variable values or Preview runtime database role.
- Final integrated branch state after the remote staging implementation changes.
- Whether 48 passing tests cover all current test files or the exact suite used.

## 9. Safest future integration sequence

Integration must happen without overwriting the original worktree or current implementation files.

1. Preserve the implementation worktree in its current detached, dirty state. Do not clean `.data/`, reports or untracked tests.
2. Keep `/workspaces/workcraft-app-v2` untouched. It is the original worktree and has its own dirty modifications.
3. Establish a controlled integration branch from the authoritative original application/base only after inventorying/deduplicating changes already in the original worktree.
4. Compare the implementation commit `27df6bbb672963f3b8a62c37e980fa58d42915bf` and its worktree diffs against `origin/staging-phase0b` and the original worktree.
5. Export only reviewed implementation patches and required reports, preferably through normal commits in a new controlled staging branch after approval. Do not merge or cherry-pick automatically.
6. Before database integration, obtain read-only evidence from the exact intended Neon branch, database and runtime role. Then obtain authorized owner/DDL review of migration 003. Do not apply migration 003 until the exact live delta and RLS policy impact are approved.
7. Reconcile the P0 blockers first:
   - Agent invite redemption and pending approval.
   - Durable Agent salon submission and Founder pending queue.
   - Authenticated Owner bookings GET route and dashboard error handling.
8. Only after P0 source changes and mock tests pass, run isolated staging database tests against an approved synthetic-data setup.
9. Rebuild and deploy only to an approved Preview, verify the exact commit and staging target, and execute browser/E2E acceptance.
10. Production deployment remains prohibited until the staging acceptance evidence is complete and explicitly authorized.

This sequence prevents the implementation commit from being applied over unrelated original-worktree edits and prevents a database migration or deployment from masking source defects.

## 10. Safest next action

Create a no-write integration review from:

- Original worktree: `/workspaces/workcraft-app-v2`
- Implementation worktree: `/workspaces/workcraft-staging-implementation`
- Implementation commit: `27df6bbb672963f3b8a62c37e980fa58d42915bf`
- Target branch: `origin/staging-phase0b`

The next authorized action should be a source-only diff review and approval of the P0 implementation plan, followed by a read-only exact-Neon catalog/migration identity check. Do not clean, switch, commit, merge, migrate, deploy or modify source in the current step.

**Final audit status: BLOCKED — staging implementation exists and is repository-consistent, but live database, browser and complete four-role acceptance remain unproven.**
