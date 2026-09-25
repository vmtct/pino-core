---
title: Delivery Calendar Occurrence and Capacity Runtime Handoff v3 — Calendar Closure E2E
document_type: IMPLEMENTATION_HANDOFF
feature_id: delivery-occurrence-capacity
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Bounded calendar-closure continuation subordinate to the approved Delivery Calendar Occurrence and Capacity spec
parent_spec: docs/features/approved/delivery-occurrence-capacity.md
supersedes: docs/features/approved/delivery-occurrence-capacity-runtime-handoff-v2.md
---

# Delivery Calendar Occurrence and Capacity Runtime Handoff v3 — Calendar Closure E2E

## Purpose

Authorize the bounded `PLT-DELIVERY` continuation that closes the operator/runtime loop for `PUBLIC_HOLIDAY`, `HOUSE_CLOSURE`, and the existing Calendar Exclusion reasons without creating a second Holiday domain.

The E2E contract is: BO previews and publishes one canonical Calendar Exclusion; future affected `SCHEDULED` Sessions reconcile explicitly; learner commercial truth is not consumed by the closure; operational readers stop presenting cancelled Sessions as work to perform; archive/correction never silently resurrects historical Session state.

This handoff preserves every v2 House shared-Syllabus binding rule. It adds only the Calendar Closure continuation described here.

## Authorized scope

### Core (`pino-core`)

Core may:

- expose private BO list and impact-preview reads for canonical `calendar_exclusions`;
- expose one replay-safe publish command for an existing Calendar Exclusion shape and reason;
- reconcile only future affected `SCHEDULED` Sessions whose scheduled start is after the command effective instant;
- cancel active dated Registration/Booking reservations for those Sessions;
- release reserved, unconsumed Open Studio pass claims and cancel their still-active listing before cancelling the Session;
- fail closed before publication when affected SessionParticipation truth or consumed Open Studio claim truth already exists;
- preserve cancellation/provenance in canonical audit and Session history;
- preserve current archive semantics: archiving an exclusion never reactivates a cancelled Session;
- continue to use the shared Occurrence Resolver for non-materialized future dates and Subscription projected completion.

The publish mutation must be one finite D1 batch. Its replay receipt must be committed only when the exact intended cancellation/reconciliation postconditions are true, so a concurrent stale preflight cannot commit a partial closure.

### Team OS (`pino-team-os`)

Team OS may expose one private BO `/bo/calendar` workspace that:

- selects Center and existing `HOUSE | PATH | RUNNING_CLASS` scope;
- selects one existing Calendar Exclusion reason;
- authors a half-open canonical date range while presenting an inclusive end date to the operator;
- requires an impact preview before publish;
- displays affected classes, materialized Sessions, protected historical truth, and reservation reconciliation counts;
- disables publication when Core reports protected truth;
- lists canonical exclusions and permits archive with an explicit reason;
- forwards all authority decisions to Core and stores no competing calendar state.

## Authority and isolation

Every BO read/write requires the existing BO surface plus `delivery.schedule.manage` in the server-derived resource context. For `RUNNING_CLASS`, Core must prove that the stored class belongs to the requested Center; caller-supplied Center/Class combinations never widen authority. For PATH scope, the existing spec rule remains: an existing Path is required but an existing Center/Path Running Class pair is not.

Calendar Closure does not authorize Staff Leave, payroll, paid-holiday compensation, statutory entitlement calculation, Workforce shift cancellation, or any new HR policy. Those remain separate Workforce concerns.

## Operational and commercial effects

A successfully cancelled closure Session is no longer eligible for ordinary TOS day-of Session lists, Arrival Desk work, Learning Duty projections, new participation settlement, or Service Unit consumption. Existing readers already treat `CANCELLED` Session state as non-operational; this slice must not add a second client-side closure filter.

For non-materialized dates, the existing Occurrence Resolver continues to return `EXCLUDED`. Subscription projected completion continues to derive through that same resolver and therefore moves to the next qualifying occurrence without mutating contractual end-date truth or the Service Unit ledger.

## Historical truth and correction

A Calendar Exclusion is immutable history. Archive records correction intent but does not rewind Session cancellation, Reservation cancellation, Pass release, Attendance, Diary, or Service Unit history. A corrected replacement exclusion is a new explicit publish operation; any recovery/replacement Session remains a separately authorized dated operation with provenance.

