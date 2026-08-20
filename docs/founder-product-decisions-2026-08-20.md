---
title: Founder Product Decisions — 2026-08-20
spec_status: APPROVED
implementation_status: NOT_APPLICABLE
canonical_repo: pino-core
authority: Founder-approved product decisions and reconciliation amendment for the current Team Platform implementation sequence
---

# Founder Product Decisions — 2026-08-20

## Purpose

Record the Founder decisions made while reviewing the current implementation sequence across Access Control, Workforce, Policy Center, and the next Learning slice.

This is a narrow reconciliation amendment. It does not by itself promote any feature to `READY_FOR_CODEX`, does not authorize production, and does not replace each feature's F1-F7 review or runtime handoff.

Where older documentation conflicts with the decisions below, this amendment controls until the older wording is reconciled. Existing non-conflicting contracts remain in force.

## 1. Founder participation in TOS

The Founder is not intended to be BO-only in real PINO operations.

The production Founder may also be a real operational staff member and should be able to use TOS for ordinary staff self-service, including the Founder's own Check-in / Check-out, when the normal TOS conditions are satisfied.

This does **not** create an Access-Control bypass and does not change the approved derived TOS gate:

```text
verified identity
-> ACTIVE canonical User
-> ACTIVE real StaffMember linked to that User
-> at least one effective TOS/BOTH permission with usable scope/context
-> TOS entry
```

Consequences:

- the protected Founder system role by itself still does not grant TOS entry;
- Founder bootstrap must not create a fake StaffMember merely to make TOS access succeed;
- the owning StaffMember/Workforce capability must create or link the real operational StaffMember record;
- once linked, Founder self-service is authorized through the same canonical permissions, scope, contextual-self rules, lifecycle, and audit expectations as other staff;
- Founder BO authority remains independently protected by `team.bo.access` and feature permissions.

Required integration evidence later must include both:

- Founder with no ACTIVE StaffMember -> TOS denied;
- Founder with a real ACTIVE StaffMember + appropriate TOS self-service permission -> TOS allowed and self Check-in / Check-out may be authorized by the owning attendance/workforce contract.

## 2. Workforce business baseline confirmed

The Founder confirms the current Workforce business baseline already represented in the proposal as the intended direction:

- **TE follows the class** and is planned primarily as recurring monthly class/coverage commitment;
- **TA follows the house** and is planned primarily as weekly shared operating capacity;
- `TA` remains the staff-facing name for `PA-ACA`, not a new canonical third staff role;
- `PA-Reception` remains a distinct reception-primary responsibility and is not guaranteed classroom TA headcount;
- Manager remains the final scheduling/assignment authority inside Founder policy;
- Teacher/PA availability or requests remain inputs, not final assignments;
- `Staff Absence` and `Staff Support Request` remain distinct concepts;
- current evening PA operating window is `17:30-21:00` with `splitAllowed = false`;
- that evening window/split choice is `POLICY`, not a permanent Workforce invariant.

This approval is a **business-baseline checkpoint**, not full Workforce implementation authority.

`workforce-scheduling` remains `PROPOSAL_ONLY` until its remaining F3/F4/F6 and handoff gaps are closed, including publish/correction semantics, cutoffs, revision/concurrency/idempotency behavior, exact service-level vocabulary, override reasons, policy payloads/composition, and any concrete Room dependency.

## 3. Policy Center placement

Founder approves the canonical Team Platform placement:

```text
BO
└─ System
   └─ Policies
```

Policy Center is a Back Office control-plane capability, not a TOS operational destination.

Older prototype routes such as `/founder/policies` remain useful Founder UX evidence only. They do not define the production hostname, route tree, shell, or authorization boundary.

The existing approved Policy Center product principles remain unchanged:

- active policy is not edited in place;
- changing an effective policy creates a new version;
- Current / Upcoming / History remain visible;
- domain modules own policy semantics and validation;
- Impact Preview is advisory and domain-owned;
- no generic rules DSL/engine is introduced.

Future runtime and UI handoffs must declare `Team Surface Decision: BO` for Policy Center and compose it with the current `BoShell` under `System -> Policies`.

## 4. Learning / Journal / Achievement review gate

The Founder confirms that Learning / Journal / Achievement may proceed later, but detailed runtime semantics require a dedicated Founder product review before canonical implementation authority is granted.

The already-approved Team presentation boundary remains:

- TOS `Lớp học` is pedagogy-first;
- learner attendance/check-in mutation is not embedded in Mentor class workflow merely for convenience;
- Pinoria operations remain a separate operational context;
- BO Learning is the management/configuration/review composition where appropriate.

Before a runtime handoff, explicitly review at least evidence creation, Journal lifecycle/correction, Achievement awarding/revocation/history, learner/parent visibility, staff authority, publication semantics, and audit requirements.

## 5. Delivery consequence

The current implementation sequence should therefore resolve as:

```text
Center Identity canonical main
-> Access Control PARTIAL canonical main
-> real StaffMember foundation / Workforce readiness
-> Founder + staff TOS integration proof
-> Workforce bounded runtime slices
-> Access Control LOCAL_INTEGRATED evidence
-> Policy Center in BO / System / Policies
-> Learning / Journal / Achievement Founder review
```

Parallel customer-security work in `pino-web` remains independent and should not wait for Workforce where security containment is already required.

No item in this document changes the platform rule that:

```text
main != production authorization
```

Production still requires an exact release candidate, independent PRE-PROD audit, explicit release approval, deployment, and post-release verification.
