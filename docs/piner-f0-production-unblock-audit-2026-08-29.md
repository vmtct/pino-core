---
title: Piner F0 Production Unblock Audit — 2026-08-29
document_type: CURRENT_MAIN_AUDIT
canonical_repo: pino-core
authority: Evidence-only audit subordinate to current approved feature specs, ADRs, registry, and handoffs
---

# Piner F0 Production Unblock Audit — 2026-08-29

## Purpose

Record the exact current-main evidence that governs the next step after the Piner UX prototype was frozen. This document does not promote a feature, authorize blocked runtime code, or authorize staging/production deployment.

Delivery-entry classification: `EXISTING_GOVERNED_FEATURE`.

Allowed mode at this checkpoint: `AUDIT` + prerequisite `SPEC_WORK` only for slices that remain `READY_WITH_PREREQUISITES`.

## Frozen prototype disposition

The reviewed PinerSpace prototype remains product/UX evidence only. The production consumer must be reconstructed from clean components and typed Core contracts; no MutationObserver, DOM text scanning/rewrite, fixture authority, local learner ledger, or V-layer business behavior may be carried forward as runtime authority.

The four product destinations remain the intended consumer information architecture:

- `Trang chủ`
- `Hành trình`
- `Thành quả`
- `Khám phá`

The frozen UX may guide presentation, density, interaction and copy. It cannot supply canonical membership, Journey, Home, Collection, eligibility or action truth.

## Current-main evidence

### 1. Member authentication and private member boundary — available

Current Core contains Parent PIN authentication, full Parent session resolution, Guardian-based Parent→Student access, `/v1/member/session`, `/v1/member/students`, and `/v1/member/students/:id`.

`ParentMemberControlPlane` is merged and deliberately dispatches only the bounded Parent/member transport. Unrelated Core routes fail closed instead of falling through to the default Core router.

This satisfies the source-level auth/control-plane foundation needed by later F0 reads, subject to the separately governed target-environment binding/session proof.

### 2. Recurring commercial/access foundation — implementation evidence exists, registry reconciliation required

Current Core contains substantial `membership` application/domain runtime, including Subscription, Enrollment, House Membership, commercial overlay/support and member-facing membership readers. The merged learner-delivery greenfield foundation also carried recurring commercial runtime, and current recurring-roster diagnostics consume effective Enrollment + active Subscription + Pause semantics.

However, the feature registry still records `recurring-learning-commercial-spine` as `NOT_STARTED / READY_FOR_CODEX`.

Therefore this audit does **not** silently promote the feature. Before Piner F0 treats recurring commercial/access as a satisfied prerequisite, a fresh independent current-main review must compare the approved handoff against exact schema/source/tests and reconcile registry implementation/readiness state if warranted.

### 3. Learner Journey — still a real blocker

The approved Journey contract requires Path-native, versioned Journey definitions and durable recognized learner progress across PINO Paths.

Current `learning-progress` runtime is materially narrower: it exposes Piano-specific repertoire progress and milestone achievement behavior. That is valid owner evidence for PianoHouse repertoire progress, but it is not yet the approved cross-Path Journey owner contract.

The F0 Journey read handoff explicitly forbids inventing a projection from legacy/prototype/Attendance data and forbids creating Journey persistence under the read-only handoff. If the F0 DTO requires missing Journey definition/progress persistence, the owning persistence/definition technical contract must be completed first.

No current-main evidence found in this audit justifies promoting `learner-journey` from `READY_WITH_PREREQUISITES`.

### 4. Piner Home — remains blocked behind owner reads

The deterministic Home F0 handoff is technically specified but still blocked. It requires, at minimum, canonical commercial/access reads and a usable Journey projection for Path continuation unless the Founder explicitly reduces the Home slice.

Home must remain a Core composition read model. The browser must not reproduce the Home priority resolver or manufacture a lower-priority action when an owning source is unavailable.

### 5. Piner consumer — production reconstruction is not yet authorized

The Piner Member Experience F0 handoff remains `BLOCKED_BY_PREREQUISITES`.

Existing `pino-web` PRs #37 and #38 are useful auth/BFF and Parent PIN shell evidence, but they were created from an older main lineage and must be reconstructed/re-audited from current `pino-web/main` before integration. They are not production merge authority.

The production consumer must wait until the named Core prerequisites are explicitly satisfied and a private non-production integration topology exists.

## Current blocking chain

```text
member-auth + private member control plane       AVAILABLE AT SOURCE LEVEL
                 |
recurring commercial/access current-main audit  NEEDS STATUS RECONCILIATION
                 |
Journey owner persistence/definition contract   BLOCKED / MISSING CROSS-PATH OWNER CONTRACT
                 |
Journey F0 member read                           BLOCKED
                 |
Home F0 deterministic read                       BLOCKED
                 |
Piner F0 consumer reconstruction/integration     BLOCKED
```

## Next executable sequence

1. **Audit recurring-learning-commercial-spine on exact current main.** Verify migrations, module boundaries, current reads, concurrency/idempotency/audit tests and handoff acceptance. Reconcile registry state only from that evidence.
2. **Close the Journey owner contract.** Produce the missing current-main technical readiness for versioned Journey definition/progress ownership, Path-native persistence, Student/session-definition binding, recognized progress provenance and read interfaces. Do not invent unsettled curriculum values; Little Piner Piano numeric level count remains unset.
3. After that owner contract is approved/ready, implement the bounded **Journey F0 member read** on `ParentMemberControlPlane`.
4. Promote/implement **Home F0** only after its exact owner reads are available and source-completeness semantics are proven.
5. Reconstruct the **pino-web F0 consumer from current main**, preserving the frozen UX as presentation reference only.
6. Prove Parent PIN → authorized Student → Home/Journey → owning action → canonical refetch in a separate non-production private-binding topology.
7. Require independent audit before canonical merge, and a distinct Founder gate before production binding/deploy/traffic.

## Stop conditions retained

Stop rather than implement frontend/runtime substitutes when any of the following is true:

- Journey owner persistence/definition semantics are unresolved;
- a Piner screen would require prototype/fixture/Notion data as learner truth;
- Home priority would need to be recomputed in the browser;
- Parent→Student authorization cannot be enforced server-side per read/action;
- the only integration path requires public Core ingress;
- a production merge, binding, secret, migration, deploy or traffic change is required without its separate release gate.

## Audit conclusion

The prototype is ready to remain frozen, but the canonical production reconstruction should **not** start in the browser yet. The shortest safe path is to finish the Core prerequisites in authority order: commercial-status reconciliation → Journey owner contract → Journey read → Home read → fresh current-main Piner consumer reconstruction.
