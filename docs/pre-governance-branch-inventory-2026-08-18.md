---
title: Pre-Governance Branch Inventory — 2026-08-18
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: One-time governance reconciliation inventory; branch existence is not implementation authority
---

# Pre-Governance Branch Inventory — 2026-08-18

## Purpose

Inventory branches that existed before or across the rollout of Feature Governance v1 so old work cannot be mistaken for current implementation authority.

This is a snapshot, not a live branch-management database. Branches are not deleted by this inventory. Any material branch selected for reuse must still receive a focused intake using `docs/features/LEGACY_INTAKE_TEMPLATE.md`.

Snapshot canonical heads:

- `vmtct/pino-core main` = `4e998205799ad5f81fee955a6d5c181f515090b4`
- `vmtct/pino-team-os main` = `29dfc6757fa2166d5ae351964470740b5e47a656`
- `vmtct/pino-web main` = `f0c844357ab43831b0aef228aba293c692104511`

## Disposition meanings

- `MERGED_HISTORY` — useful branch changes are already in canonical main; never use the old branch as the base for new feature work.
- `SUPERSEDE` — newer canonical work or a successor branch replaces it.
- `KEEP_PROTOTYPE` — preserve as UX/product evidence only.
- `RECONCILE` — substantial potentially valuable work exists, but current governance/spec/F1-F7/handoff must be reconciled before reuse.
- `REIMPLEMENT` — behavior may remain desirable, but the old implementation conflicts with current doctrine or is too stale to promote.
- `TOOLING_ONLY` — non-business review/dev/diagnostic tooling; no feature authority.
- `REVIEW_MAINTENANCE` — old operational/maintenance change may be useful only if the problem still exists; reassess against current main rather than merging the old branch.

## Executive findings

### P0 reconciliation risk — Piner cluster

`pino-core:feat/piner-content-cms` is not a small prototype branch. Against current Core main it is diverged, **129 commits ahead / 1 behind**, and contains branch-local approved-looking Piner specifications, ADRs, D1 migration `0008_piner_content_registry.sql`, Core content domain/application/repository code, Founder transport/HTTP routes, and tests.

`pino-team-os:feat/piner-content-cms` is likewise diverged, **140 commits ahead / 1 behind**, and contains the large Piner prototype lineage plus a Founder content workspace. It is exactly 7 commits ahead of `feat/piner-member-space-prototype`, making that older Piner prototype branch a predecessor.

Disposition: **RECONCILE**. Nothing from this cluster should be merged/cherry-picked/deployed directly. Branch-local `APPROVED` documents predate the canonical governance main and do not become authority merely because they say approved. The Piner cluster should be split into canonical featureIds/specs, retro-reviewed through F1-F7, and only then salvaged or reimplemented slice by slice.

### High-risk legacy implementation — Open Studio cancellation

`pino-web:feat/os-cancellation` is **1 commit ahead / 141 behind** current main. Its old PR implements cancellation by accepting `bookingId` + `studentId`, checking ownership from request-supplied identity, restoring the pass, then cancelling the booking with a compensating write on failure.

Under current governance this conflicts with the modern trust/mutation requirements: request IDs are not authorization credentials, ownership must be server-derived from an authenticated principal/session, and pass/booking invariants need a current canonical mutation/atomicity contract rather than legacy Notion read/check/write compensation.

Disposition: **REIMPLEMENT** if cancellation is still desired. Preserve the product finding “cancel before session start and return entitlement” only after an approved Open Studio cancellation spec completes F1-F7.

### Safe-to-keep prototype families

Access Control v2, Policy Center, and Workforce local branches are useful Founder-review evidence, but not runtime authority:

- Access Control prototype v2: **KEEP_PROTOTYPE** supporting the canonical approved Access feature.
- Policy Center prototype: **KEEP_PROTOTYPE**; Founder UX was accepted, runtime remains governed by Core prerequisites/handoff.
- Workforce prototype: **KEEP_PROTOTYPE**; canonical Workforce remains `PROPOSAL_ONLY`.

## `vmtct/pino-core`

