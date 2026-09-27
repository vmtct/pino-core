---
title: Pinoria Wish Management Runtime Handoff v4
document_type: IMPLEMENTATION_HANDOFF
feature_id: pinoria-wish-management
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Pinoria Wish Management spec
parent_spec: docs/features/approved/pinoria-wish-management.md
supersedes: docs/features/approved/pinoria-wish-management-runtime-handoff-v3.md
---

# Pinoria Wish Management Runtime Handoff v4

## Purpose

Close JCS-06 by giving Founder a bounded Product correction path for Energy Seeds created by canonical Attendance during a Production Golden Journey.

The correction preserves Attendance and the original immutable resource-ledger earn. It appends audited correction provenance and neutralizes only the exact earned delta.

## Scope

Core + Team BO only. Runtime handoff v3 remains the authority for Attendance → Energy Seed earning.

- discover learners that have canonical positive `ATTENDANCE / ATTENDANCE` Energy Seed earn rows;
- inspect the learner's Energy Seed ledger plus Founder correction history;
- correct one exact Attendance earn by its immutable resource-ledger ID;
- debit exactly the original earn delta when the current wallet can absorb it;
- append one immutable Founder audit event keyed to the original earn;
- expose the correction through the existing Founder-private Team BO proxy at `/bo/pinoria-wish`;
- preserve canonical Attendance, Participation, resource-ledger rows, Wish draws, and unrelated resources.

## Rationale

Production Golden Journeys must be cleanable through normal Product authority without falsifying Attendance history. A bounded correction event is safer than deleting an earn, rewriting Attendance, or exposing a generic wallet editor because it preserves both original business truth and cleanup provenance.

## Dependencies and prerequisites

- runtime handoff v3 / Wish #1170 provides canonical Attendance → Energy Seed earning and exact Attendance ledger provenance;
- JCS-01 learner cleanup owns learner/guardian/contact neutralization ordering for the Journey Closure Train;
- existing Founder-private Core transport and Team BO proxy remain the authorization path;
- existing immutable `audit_events`, Energy Seed wallet, resource ledger, and command receipts are reused.

No dependency may be replaced by a fixture, direct D1 mutation, or hidden test endpoint.

## Authority and invariants

- Founder is the only correction actor. Manager/staff authority is not introduced.
- The correction target is server-validated from an exact immutable Energy Seed ledger row with `reason='ATTENDANCE'`, `reference_type='ATTENDANCE'`, positive delta, and relational Attendance ownership.
- Browser/Team OS never chooses a debit amount. Core derives the debit from the original earn row.
- Attendance is business truth and is never rewritten by cleanup.
- The original `pinoria_resource_ledger` row remains immutable and is never deleted or updated.
- One original earn can have at most one successful Founder correction event.
- Replay of the same command or a fresh idempotency key for the already-corrected earn returns the same correction provenance without another debit.
- A changed correction reason for an already-corrected earn conflicts rather than rewriting history.
- The wallet may never become negative. If the exact earned amount is no longer available, correction fails closed instead of creating debt.

## Mutation safety

The correction is server-derived and single-source. Core validates the exact earn before constructing statements, updates the wallet only when sufficient balance remains and no prior correction audit exists, then conditionally appends the audit and command receipt through the same mutation marker. Concurrent or repeated commands converge on the existing correction; they never apply a second debit.

## Module and ownership boundary

Participation remains owner of Attendance and Participation history. Wish remains owner of Energy Seed wallet semantics and correction validation. Platform audit storage remains the append-only provenance substrate. Team OS owns presentation/proxy only and receives no currency-decision authority.

## Persistence and migration

No migration.

The existing `audit_events` table is the append-only correction-event store. Its immutable update/delete triggers remain the final history guard. A successful event uses:

- action `PINORIA_ENERGY_SEED_FOUNDER_CORRECTED`;
- subject type `pinoria_resource_ledger`;
- subject ID equal to the original Attendance earn ledger ID;
- payload containing learner, Attendance reference, exact negative delta, correction reason, and committed balance-after.

The Energy Seed wallet update, correction audit append, and command receipt commit in one D1 batch. The existing wallet `last_mutation_id` acts as the conditional mutation marker so no audit/receipt can claim a debit that did not commit.

## Lifecycle and time

The original Attendance earn retains its original timestamp and identity forever. A correction is a later immutable event with its own canonical occurrence time. History ordering is based on persisted event time and never changes Attendance state or retroactively changes when the earn occurred.