## Cross-repo release order

Core is the authority provider. Team OS is a consumer of the new private BO list/preview/publish/archive contract. Integration must therefore make the Core authority canonical before Team OS is allowed to depend on it in Production. This is a release-order constraint, not authority for DEV to merge main or deploy Production.

## Required proof before DEV handoff

The candidate must prove, at minimum:

1. an existing future materialized Session is cancelled when a matching closure is published;
2. archive does not silently resurrect that Session;
3. a Session with participation or consumed Open Studio truth blocks publication with no partial exclusion;
4. repeat publish with identical replay evidence returns the same canonical result;
5. BO list/preview/publish/archive paths are bounded by the private host and Core permission perimeter;
6. projected completion still skips a public holiday without Service Unit ledger mutation;
7. cancelled Sessions disappear through the existing TOS/day-of and duty/arrival status contracts;
8. exact candidate tests, typecheck/build, one DEV self-audit, one canonical INDIE round, remediation, and final self-test are recorded before handoff.

No staging or Production deployment is authorized by this handoff.

## Scope

This continuation is limited to canonical Calendar Exclusion authoring and its direct dated-delivery consequences. It reuses `calendar_exclusions`, `sessions`, existing Registration/Booking/Open Studio claim/listing truth, existing TOS/day-of readers, and existing Subscription projected-completion logic. It does not introduce a Holiday table, recurring holiday rules, partial-day closures, or a second occurrence resolver.

## Required module boundary

`PLT-DELIVERY` owns Calendar Exclusion validation, matching, impact preview, publish/archive, Session cancellation provenance, and the BO transport contract. `PLT-PARTICIPATION` persistence remains the authority for Registration/Booking/Participation facts; this continuation may only perform the already-defined cancellation/release transitions required to reconcile a Session closure. `OPEN-STUDIO` remains the owner of Pass/Listing semantics; closure reconciliation may release only RESERVED claims and may never rewrite CONSUMED claims. Team OS is a transport/presentation consumer only.

No client, Team OS component, TOS surface, or Workforce reader may independently infer closure eligibility or mutate delivery truth.

## Persistence and migration

No schema migration is required. The implementation reuses the existing `calendar_exclusions`, `sessions`, `registrations`, `bookings`, `open_studio_listings`, `open_studio_pass_claims`, `command_receipts`, and `audit_events` shapes already present in the canonical migration ledger through 0090.

A new migration is a stop condition for this bounded slice unless separately reviewed, because it would expand Production migration authority beyond this handoff.

## Errors and operational failure

Publication fails closed with validation/conflict errors when scope is invalid, Center/Class scope is inconsistent, replay identity is reused with different input, a target Session contains participation truth, a target Open Studio claim is already consumed, or the finite reconciliation batch cannot prove its postconditions. Failure must leave no Calendar Exclusion, no partial Session cancellation, and no replay receipt for the attempted command.

Archive retains optimistic version conflict behavior. A failed archive cannot reactivate or mutate historical Session state.

## Required tests

Required executable proof includes:

- HOUSE closure preview and publish against an already materialized future Session;
- exact replay returns the same exclusion/result;
- archive leaves the cancelled Session cancelled;
- participation/consumed truth blocks publication with no partial write;
- Center/RUNNING_CLASS mismatch is rejected server-side;
- public-holiday projected completion still moves to the next qualifying occurrence without Service Unit mutation;
- BO read/write facade and host-boundary allow exactly the intended Calendar Closure paths;
- Team presentation requires preview before publish and shows protected-truth gating;
- full repository validation remains green on the final candidate heads.

## Validation commands

Core candidate validation:

- `npm run pino:verify`
- focused Delivery/BO/projected-completion tests as needed during remediation
- `git diff --check`

Team OS candidate validation:

- `npm run pino:verify`
- focused BO read/write/host-boundary tests as needed during remediation
- `git diff --check`

CI evidence must bind to the exact pushed PR head before DEV handoff.

## Handoff readiness

The slice is ready for DEV handoff only when both repo candidates are pushed, PR numbers and exact base/head SHAs are recorded, local tests/type/build are green, exact-head CI is green, one DEV self-audit is recorded, exactly one canonical INDIE round is recorded for the slice, all findings are remediated or explicitly waived, final self-tests pass, and the canonical slice ledger can receive a machine handoff grant.

