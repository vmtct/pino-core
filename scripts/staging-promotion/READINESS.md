# PAP-3042 Production readiness checks

Use Node 24 from the Core root. No command here grants deployment authority.
Keep receipts, identities, archives and operational data outside the repository.

## Rehearsal

Run node scripts/staging-promotion/rehearse-0221.mjs with an LF checkout.
The source snapshot is fixed through 0248. First independently compare the
ordered applied names to the first 219 SQL files. Names alone do not prove
historical SQL bytes. The script builds the local baseline, uses only synthetic
markers, snapshots SQLite, applies 27 migrations, checks foreign keys and
integrity, compares trigger names, restores the snapshot and repeats the delta.
This is not a D1 production backup test or proof of business row preservation.
Review table rebuilds in 0223 and 0246 with domain fixtures. Do not relax the
existing additive-only planner. An incompatible schema blocks release.

## Frozen candidate

Run node scripts/staging-promotion/readiness.mjs INVENTORY INVENTORY_SHA256 REPORT REPORT_SHA256 CORE_DIR FOUNDER_DIR TEAM_DIR WEB_DIR
using original intake bytes and independently trusted SHA256 values. Each
directory is the corresponding downloaded artifact directory used by intake.
No source branch lookup, build or release operation occurs. Never execute code
from artifacts. Compare GitHub run, artifact and receipt provenance separately.

REPORT is a JSON summary of externally verified evidence. Missing fields block.
- artifacts keyed by core, founder, team and web. Each record supplies run,
  commit, digest, verified (true), expiresAt (UTC seconds ending in Z).
- qa keyed identically. Each record binds inventory (inventory SHA256),
  version, result (G4_PASS), authenticated and crossCenterDenied (both true),
  role (API, Founder HO, Manager BO + Staff TOS, Web respectively).
- migrationHistory, restore, rollback, targetIsolation, monitoring and
  recoveryObjectives each bind inventory, result (PASS) and receiptDigest.
  Require independently checked evidence for the exact release and rollback
  targets, tested data recovery, approved error and latency thresholds and a
  recovery window. A local caller can fabricate a report. This tool checks
  consistency, not trust or authorization.

Exit 2 means missing gates. Invalid input fails. Even a complete report yields
REVIEW_REQUIRED and releaseApproved false. Preserve protected release checks
and obtain separate Founder authorization for the exact manifest, change
window, data operations, rollback and traffic. Never infer approval from CI.