## Access and trust boundary

The transport stays under the existing Founder boundary:

- `GET pinoria/wish/resources/energy-seeds/learners`
- `GET pinoria/wish/resources/energy-seeds/learners/:studentProfileId`
- `POST pinoria/wish/resources/energy-seeds/learners/:studentProfileId/corrections`

The POST requires the existing Founder actor plus normal command replay evidence / `Idempotency-Key`.

Team BO adds one correction panel inside existing `/bo/pinoria-wish`. It discovers learners, shows current balance and the combined earn/correction timeline, asks for a correction reason and explicit confirmation, and submits only the exact earn ledger ID.

No hidden test route, direct D1 access, generic wallet editor, arbitrary debit amount, or new Access permission is introduced.

## Audit and provenance

Every successful correction appends `PINORIA_ENERGY_SEED_FOUNDER_CORRECTED` with Founder actor/request provenance and the exact original earn ledger as subject. The audit payload captures learner, Attendance reference, exact negative delta, reason, and committed balance-after. The original `PINORIA_ENERGY_SEEDS_GRANTED` / resource-ledger earn remains independently inspectable.

## Policy and configuration implications

This is a bounded cleanup invariant, not a configurable economy rule. Founder cannot configure rate, amount, eligible reason, target resource, or debt behavior. No Policy Center entry, secret, environment flag, or new permission is introduced.

## Errors and observability

Invalid/non-Attendance source, cross-learner source, prior correction with changed reason, insufficient balance, and replay conflicts fail closed through structured domain errors. Core request IDs plus the original earn ID and correction audit ID provide the operational trace. No stack trace, raw database payload, or unrelated learner data is returned to Team UI.

## Required tests

- JCS06-TC01: canonical first `PRESENT` Attendance earns exactly one Energy Seed and downstream balance is visible.
- JCS06-TC02: Founder-private Product transport/UI neutralizes the exact test-created Attendance earn.
- JCS06-TC03: history retains both original earn and correcting audit event while Attendance stays unchanged.
- JCS06-TC04: same-command replay and a fresh key for the same already-corrected earn do not double-debit or create inconsistent balance.
- non-Founder direct correction authority is rejected.
- insufficient current Seed balance fails closed with no debt.
- Team BO source contract proves discoverability, exact source targeting, Founder proxy use, and no client/database mutation path.

## Non-goals

- arbitrary Energy Seed grants, compensation, purchase, or general balance editing;
- correcting non-Attendance earn reasons or Wish-draw spending;
- rewriting Attendance to clean test data;
- deleting or mutating resource-ledger rows;
- retroactive debt semantics;
- Manager/staff delegation;
- a new migration, permission key, endpoint family, or Production mutation.

## Rollout and rollback safety

JCS-06 remains dependent on the v3 Attendance → Energy Seed bridge candidate and on the Journey Closure Train's learner-cleanup ordering. DEV does not bypass either dependency with fixtures or direct backend mutation.

This slice stops at machine-granted `DEV_HANDOFF_READY`. Main merge and Production deployment remain RC authority after the train is explicitly release-armed. Source rollback disables future correction authority but must never delete historical correction audits or rewrite wallet/Attendance history already committed.

## Validation commands

Core:
- `npm exec vitest run -- test/participation-attendance-settlement.test.ts`
- `npm run typecheck`
- `npm run verify`

Team:
- `node --import tsx --test lib/pinoria-wish-resource-correction-contract.test.ts`
- `npm run typecheck`
- `npm run pino:verify`

## Implementation stop conditions

Stop and return to governance rather than expanding JCS-06 if implementation requires a new migration, arbitrary client-selected amount/resource/reason authority, Attendance rewrite, resource-ledger mutation/deletion, negative balance/debt semantics, Manager/staff permission expansion, hidden test endpoint, Production mutation, or a second independent review round.

## Independent audit

Exactly one canonical Codex independent review using reviewer profile `vmtct97` on the pushed PR candidate composition. Remediate all findings and self-test the final head; do not launch a second independent review.

## Definition of Done

Founder can discover an Attendance-earned Energy Seed, neutralize that exact earn through the Product UI without rewriting Attendance or the original ledger, inspect both historical events afterwards, and replay safely. Core and Team exact heads are CI-green, one DEV self-audit and exactly one Codex independent review are complete, all findings are remediated, and the machine grants `DEV_HANDOFF_READY`.
