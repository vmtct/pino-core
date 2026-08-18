# ADR 0020: Membership continuity preserves learner identity and uses canonical TOS authorization for staff mutations

## Status

Accepted

Date: 2026-08-18

## Context

Piner governance reconciliation exposed two legacy mismatches around Membership:

1. learner continuity had been expressed partly as UI state (`Trial`, `Expired`, `Re-enrolled`) rather than as canonical lifecycle provenance; and
2. staff/founder membership mutations had not yet been assigned explicit canonical TOS permissions under the current Access Control doctrine.

ADR 0007 already establishes Subscription as Student- and Path-specific commercial state and explicitly supports a Founder-approved pause interval. The reconciliation must therefore preserve Pause rather than silently deleting it from the future model.

The Founder has also approved the Piner product direction that temporary Premium Experience lasts 14 calendar days from the first eligible attended Premium/learning session, and that learner history survives Experience/Premium end, pause, and later re-entry.

## Decision

1. Canonical Student identity is the continuity boundary for learner history. Subscription, Trial/Experience, renewal, pause, and commercial-period IDs are never learner identity.
2. One Student may move through exploration/no Premium access, temporary Premium Experience, paid Premium, paused Premium, ended access, and later re-entry without replacing or duplicating the Student or vested learner history.
3. Temporary Premium Experience is 14 PINO-local calendar days beginning on the first qualifying attended Premium/learning Session for the Student.
4. While Experience is active, it grants the same **learning-access class** as active paid Premium. Feature-specific physical-session offers, Practice-resource rules, Explore rules, or other exceptions remain owned by those features and may distinguish Experience from paid Premium explicitly.
5. Experience ending without conversion and paid Premium ending remain distinct lifecycle provenance. Parent-facing presentation may therefore distinguish `Trải nghiệm đã kết thúc` from `Premium đã kết thúc` without guessing from one generic inactive flag.
6. ADR 0007 Pause remains part of Premium lifecycle v1. Pause is a PINO-local effective interval and does not delete Journey, Achievement, Collection, Artifact, Assessment, or other vested history.
7. Re-entry/resume continues the same Student and historical learning state. It must not duplicate prior learner outcomes or retroactively create future progress.
8. Physical Session eligibility/Booking, Practice entitlement, Journey progression, Collection curation, pricing, billing, and payment remain separate owning features.
9. Parent/member reads use the member-authentication boundary: PINO member session -> canonical Parent -> current authorized Student -> owning-domain access rule. TOS Role/Permission is not used for Parent authorization.
10. Staff/founder Membership reads and lifecycle mutations use canonical TOS Access Control. Job title, email address, UI visibility, and caller-supplied Student/subscription IDs are not authorization.
11. Canonical v1 TOS permissions for Membership lifecycle are:
    - `membership.lifecycle.view`
    - `membership.lifecycle.activate`
    - `membership.lifecycle.pause`
    - `membership.lifecycle.resume`
    - `membership.lifecycle.end`
    - `membership.lifecycle.correct`
12. `membership.lifecycle.view`, `activate`, `pause`, `resume`, and `end` may be granted at `GLOBAL`, `CENTER`, or `PATH` scope. They are not valid at `RUNNING_CLASS` because Membership continuity is not owned by one class occurrence/assignment.
13. `membership.lifecycle.correct` is `GLOBAL`-only. Correction is a privileged append/provenance-preserving operation; it must not destructively rewrite historical lifecycle truth.
14. Every successful privileged lifecycle mutation is server-authorized and auditable in the same protected mutation boundary as the canonical state change.

## Rationale

Student identity and learner history should survive commercial lifecycle changes. This prevents renewal, pause, attrition, or re-entry from becoming accidental ownership boundaries for Journey/Collection/Achievement state.

Keeping Pause is also required for consistency with accepted ADR 0007. Removing it merely because one prototype omitted the state would create doctrine drift.

Explicit Membership permission keys make the staff trust boundary compatible with the approved TOS Access Control architecture: permission + scope + contextual resource checks, deny-by-default, backend enforcement, and audit.

## Alternatives considered

### Remove Pause from v1

Rejected because ADR 0007 already accepts Pause and there is no new Founder decision or technical reason to supersede it.

### Use one generic `membership.manage` permission

Rejected because viewing, ordinary lifecycle mutations, and exceptional historical correction have materially different privilege levels and audit risk.

### Use TOS roles for Parent authorization

Rejected. Parent/member authorization is relationship/resource ownership under the PINO member session, not workforce/admin RBAC.

### Tie learner history to Subscription

Rejected because renewal/re-entry would fragment or duplicate the learner's durable Journey/Collection history.

## Consequences

- Membership technical readiness must map the approved lifecycle/provenance model onto current Trial/Subscription persistence rather than copy legacy Piner mock states.
- `PAUSED_PREMIUM` becomes a valid derived/member-facing mode where a surface needs it, while exact access during pause remains feature-owned.
- TOS Membership operations must integrate with `tos-access-control`; implementation cannot preserve email/job-title/admin-bypass authorization.
- Membership correction requires stronger GLOBAL-only authorization and explicit audit/provenance.
- Downstream Piner features can consume a stable current-access + provenance contract without becoming parallel membership state machines.

## Invariants

- Access lifecycle does not change canonical Student identity.
- End/pause does not erase vested learner history.
- Experience-ended and paid-Premium-ended provenance remain distinguishable.
- Pause remains a valid lifecycle state unless ADR 0007/this ADR is explicitly superseded.
- Parent authorization and TOS staff authorization remain separate trust models.
- Membership lifecycle mutations are deny-by-default and backend-authorized.
- `membership.lifecycle.correct` is GLOBAL-only and history-preserving.
- Physical Session/Booking, Practice, Journey, Collection, and billing semantics remain outside this feature.

## Migration / rollout

This ADR approves future behavior only. Current runtime remains current-state evidence until `membership-continuity` receives a technical-readiness review and implementation handoff.

The handoff must define:

- canonical state/provenance representation;
- Experience attendance trigger and PINO-local effective-time mechanics;
- Pause/resume/end/re-entry transition table;
- idempotency/concurrency and D1 constraints;
- audit event schema;
- resource-context derivation for GLOBAL/CENTER/PATH authorization;
- compatibility with current Trial/Subscription data;
- integration dependency on canonical TOS Access Control for staff mutations.

Do not ship a temporary email allowlist or role-name bypass while waiting for Access Control runtime.

## Supersedes / superseded by

Does not supersede ADR 0007. It preserves ADR 0007 Subscription/Pause decisions and adds the canonical learner-continuity and staff-authorization boundary required by Piner reconciliation.

## Related

- `0007-membership-access-booking.md`
- `../features/approved/membership-continuity.md`
- `../features/approved/tos-access-control.md`
- `../features/approved/member-authentication.md`
- `../features/current/membership-access-booking.md`
