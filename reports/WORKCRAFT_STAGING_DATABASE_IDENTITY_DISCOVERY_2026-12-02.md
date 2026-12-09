# WORKCRAFT Staging Database Identity Discovery

**Date:** 2026-12-02  
**Mode:** Read-only discovery; no SQL, database connection, environment changes, deployment, or source edits  
**Worktree:** `/workspaces/workcraft-staging-implementation`  
**Requested source revision:** `27df6bbb672963f3b8a62c37e980fa58d42915bf`  
**Result:** Existing repository documentation records a prior authorized read-only Neon identity check and is sufficient to identify a specific candidate staging target by immutable IDs. No current Neon or Vercel provider integration was available in this task, so the identity and Preview alignment were not freshly verified.

## VERIFIED — identity evidence documented from the prior read-only check

`reports/public-customer-live-acceptance-report.md` records that its **2026-12-01** read-only database check identified the following target:

| Safe identity field | Documented value | Evidence |
|---|---|---|
| Neon project name | Workcraft Portal | Report line 37 refers to the existing Workcraft Portal project. This is a report-stated name, not a fresh provider metadata lookup. |
| Neon project ID | `withered-resonance-47980505` | Report line 23. |
| Neon branch ID | `br-cold-hall-beahmb64` | Report lines 24, 33 and 122. The report describes this as the existing `staging-phase0` branch. |
| Neon branch name | `staging-phase0` | Report lines 24 and 37 associate this name with the branch ID. The immutable branch ID is the stronger identity evidence. |
| Database / schema | `neondb` / `public` | Report lines 26, 37, 69 and 122. |
| Compute/endpoint | ID `ep-red-bonus-be8ncre4`; host `ep-red-bonus-be8ncre4-pooler.c-9.us-east-2.aws.neon.tech` | Report lines 21, 37 and 130. The report also records timeline ID `a05be4e807f1731ee62e67e5183dbd3d` at line 25. |
| Role used by that check | `workcraft_staging_verify` | Report lines 27, 70 and 122. The report records `rolsuper=false` and `rolbypassrls=false`; it also says the role lacked DDL ownership/CREATE capability. |

The same report says a read-only catalog check was performed against that target, and that no migration or seed data was written. These are **verified as claims and evidence recorded in the existing report**; this task did not repeat the provider lookup or catalog inspection.

The report separately records a Vercel deployment associated with Git branch `staging-phase0b`: Preview URL `https://workcraft-app-git-staging-phase0b-workcraft79-8944.vercel.app`, deployment ID `7CefRSUi7Tp5hTqbFgZRqzuM8oiw`, and deployed application commit `1dac5651b58e65986cdbfff7ed911ce009d10837` (lines 11-14). This is historical deployment metadata only; it is not evidence that the current requested source revision `27df6bbb...` is deployed.

## VERIFIED — local deployment/configuration inspection

- The requested report path did not exist before this report was created.
- The tracked repository contains `vercel.json` and `server/vercelIndex.ts`, but no tracked `.vercel/project.json`, `.neon` metadata, Neon project configuration, or `.github/workflows` files.
- The committed `vercel.json` has routing/function/crons configuration and no environment-variable or project-linkage entries.
- No local `.vercel/project.json` was present in the worktree, parent workspace, `/workspaces`, or `/home/codespace`.
- `vercel`, `neonctl`, and `psql` CLIs are unavailable in this environment.
- A read-only GitHub deployments query returned zero records. GitHub Actions variable listing had previously returned HTTP 403 (`Resource not accessible by integration`); no variable values were retrieved.
- The source code's Preview selection (`server/postgresRepo.ts:getDatabaseUrl()`) requires `STAGING_DATABASE_URL` plus `EXPECTED_STAGING_DB_HOST` and checks host equality. That check does not attest the Neon branch ID, database name, or runtime role.

## NOT VERIFIED — unresolved identity and Preview questions

- The prior report's branch ID `br-cold-hall-beahmb64` is associated with `staging-phase0`. Another repository report, `reports/WEB_PORTAL_REMAINING_WORK_AND_BLOCKERS.md:7,144`, calls the intended branch `staging-phase-zero` and explicitly says that name was not live-verified. The P0 plan also records the `staging-phase0` versus `staging-phase-zero` naming discrepancy. These labels conflict; this review does not treat either name as authoritative beyond the prior report's association. Use the branch ID for any approved follow-up.
- The Git branch `staging-phase0b` is a source/deployment branch name and is **not** evidence of a Neon branch name.
- Current Vercel project linkage, current Preview deployment SHA/URL, current Preview environment-variable presence/values, and the actual database selected by the current Preview are not verified.
- Whether the current Preview is configured to use project `withered-resonance-47980505`, branch `br-cold-hall-beahmb64`, database `neondb` is **NOT VERIFIED**. The prior acceptance report says Preview SSO blocked application access and that Vercel environment values could not be inspected because Vercel CLI authentication was unavailable.
- No current provider metadata API was queried. The values above are extracted from a prior repository report, not freshly returned by a Neon integration in this session.

## BLOCKED — current provider access

No authorized Neon or Vercel provider integration is exposed in the available tools for this task, and the worktree has no Vercel linkage metadata or provider CLI. GitHub's available Actions-variable endpoint denied access. No attempt was made to bypass these restrictions, retrieve secrets, inspect environment-variable values, or connect to a database.

To establish **current** status, an authorized project owner should either:

1. Provide/enable read-only Neon project metadata access for the project ID above, including the branch ID/name and endpoint/database identity; or
2. Provide an approved read-only Neon inspection session explicitly pinned to project `withered-resonance-47980505` and branch ID `br-cold-hall-beahmb64`.

To determine Preview alignment, a Vercel-authorized project identity is also required to inspect the current deployment and Preview environment safely. The operator should expose only the parsed non-secret target identifiers (project/branch/database/endpoint and deployment SHA), never `STAGING_DATABASE_URL` or any credential value.

## Enough evidence to proceed?

**Target selection: YES, with a historical-evidence caveat.** The 2026-12-01 report provides a specific project ID, branch ID, database, endpoint ID and prior read-only role, sufficient to select the candidate branch for a later read-only catalog inspection without guessing from Git branch names. The branch-name alias conflict should be resolved in favor of the immutable branch ID.

**Execution from this environment now: NO — BLOCKED.** There is no current authorized Neon connection/integration available here, and current Vercel-to-Neon alignment is unverified. This task did not perform or initiate the live catalog inspection. The next task may proceed only after an authorized read-only Neon session is made available and the operator confirms the branch ID before querying.
