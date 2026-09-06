---
title: Pinoria Companion Readiness PRE_PROD Hardening Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: pinoria-companion-materialization-readiness
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PRE_PROD remediation subordinate to Pinoria Companion Materialization Readiness authority
parent_spec: docs/features/approved/pinoria-companion-materialization-readiness.md
---

# Pinoria Companion Readiness PRE_PROD Hardening Handoff v2

## Purpose
Close the residual Core #519 READY-snapshot database fail-open finding without reopening the reconstructed `PNR-COMP` umbrella or changing Companion progression rules.

## Scope
- Replace the `READY_FOR_RITUAL` snapshot guard with a fail-closed database invariant.
- Reject missing, malformed, structurally incomplete, empty-requirement, or rule-mismatched readiness snapshots whenever progression is READY.
- Validate existing READY rows during the forward migration before installing the replacement trigger.
- Preserve the already-integrated feed-5 ↔ Water Sigil convergence behavior and its concurrency test; do not duplicate that remediation.

## Non-goals
No new Companion levels, reward thresholds, Water Sigil semantics, Fruit economy, Ritual behavior, TOS UI, public/member API, reconstructed umbrella authority, production mutation, or rewrite of valid history.

## Dependencies and prerequisites
This hardening is stacked after PNR-WARD F0 migration `0079_pinoria_ward_f0_preprod_hardening.sql`. Current main already contains the canonical `PNR-COMP-READY` runtime, the feed/Sigil convergence implementation, and its executable concurrency test.

## Module and ownership boundary
`PNR-COMP-READY` remains the active owner of Fruit/feed/credential/readiness semantics. The historical `PNR-COMP` record remains reconstructed evidence only. This packet changes only the persistence invariant that protects READY state.

## Persistence and migration
Add forward migration `0080_pinoria_companion_readiness_preprod_hardening.sql`. Do not edit applied migration 0077 as the only remedy. The migration must abort if any existing READY row lacks a valid rule snapshot, then drop/recreate the READY snapshot trigger with explicit `IS NULL`, JSON shape/type, requirement cardinality, and exact rule checks so SQL three-valued logic cannot fail open.

## Concurrency and lifecycle
No new application concurrency mechanism is authorized. The current integrated feed/Sigil convergence behavior remains canonical and must continue to pass. READY can only persist when the snapshot proves the exact current materialization transition rule.


## Access and trust boundary
No new permission, route, caller authority, or surface is introduced. Existing TOS authorization and canonical Pinoria readiness commands remain unchanged; this packet is a DB invariant hardening only.

## Lifecycle and time
READY lifecycle semantics are unchanged. A row may enter or remain `READY_FOR_RITUAL` only when the persisted snapshot proves the exact transition rule for its current materialization level. Existing valid timestamps/history are not rewritten.

## Mutation safety and concurrency
The replacement trigger is the final persistence fence and must fail closed independently of application pre-checks. Existing feed/Sigil concurrency handling remains canonical and is revalidated rather than reimplemented.

## Policy and configuration implications
No Policy Center setting, runtime config, threshold, feature flag, secret, or environment binding is added or changed. Readiness rules remain invariant code/data semantics.

## Errors and operational failure
Invalid READY snapshots fail at D1 with a stable trigger invariant marker. Application error semantics are unchanged because normal canonical writes already produce valid snapshots; malformed direct persistence is rejected.

## Required tests
Prove a valid READY snapshot still succeeds and malformed JSON, empty object, missing fields, empty requirements, wrong from/to levels, wrong feed count, and wrong Water Sigil requirement all fail at the DB boundary. Re-run existing Companion readiness concurrency tests plus greenfield/upgrade migration verification.

## Validation commands
Run focused Companion readiness tests, migration portability, greenfield rebase through 0080, typecheck, lint, module boundaries, feature contracts, and `git diff --check`.

## Rollout and rollback safety
Engineering does not apply this migration to shared staging or production. Merge Tower owns migration ordering; Production Train owns environment mutation after merge.

## Implementation stop conditions
Stop if remediation requires changing Companion progression thresholds, reopening legacy `PNR-COMP` authority, editing applied migration 0077 as the sole fix, production/staging mutation, or a migration number that conflicts with the ordered WARD dependency.

## Definition of Done
Residual Core #519 DB-guard debt has executable fail-closed coverage, the already-remediated feed/Sigil race remains green, exact candidate is pushed, readiness returns to LOCAL_INTEGRATED, and Engineering stops at PRE-INDEPENDENT-AUDIT / DEV_HANDOFF_READY.

## Independent audit
A fresh reviewer must verify exact candidate/base, migration ordering after WARD 0079, fail-closed SQL semantics, existing race convergence, and no reconstructed-umbrella authority expansion. P0=0/P1=0 is required before merge.