| Branch | Classification / disposition | Governance action |
|---|---|---|
| `main` | CANONICAL | New governed work branches from current main. |
| `chore/feature-governance-gate-v1` | MERGED_HISTORY | PR #10 is already canonical main. Do not reuse as a base. |
| `chore/pino-local-platform-v1` | SUPERSEDE | PINO Local tooling was consolidated into governance main. |
| `chore/pino-local-policy-center-draft` | SUPERSEDE | Policy Center PINO Local registration was consolidated into main; old stacked PR closed. |
| `docs/architecture-reconciliation-2026-08-15` | SUPERSEDE | Architecture/AI contract was consolidated into governance main. |
| `feat/center-identity-foundation-v1` | SUPERSEDE | Approved Center spec + handoff are canonical on main. |
| `feat/founder-docs-local-preview` | SUPERSEDE | Founder Docs now reads canonical Core `main`; this old Core docs companion branch is historical only. The TOS Founder Docs UI branch remains tooling-only. |
| `feat/piner-content-cms` | **RECONCILE** | High-priority Piner intake. Do not merge migration/runtime/specs wholesale. Split into governed Piner featureIds first. |
| `feat/platform-foundations-contract-v1` | SUPERSEDE | Platform Foundations contract is canonical on main. |
| `feat/policy-center-foundation-v1` | SUPERSEDE | Policy Center architecture is canonical on main. |
| `feat/policy-center-runtime-contract-v1` | SUPERSEDE | Runtime contract/ADR content was consolidated into the canonical Policy Center handoff/readiness package. |
| `feat/tos-access-control-foundation` | SUPERSEDE | Old proposed Access package is superseded by approved greenfield Access contracts on main. |
| `feat/tos-access-control-foundation-v2` | SUPERSEDE | Approved Access foundation is canonical on main. |
| `feat/tos-access-control-runtime-handoff-v2` | SUPERSEDE | Runtime handoff v2 is canonical on main and registered `READY_FOR_CODEX`. |

### Core open-PR cleanup note

Any still-open stacked PR whose content is now canonical through governance main should be closed as superseded rather than merged independently. This avoids multiple apparent authority chains.

## `vmtct/pino-team-os`

| Branch | Classification / disposition | Governance action |
|---|---|---|
| `main` | CANONICAL | Governed app work starts from current main unless a prototype branch is explicitly being reviewed. |
| `chore/core-feature-governance-contract-v1` | MERGED_HISTORY | Root governance `AGENTS.md` already merged through PR #29. |
| `debug/public-schedule-inspect` | SUPERSEDE | PR #17 was explicitly superseded; diagnostic history only. |
| `debug/schedule-trace` | MERGED_HISTORY | Historical diagnostic work already merged via PR #12. |
| `docs/architecture-reconciliation-2026-08-15` | RECONCILE (docs evidence) | Do not merge wholesale. Reuse only still-correct app-specific documentation after checking Core governance. |
| `docs/tos-access-control-doctrine` | SUPERSEDE | Canonical Access doctrine/spec now lives in Core. |
| `feat/access-control-prototype` | SUPERSEDE | Prototype v1 is superseded by `feat/access-control-prototype-v2`. |
| `feat/access-control-prototype-v2` | KEEP_PROTOTYPE | Founder-facing Access mock/reference. Current main comparison: 24 ahead / 2 behind. No D1/runtime authority. |
| `feat/cloudflare-build-guardian` | MERGED_HISTORY | Status bridge already merged via PR #3. |
| `feat/founder-docs-local-preview` | TOOLING_ONLY | Founder local docs preview; governance-exempt review tooling, not business runtime authority. |
| `feat/piner-content-cms` | **RECONCILE** | Piner successor branch; contains prototype lineage + Founder content workspace. Reconcile together with Core Piner cluster. |
| `feat/piner-member-space-prototype` | SUPERSEDE / KEEP_REFERENCE | Product prototype predecessor; `feat/piner-content-cms` is a strict 7-commit successor. Do not implement from this branch. |
| `feat/policy-center-prototype-v1` | KEEP_PROTOTYPE | Founder-accepted Policy Center UX evidence. Current main comparison: 40 ahead / 2 behind. Mock only. |
| `feat/workforce-scheduling-prototype` | KEEP_PROTOTYPE | Workforce proposal UI evidence. Current main comparison: 4 ahead / 2 behind. Canonical Workforce remains `PROPOSAL_ONLY`. |
| `feature/auth-and-my-space` | MERGED_HISTORY / LEGACY AUTH | Historical Cloudflare Access + Notion App Access implementation was merged, then replaced by later username bearer flow. Do not revive as new Access architecture. |
| `feature/production-foundation` | MERGED_HISTORY | Initial Team OS runtime foundation already merged. |
| `fix/cloudflare-build-warnings` | REVIEW_MAINTENANCE | Old open maintenance PR, 2 ahead / 111 behind. Re-test current warning first; recreate a fresh narrow fix if still needed. |
| `fix/notion-computed-date` | MERGED_HISTORY | Already merged via PR #13. |
| `fix/notion-relation-id-normalization` | MERGED_HISTORY | Already merged via PR #15. |
| `fix/post-merge-cloudflare-verify` | MERGED_HISTORY | Already merged via PR #11. |
| `fix/schedule-data-e2e` | MERGED_HISTORY | Already merged via PR #9. |
| `fix/schedule-day-shift-codes` | MERGED_HISTORY | Already merged via PR #14. |
| `fix/schedule-runtime-diagnostics` | MERGED_HISTORY | Already merged via PR #8. |
| `fix/staff-schedule-week-day-derivation` | MERGED_HISTORY | Already merged via PR #10. |
| `rebuild/staff-token-access` | SUPERSEDE | Precursor to v2 username bearer rebuild; do not reuse. |
| `rebuild/staff-token-access-v2` | MERGED_HISTORY / LEGACY AUTH | PR #18 merged this flow. Current approved Access contract explicitly supersedes it as the future protected-auth path. |
| `test/e2e-production-smoke` | MERGED_HISTORY | Historical test branch already merged via PR #7. |
| `test/production-schedule-e2e` | MERGED_HISTORY | Historical test branch already merged via PR #16. |

