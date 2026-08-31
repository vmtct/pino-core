---
title: Family Program Summary Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: family-program-summary
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: F0 private read implementation handoff subordinate to Family Program Summary
parent_spec: docs/features/approved/family-program-summary.md
---

# Family Program Summary Runtime Handoff v1

## Purpose

Implement the smallest private Core projection that lets an authorized Toppi server render live PINO PianoHouse context without copying PINO canonical state.

Target flow:

`Toppi Parent session -> Toppi Guardian/Learner authorization -> verified pino external identity link -> private Core RPC -> bounded Piano summary -> optional Piner card`

## Scope

Implementation agent may implement:

1. a `family-program-summary` read service;
2. a typed family-safe projection DTO;
3. a dedicated `FamilyProgramSummaryControlPlane` Worker entrypoint;
4. PianoHouse adaptation from canonical `MemberJourneyService` output;
5. missing/inactive Student and empty-Journey handling;
6. unit/integration tests for data minimization and no persistence;
7. no public HTTP registration.
## Non-goals

- Parent authentication federation or Piner session issuance.
- Public Core ingress.
- Toppi writes to PINO state.
- New Journey/learning/commercial persistence.
- Global learner Piano Level, fabricated percentages, or unsupported Path inference.
- Production binding/deploy authorization.

## Dependencies and prerequisites

- `learner-journey` current main provides PianoHouse F0 source-native Journey projection.
- Identity provides canonical `StudentProfileService`.
- Catalog, Membership and Learning Progress contracts consumed by Journey are locally integrated.
- Toppi owns and validates its external identity mapping independently.

## Module and ownership boundary

Create `src/modules/family-program-summary` as a read-composition module. It may depend on typed Identity and Learner Journey application contracts. It must not query their D1 tables or import their infrastructure adapters.

The control plane may instantiate existing application services over Core DB. It exports only the dedicated summary method and must not delegate arbitrary HTTP traffic to the default router or ParentMemberControlPlane.

## Canonical model and contracts

Input:

```ts
interface FamilyProgramSummaryRequest {
  studentProfileId: StudentProfileId;
}
```

Output is intentionally smaller than the canonical Journey DTO.
```ts
type FamilyProgramSummaryState = "AVAILABLE" | "EMPTY";

interface FamilyProgramSummaryProjection {
  state: FamilyProgramSummaryState;
  programs: FamilyProgramSummaryItem[];
  asOf: string;
}

interface FamilyProgramSummaryItem {
  programKey: "pianohouse";
  programLabel: string;
  currentItemLabel: string;
  achievedMilestoneCount: number;
  totalMilestoneCount: number;
  currentMilestoneLabel: string | null;
  lastRecognizedAt: string | null;
}
```

Do not return StudentProfileId, Journey IDs, definition IDs, repertoire IDs, source DB keys, staff metadata, Evidence, auth state or arbitrary URLs in this external projection.

If more than one active Piano Journey exists, preserve canonical deterministic Journey ordering. The caller may render all returned items; no browser ranking is authorized.

## Persistence and migration

No persistence or migration. The projection is computed on demand from canonical owner reads.

## Access and trust boundary

`FamilyProgramSummaryControlPlane` is a private WorkerEntrypoint intended for an explicitly configured service binding. It is not mounted on public/default HTTP ingress.

Toppi is responsible for authenticating its Parent session, rechecking Guardian-to-learner access, and resolving the persisted verified PINO mapping before calling this method. The browser never supplies a PINO StudentProfileId directly.
A compromised/buggy trusted caller remains outside the protection of a Parent session in this F0 projection, so exposure is deliberately minimized to the same bounded family-facing summary that may be shown in Toppi. Broader private learner data requires its own principal-bearing contract.

## Lifecycle and time

Core generates `asOf` from its server clock. Journey defines what is current. Completed/stopped progress is not resurrected as an active summary.

## Mutation safety, idempotency, and concurrency

Read-only. No mutation/idempotency state. A response is produced from one Student and one evaluation instant. Do not persist the result for correctness.

## Audit and provenance

No business audit event for reads. Structured diagnostics may record bounded request context and error category, never secret tokens or private learning payloads.

## Policy and configuration implications

No new Policy Center value. PianoHouse explicit adapter support is an invariant of this F0 version. Worker binding names and external destination routing belong to consumer deployment configuration.

## Errors and observability

- malformed canonical Student ID: validation failure;
- missing/inactive Student: not found/fail closed;
- valid active Student with no active supported Journey: `EMPTY` with `programs: []`;
- owner/dependency invariant failure: explicit infrastructure/internal failure, never fabricated empty state.

The RPC must use typed errors/return values suitable for a private caller and must not leak raw SQL or secret data.

## Required tests

1. active Student + active PianoHouse Journey returns current item and milestone counts;
2. no current PianoHouse Journey returns empty programs;
3. inactive/missing Student fails closed;
4. output omits Student ID, Journey/definition/repertoire IDs, raw Evidence, staff notes, auth/session data and arbitrary URL;
5. milestone counts/label exactly follow Journey output; no global Level/percentage is derived;
6. multiple Piano items preserve Journey deterministic order;
7. service performs no write and requires no migration;
8. control plane exports the narrow method and default public HTTP router gains no route;
9. full repository feature/module/type/test verification remains green.
## Validation commands

```bash
npm run typecheck
npm test
npm run verify
node scripts/verify-feature-contracts.mjs
node scripts/verify-module-boundaries.mjs
```

## Rollout and rollback safety

1. implement and verify locally on current-main branch;
2. complete independent spec/code/tests audit before merge;
3. merge Core source only when audit/checks pass;
4. release the Core entrypoint only under a separate pre-production/release gate;
5. add the Toppi service binding only after that Core runtime is available;
6. Toppi card remains absent when no verified link/live projection exists.

No data rollback exists because this slice writes no business state. Source rollback is sufficient.

## Implementation stop conditions

Stop rather than expand scope if implementation would require:

- querying another module's tables directly;
- adding generic learner Level/progress semantics;
- exposing public Core HTTP ingress;
- trusting a browser-supplied PINO Student ID;
- persisting summary state;
- copying Toppi canonical into Core;
- implementing SSO/navigation handoff without its own approved auth contract;
- remote migration/deploy or production mutation without the release gate.

## Definition of Done

- feature is registered and governance verification passes;
- private family summary application service exists;
- `FamilyProgramSummaryControlPlane` exposes only the bounded read method;
- PianoHouse summary is adapted from canonical Journey output;
- missing/empty/error states are tested;
- no migration/public route/new canonical ledger exists;
- full Core verification passes;
- independent pre-main audit has no unresolved P0/P1 findings;
- production release remains separately gated.

## Independent audit

A fresh reviewer must compare this handoff and parent spec to the exact implementation, tests and exported control-plane surface. The review must explicitly check data minimization, module boundaries, no public ingress, no persistence, exact Journey-derived milestone semantics and absence of SSO scope creep.