## Non-goals

- Staff Leave, annual leave, sick leave, payroll, paid-holiday compensation, or statutory HR entitlement;
- Workforce shift cancellation or timekeeping redesign;
- automatic recovery/replacement Session creation after a closure is corrected;
- reactivation of cancelled historical Session/Reservation/Pass truth;
- public/member calendar authoring;
- partial-day or recurring holiday rules;
- schema migration, staging deployment, Production deployment, or main-branch merge by DEV.

## Dependencies and prerequisites

This continuation depends on the existing Center identity, Access/BO perimeter, Delivery occurrence resolver, Session lifecycle, Participation dated reservations, Open Studio claim reconciliation contracts, Subscription Service Unit/projection runtime, and Team OS private BO facade. The v2 House shared-Syllabus binding contract remains preserved and is not reopened.

Core must become canonical before Team OS is released because Team consumes Core list/preview/publish/archive endpoints.

## Access and trust boundary

Only authenticated private BO traffic may reach the authoring endpoints. Core derives the actor from canonical AccessPrincipal, requires BO surface access and `delivery.schedule.manage`, derives the resource scope from canonical Center/Path/RunningClass records, and rejects Center/RUNNING_CLASS mismatches. Client-provided role labels, actor IDs, permissions, or display metadata are never authority.

TOS receives no Calendar Exclusion mutation endpoint. TOS merely observes canonical Session lifecycle through its existing read models.

## Lifecycle and time

Calendar ranges remain Center-local half-open dates `[startsOnLocalDate, endsBeforeLocalDate)`. Publication reconciliation considers only affected `SCHEDULED` Sessions whose UTC scheduled start is after the command effective instant. Already terminal Sessions and historical participation are never rewritten.

A non-materialized matching date remains `EXCLUDED` through the existing Occurrence Resolver. A later archive changes future projection authority but never rewinds a Session cancellation already committed under the earlier exclusion.

## Mutation safety and concurrency

Publish requires canonical replay evidence. Preflight computes bounded affected truth, but correctness does not depend on the preflight remaining fresh: one finite D1 batch performs all release/cancellation writes, the Calendar Exclusion insert, audit events, and a guarded command receipt. The receipt is insertable only if exact command-owned Session cancellation counts and the absence of still-active Reservation/Claim/Listing truth match the intended postconditions; otherwise the batch rolls back.

Consumed Open Studio claims and any SessionParticipation make the command ineligible before mutation. Replay of the same key/fingerprint returns the stored canonical result; changed input under the same key conflicts.

## Audit and provenance

Publish records the Calendar Exclusion actor, Center, scope, date range, reason, and impact. Each command-owned Session cancellation stores the exact `calendarExclusionId` and a cancellation reason containing the exact exclusion ID/reason. Reservation/Claim/Listing reconciliation emits the corresponding canonical audit event with the exclusion ID. Archive records actor, version, and archive reason.

Audit/history is append-only for this operation; no hard-delete path is introduced.

## Policy and configuration implications

No new Policy Center stream, secret, binding, environment variable, or Cloudflare configuration is introduced. Existing `delivery.schedule.manage`, Center time zone, Calendar Exclusion reason enum, and BO host perimeter remain authoritative.

## Rollout and rollback safety

The code change is additive at the application/BO surface and schema-neutral. RC may serialize Core before Team OS. A code rollback must not attempt to reverse already committed Calendar Exclusions or Session cancellations; those records are canonical business history and require explicit forward correction/recovery under existing rules.

DEV is not authorized to deploy or mutate Production.

## Implementation stop conditions

Stop and return for new authority if implementation would require a new migration, partial-day/recurring exclusion semantics, rewriting DELIVERED/INTERRUPTED history, cancelling Workforce shifts, mutating consumed Open Studio claims, silently restoring cancelled Sessions, changing Subscription contractual end dates, or introducing a second calendar/occurrence truth source.

## Independent audit

Exactly one canonical INDIE round is required for this DEV slice. The review must bind to the exact pushed candidates and inspect the cross-repo contract, permission boundary, replay/concurrency behavior, protected-history fail-closed semantics, BO host/facade boundary, and absence of competing calendar truth. All P findings must be remediated before final self-test; no second independent round is run solely to re-attest remediation.