Operational note: current Team OS Production E2E smoke target drift is tracked separately in issue #30; do not use an old branch to “fix” it without re-verifying the current production target.

## `vmtct/pino-web`

| Branch / group | Classification / disposition | Governance action |
|---|---|---|
| `main` | CANONICAL | Future material public/member behavior must resolve through Core governance. |
| `chore/core-feature-governance-contract-v1` | MERGED_HISTORY | Root governance `AGENTS.md` already merged through PR #16. |
| `docs/architecture-reconciliation-2026-08-15` | RECONCILE (docs evidence) | Do not merge wholesale; selectively reconcile any still-useful app-specific docs against current Core governance. |
| `feat/os-cancellation` | **REIMPLEMENT** | Old PR #3 implementation conflicts with current trust + mutation doctrine. Preserve desired behavior only via a new governed cancellation spec/handoff. |
| `fix/member-space-runtime-recovery` | SUPERSEDE | Branch is 1 ahead / 39 behind; current main already contains a later evolved Member/Open Studio recovery path. Do not cherry-pick the old patch. |
| `fix/open-studio-past-detail` | SUPERSEDE / EVIDENCE_ONLY | Closed recovery PR; 7 ahead / 48 behind current main. Use only as historical debugging/UI evidence if needed. |
| `fix/os-booking-concurrency` | MERGED_HISTORY | PR #2 merged. Current implementation is evidence; future concurrency evolution must follow F4/current authority. |
| `fix/session-path-resolver` | SUPERSEDE / EVIDENCE_ONLY | Closed old PR; do not merge onto current main. Re-derive any needed path rule from current canonical Open Studio model. |
| `refactor/premium-student-entitlements` | MERGED_HISTORY | PR #1 merged. Current behavior is documented as reconstructed/current evidence, not automatic authority for future membership changes. |

### Automated recovery branches

The following branches are classified `SUPERSEDE / RECOVERY_SNAPSHOT` as a group. They are autonomous recovery artifacts, not feature authority. At least the sampled recovery branch `agent/recovery-31508123147` is fully behind current main with no unique commits. If any recovery branch is ever considered for reuse, compare it to current main and run a focused legacy intake first rather than merging the snapshot.

- `agent/recovery-31508123147`
- `agent/recovery-31509062123`
- `agent/recovery-31510194390`
- `agent/recovery-31546333617`
- `agent/recovery-31547317103`
- `agent/recovery-31547574727`
- `agent/recovery-31548866515`
- `agent/recovery-31549471454`
- `agent/recovery-31553175917`
- `agent/recovery-31553845694`
- `agent/recovery-31566425376`
- `agent/recovery-31566819227`
- `agent/recovery-31569851371`
- `agent/recovery-31570610073`

## Immediate reconciliation queue

Only three workstreams need active governance attention before any attempt to promote old branch code:

1. **Piner cluster** — create canonical Piner feature map/featureIds, reconcile branch-local specs through current F1-F7, then decide per slice whether to salvage or reimplement Core migration/runtime and TOS UI.
2. **Open Studio cancellation** — if still desired, write/approve a current cancellation lifecycle + trust + F4 contract and reimplement from current main rather than rescuing PR #3.
3. **Old app architecture/docs PRs** — selectively extract still-correct app-local architecture notes, then close/supersede the old reconciliation PRs instead of merging stale authority documents wholesale.

Access, Policy Center, Workforce, Founder Docs, and Piner UI prototype branches may remain available for local Founder review according to their current governance labels; their presence must not be treated as implementation readiness.

## No-go until focused intake

For any branch classified `RECONCILE`, `REIMPLEMENT`, or ambiguous legacy maintenance:

- do not merge it directly into main;
- do not rebase it onto main as a shortcut to approval;
- do not cherry-pick material runtime commits before spec reconciliation;
- do not run branch-only migrations against shared/staging/production data;
- do not deploy it;
- do not infer authority from branch-local `APPROVED` labels;
- do not preserve legacy auth/identity mechanisms merely for compatibility unless the current approved contract explicitly requires it.

The safe pattern is: preserve evidence -> reconcile governance -> create a fresh current-main implementation branch -> independent pre-main audit -> merge -> separate pre-production release audit.