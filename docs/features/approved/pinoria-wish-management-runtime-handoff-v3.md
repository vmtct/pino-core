---
title: Pinoria Wish Management Runtime Handoff v3
document_type: IMPLEMENTATION_HANDOFF
feature_id: pinoria-wish-management
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Pinoria Wish Management spec
parent_spec: docs/features/approved/pinoria-wish-management.md
supersedes: docs/features/approved/pinoria-wish-management-runtime-handoff-v2.md
---

# Pinoria Wish Management Runtime Handoff v3

## Purpose

Close the earned-currency gap in the Wish E2E loop by granting one Energy Seed when a canonical Attendance record first becomes `PRESENT`.

## Scope

Core-only. Participation remains authority for Attendance. Wish remains authority for the Energy Seed wallet and immutable resource ledger.

- initial canonical `PRESENT` settlement grants exactly `1` Energy Seed;
- initial `ABSENT` settlement grants none;
- canonical `ABSENT -> PRESENT` outcome correction grants the same one-Seed entitlement if that Attendance has never earned it;
- the earning reference is the canonical Attendance ID with reason/reference `ATTENDANCE`;
- exact replay or later `PRESENT -> ABSENT -> PRESENT` restoration cannot grant a second Seed;
- later correction from `PRESENT` to `ABSENT` does not claw back an already-earned Seed;
- attendance settlement/diary/correction and first Seed grant commit in one D1 batch boundary;
- existing Wish draw spending, pity, banner, ownership, resonance and TV semantics are unchanged.

## Rationale

The Wish schema and application service already define `ATTENDANCE` as an earned Energy Seed reason, but no production runtime caller currently materializes that earning path. TOS therefore can project a zero Seed balance without a normal learner path to replenish it.

No claw-back is introduced because a previously earned Seed may already have been spent; retroactive negative balance/debt semantics are outside Wish v1.

## Authority and invariants

- Participation owns Attendance status and Attendance identity.
- Wish owns Energy Seed wallet/ledger mutation and audit.
- One Attendance ID can create at most one positive `ATTENDANCE` Energy Seed ledger row.
- The existing unique resource-ledger source constraint is the final replay guard.
- No browser or Team OS request can choose the award amount or source identity.
- No new permission, route, schema, migration, banner rule or client-side economy logic is introduced.

## Mutation safety

The Wish ledger service exposes a composable grant plan so the Attendance owner can include the wallet update, immutable ledger row and Wish audit event in the same atomic D1 batch as canonical Attendance materialization/correction.

A replayed source returns no additional statements. Concurrent command replay remains fenced by the existing Attendance command receipt/version guards and the Wish resource-ledger unique source constraint.

## Dependencies and prerequisites

- canonical Participation Attendance settlement/correction and Classroom Diary transaction path;
- existing Wish migration 0046 wallet/ledger uniqueness and earned-reason constraints;
- existing EnergySeedLedgerService audit and replay semantics;
- no Team OS or schema dependency.

## Module and ownership boundary

Participation remains authoritative for Attendance identity/status. Wish remains authoritative for Energy Seed wallet/ledger and audit. This slice composes the Wish grant plan inside Participation's existing atomic settlement transaction without moving persistence ownership or allowing Team/client currency decisions.

## Persistence and migration

No migration. Existing pinoria_resource_wallets and immutable pinoria_resource_ledger remain authoritative. The unique source key on student/resource/reason/reference type/reference id is the final one-Seed-per-Attendance fence.

## Lifecycle and time

Seed earning follows the canonical Attendance lifecycle. The first materialized PRESENT state earns once. Later ABSENT correction preserves the historical earning; a later PRESENT restoration reuses the same Attendance ID and cannot mint again.

## Access and trust boundary

No new route or permission. Existing authorized attendance commands supply learner/session identity server-side. Award amount, reason and Attendance reference are constructed by Core and are never accepted from the browser or Team OS.

## Audit and provenance

The existing PINORIA_ENERGY_SEEDS_GRANTED audit event records student, amount, ATTENDANCE reason and Attendance reference. Attendance audit/receipt and Seed ledger/audit commit in the same D1 batch boundary.

## Policy and configuration implications

One Seed per first PRESENT Attendance is approved Wish v1 product policy in the parent spec. No Founder-configurable rate is introduced in this slice. Other earning reasons remain unchanged and out of scope.

## Errors and observability

Existing Participation and Wish structured errors remain authoritative. Any D1 failure aborts the composed batch; no partial Attendance-without-Seed or Seed-without-Attendance success is accepted. Existing request/audit provenance remains the operational trace.

## Required tests

- first `PRESENT` settlement creates one Seed and one `ATTENDANCE` ledger row;
- exact settlement replay keeps balance and ledger count unchanged;
- `ABSENT` creates no Seed;
- first `ABSENT -> PRESENT` correction creates one Seed;
- `PRESENT -> ABSENT` preserves the already-earned Seed;
- restoring the same Attendance to `PRESENT` does not mint again;
- existing Wish persistence, Participation, typecheck, module-boundary and full verify suites remain green.

## Non-goals

No weekly mission, arc, discovery or event earning policy; no Seed purchase; no manual BO Seed control; no Seed revocation/debt; no Team UI change; no Production data/content activation; no deploy.

## Rollout and rollback safety

Source-only DEV slice. Production promotion remains RC authority after DEV handoff. Rollback is a normal source rollback before promotion; after promotion, disabling/reverting future earning must not delete historical wallet/ledger/audit rows or claw back Seeds already earned/spent.

## Validation commands

- npm exec vitest run -- test/participation-attendance-settlement.test.ts test/pinoria-wish-persistence.test.ts
- npm run typecheck
- npm run verify:module-boundaries
- npm run verify:feature-contracts
- npm run verify

## Implementation stop conditions

Stop and return to Founder/governance if implementation requires a new migration, client-supplied reward authority, negative Seed/debt semantics, Team-owned Wish persistence, another independent review round, Production mutation, or semantics outside this v3 handoff.

## Independent audit

Exactly one canonical independent Codex INDIE review on the pushed exact PR candidate. Remediate all findings, then self-test the final head without launching a second independent review.

## Definition of Done

Core exposes a tested atomic Attendance-to-Energy-Seed bridge, branch/PR CI is green, one DEV self-audit and exactly one canonical independent review are complete, all findings are remediated with final-head self-test evidence, and the machine grants `DEV_HANDOFF_READY`.
