---
title: Station Shift lifecycle M2 (PAP-3177)
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-duty-lifecycle
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-944 M2, 2026-12-30; PAP-3177 under PAP-461
parent_spec: docs/features/approved/workforce-staff-duty-lifecycle.md
---

# PAP-3177 Station Shift lifecycle and checklist

## Scope and acceptance

A station shift is the operational shift at a Center, not a personal timekeeping
session or a class opening. Its identity is the canonical Center, ShiftTemplate
and Center-local work date. No state is inferred from staff clock-in or handoff.
A confirmed open persists PENDING_OPEN -> OPEN; a confirmed close persists
OPEN -> CLOSED. No implicit transitions, reopen, deletion or cross-shift edits.

TOS uses its existing persistent header action and compact checklist drawer.
HO configures and assigns versioned checklists to ShiftTemplates. No new TOS
module and no separate BO station checklist editor. HO native design review is
separate from this Core domain slice. The opening snapshot fixes both phase
checklists for the lifetime of the station shift.

Opening: all due classes opened, assigned staff checked in, uniform confirmed.
Closing: all in-scope classes closed, learners checked out, other assigned
staff checked out (current Shift Leader clocks out last). System facts cannot
be manually overridden. Future due classes are excluded from the opening
projection; unrelated next-shift staff, classes and learners are excluded from
this shift. A missing, malformed or ambiguous source is not an empty roster.
A proven complete empty eligible set is valid; absent completeness is not.

## Platform foundations

F1: WFM-DUTY owns station state, typed checklist snapshots and transition
receipts. Scheduling owns ShiftTemplate, assignment and leader responsibility;
Timekeeping owns personal attendance; Delivery owns class occurrences/evidence;
Participation owns visits. Use owner-domain bounded projections, not alternate
business writers. No ambiguous interval-only learner attribution.

F2: Staff trust zone, authorized Center scope, exact active responsibility,
matching active assignment and open personal TimekeepingSession; no generic
staff title, Founder impersonation or client facts. Configuration is an
authorized HO control-plane operation. The pure rule layer receives trusted
actor evidence from the authorization/ownership service, not HTTP input.
Actual ACL registration and enforcement are prerequisites for exposing routes.

F3: trusted Core instant, Center-local work date and actual assignment scope.
OPEN and CLOSED receipts record actor and occurredAt; no automatic force-close.
Changes to configuration after opening do not alter the active snapshot.

F4: use versioned configuration with CAS; atomic state+receipt+audit command,
unique scope key, expected state version, idempotency key and same-payload
replay. Recheck source completeness/freshness and role within the guarded
transaction/commit. Reject stale responses. Pure transition planning alone
does not guarantee persistence or concurrency.

F5: immutable actor/user/staff/session/responsibility refs, scope, config
version, phase, observed source aggregate counts and manual item IDs; no PII
or source business payload copies. Atomic mutation and audit. Exact same
operation replay must not create a second event.

F6: invariant: transitions, ownership and source fact checks. Policy:
versioned typed station checklist assignments, using existing governed
configuration/version history pattern; no seed or implicit fallback when
configuration unavailable. Operational decision: leader's confirming
attestation. Deployment config: no new deployment settings needed by domain.

F7: stable phase/state/config/checklist and source-unavailable errors; expose
specific pending conditions without source PII. Fail closed on uncertainty.
No synthetic fixture outside isolated QA.

## Implementation boundary

S1: typed pure rule/transition contract and tests. It is not a live endpoint.
S2: resolve source projections with exact ownership; design persistence,
atomic audit/replay, ACL and API registry contracts. In particular, learner
visit attribution must be proven and ambiguous overlap denied; do not guess.
S3: HO native configuration review and TOS integration; synthetic QA E2E.
No migration or release in S1; no claim of operational runtime readiness.
## Canonical shift ownership and S2 source contracts

The Founder confirmation of 2026-12-30 uses the existing HO ShiftTemplate,
not a new shift definition. Each station shift is keyed by Center,
ShiftTemplate and Center-local WorkDate. Overlapping shifts do not share
learner checkout requirements: a learner proven to belong to a different
shift does not hold this shift open. An unresolved currently OPEN visit is
an ambiguity, not proof of checkout or proof of the other shift.

Positive learner evidence uses the visit's confirmed registration and actual
session/RunningClass in preference to scheduled enrollment. Otherwise,
the active learner's effective recurring placement is resolved via canonical
Delivery occurrence, then the Workforce class responsibility and exact
ShiftTemplate coverage. Multiple classes in one shift may resolve one visit.
Competing shifts, absent ownership and incomplete reads fail closed; the
clock alone never picks a shift. A regular placement outside the attributed
shift's window is not enough evidence. Unknown visits already checked out
do not block the shift. The read projection is bounded and does not silently
truncate live learners. Prior-date open visits are considered.

Source observations read actual Delivery opening/closing receipts, effective
running-class occurrences, Workforce shift assignments and timekeeping
sessions. An overlapping unassigned class is ambiguous; a class with a
unique covering shift remains required even if no staff responsibility was
assigned. Closing excludes the current active leader only; unscheduled
open staff sessions require resolution rather than a guessed shift.

Config versions are append-only under the canonical ShiftTemplate identity;
a station OPEN fixes its configuration revision for both phases. State is
derived from the immutable OPEN/CLOSE transition receipts; never infer state
from personal timekeeping. A transition must identify the exact session,
responsibility, actor and audit event, use expected state/config revisions,
and record the request fingerprint for replay. Source fact completeness and
freshness must also be rechecked in the same guarded transaction.

Read-side and schema qualification are distinct from live command admission.
The preliminary source projection is not an immutable visit-to-shift binding:
a changed roster/registration can require reconciliation. The command lane
must resolve/persist attribution evidence where necessary and guard source
changes atomically before exposing any write endpoint. No backfill of
uncertain historical records, no production/real learner mutation and no
new UI without the applicable gates.

### Atomic command contract

The internal command reconstructs state, checklist revision and operational
facts from the server in a request-local read set. The read set is sealed and
re-evaluated inside the same database batch as the audit and transition. An
empty result is checked for newly appearing rows; changes in row values or
multiplicity cause a SQL failure and rollback of all writes. Evidence rows
remain request-local, never in the receipt or generic audit. A bounded read set
or an expired observation fails closed; no unguarded retry is permitted.
An open visit with a timestamp later than the current command observation is
not silently omitted; the observation is unavailable until refreshed.

Idempotency is actor-scoped and uses a hashed caller token and canonical
request fingerprint. Same request returns the exact receipt; different input
under the same token is a conflict. A replay still requires current valid self
leader context. The internal candidate denies support impersonation and
verifies the exact active staff, assignment, leader responsibility and personal
session. This is defense in depth, not a substitute for feature-owned ACL.

Before external API admission, qualify the read-set bounds on operational
Center sizes and actual D1, persist/reconcile stable learner ownership where
necessary, and admit the exact feature ACL and its runtime route contracts.
HO checklist configuration remains a separately gated native surface.
