---
title: Participation Attendance Visit and Classroom Diary
feature_id: participation-attendance-visit-diary
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved greenfield participation basis, Registration, Booking, Attendance, Student Visit, and Classroom Diary contract
surfaces: pino-core, pino-team-os, piner, pino-web
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md
code_modules:
---

# Participation Attendance Visit and Classroom Diary

## Intent

Define why a learner may participate, what commercially/capacity-wise follows, what delivery actually occurred, and what physical/learning record must exist without collapsing those facts into Booking or Attendance status.

Doctrine:

> Participation basis explains why; Attendance records delivery truth; Visit records physical presence; Classroom Diary records accountable learning delivery.

## Boundary

This feature owns pre-canonical Registration participation, discretionary Booking, participation-basis decisions, canonical Attendance, Student Visit, Classroom Diary obligation where the Session is qualifying learning delivery, accountable Learning Owner linkage for those learning Sessions, and first qualifying Attendance promotion orchestration. Existing `HOUSE_PATH` promotion resolves Student/Guardian/Free House Membership; a separately approved `OPEN_STUDIO_DISCOVERY` Session may use the bounded shared-child promotion branch below without creating House product state.

It does not own Parent authentication, Subscription/Service Unit ledger, recurring Enrollment, occurrence projection/Session lifecycle, Open Studio Pass issuance, Journey progression, Workforce timekeeping, payment/refund accounting, or Policy Center persistence.

## Registration and identity promotion

- `Registration` is one intended participant's pre-canonical intake boundary.
- Public intake stores birth year/month, nullable day, and precision without fabricating day `01`.
- A Registration may originate publicly, from an authenticated Parent for a sibling/guest, from Bring-a-Friend sponsorship, or another approved campaign/operational lane.
- Authenticated origin does not make the intended participant an existing authorized Student and must not fake the current Student identity.
- Confirmation or check-in does not create Student, Guardian, House Membership, or Attendance.
- For `HOUSE_PATH`, the first qualifying attended learning Session may atomically resolve/create Student Profile, establish the Guardian relationship, and create Free House Membership under the commercial-spine contract.
- For a separately approved `OPEN_STUDIO_DISCOVERY` Session, first `PRESENT` may atomically resolve/create the shared Student Profile, establish/reuse the active Guardian relationship, link the source Registration, open/reuse the Center Visit, and create `EXPLORE` Participation + canonical Attendance. It MUST NOT create House Membership, Subscription/Enrollment, Service Unit, Classroom Diary, Session Learning Owner, Toppi Enrollment/LevelPackage, or Toppi-native Attendance.
- Promotion branch is derived server-side from persisted Delivery Session context; clients cannot select `HOUSE_PATH` vs `OPEN_STUDIO_DISCOVERY`.
- No-show/non-participation does not promote identity or Membership. No automatic Trial is created.

## Participation basis and access decision

Every qualifying Session participation resolves a narrow basis rather than one universal participation entity. Initial basis values:

- `RECURRING`;
- `EXPLORE`;
- `MAKE_UP`;
- `PAID_EXTRA`;
- `CAMPAIGN_EVENT`;
- `AUTHORIZED_EXCEPTION`;
- `OCCURRENCE_SWAP`;
- `ADVANCE_UNIT`;
- `RENEWAL_GRACE`.

The access decision must explain and snapshot enough provenance for:

1. identity — canonical Student or pre-canonical Registration/intended participant;
2. participation basis — why this occurrence is allowed;
3. commercial/policy consequence — unit consume/settlement, extra purchase, Pass use, grant, or no commercial movement;
4. capacity consequence — recurring seat, temporary occurrence space, hard-capacity admission, or no seat effect.

This explanation is authoritative domain evidence, not a frontend label or generic JSON escape hatch. Technical readiness may choose bounded entities/records but must not create a God Entity owning identity, commercial, capacity, Attendance, and Visit lifecycles.

## Booking

`Booking` is a policy-bound one-occurrence discretionary reservation outside recurring Enrollment baseline.

- Regular enrolled Premium learning uses `RECURRING` participation and does not require Booking.
- Booking may support Open Studio, make-up, paid extra, campaign/event, exception, swap, advance, Grace, or other approved discretionary bases.
- Booking confirmation is not Attendance and does not itself settle delivery truth.
- Booking lifecycle must preserve request/confirmation/rejection/cancellation/expiry provenance as required by its owning flow, but attended/no-show is not Booking's attendance authority.
- One-occurrence capacity protection uses the delivery capacity contract; it never takes ownership of a recurring Enrollment seat.

## Attendance

`Attendance` is canonical actual Session delivery truth.

- Minimal states are exactly `PRESENT` and `ABSENT`.
- At most one canonical Attendance exists for one Student x Session.
- Attendance does not encode make-up, swap, free, paid, Open Studio, campaign, Grace, or product depth.
- Participation basis and access decision carry those reasons/consequences.
- For a qualifying regular Premium occurrence, PRESENT and ABSENT each cause exactly one normal `CONSUME -1` movement unless an approved Pause/PINO non-delivery rule makes the occurrence non-consuming.
- A cancelled Session normally has no Attendance; interruption/recovery handling must preserve the actual delivered facts explicitly.

## Student Visit

### PAP-738 BO ledger amendment (2026-10-18)

Live PAP-738 and PAP-512 record Founder prototype approval and bounded implementation authority. This extends `PLT-PARTICIPATION` / `participation-attendance-visit-diary`; it does not introduce another domain store. The registered runtime handoff below includes the BO contract. Local verification of this amendment is pending; existing feature delivery labels describe the earlier runtime, not PAP-738 staging readiness.

- F1: Participation owns Visit state; Identity and Center remain canonical identity owners. BO composes a bounded read projection only; no migrations or data rewrite.
- F2: dedicated `student.visit.view` and `student.visit.manage`, BO, GLOBAL/CENTER only, plus `team.bo.access` evaluated against the selected Center. Every detail/mutation matches the stored Visit Center before returning facts. TOS permission alone grants nothing in BO. No automatic custom-role enrollment; existing append-only permission identity provisioning and explicit role administration apply.
- F3: OPEN/CLOSED derives from checkout; canonical UTC instants, explicit query range, Center timezone in responses. Corrections preserve identity and open/closed state. Summary counts describe matched facts; no invented overdue policy.
- F4: bounded stable pagination; atomic Visit + audit + command receipt, actor/Center/action-bound replay, expected version and same-ID checkout. Failed CAS aborts the batch rather than appending ghost audit. No migrations.
- F5: existing Visit audit retains before/after timestamps and reason; BO source is explicit. Missing historical actor/source facts remain null/unknown. No audit rewriting.
- F6: identity, scope, version, lifecycle and replay are INVARIANT; checkout/correction are OPERATIONAL_DECISION; no new POLICY or DEPLOYMENT_CONFIG.
- F7: 400 invalid input, 403 permission/scope denial, 404 absent/out-of-Center Visit, 409 stale/duplicate, and bounded dependency failure. Manual check-in is explicitly NOT_READY until an approved selected-student Center proof is available; no unaudited fallback.

`StudentVisit` is one physical Center-presence interval for the canonical shared StudentProfile; Visit by itself does not establish House Membership or paid-learning state:

`CHECKED_IN -> CHECKED_OUT`

- One Visit may contain zero, one, or multiple Session participations.
- Check-in does not create Attendance.
- Attendance may exist only from trusted Session participation workflow, not merely from Visit overlap.
- Visit may support operational/safety presence needs but does not replace Workforce timekeeping or learner Attendance.
- Exceptional correction preserves original timing/provenance rather than silently rewriting presence history.

## Classroom Diary and Learning Owner

- Every qualifying `HOUSE_PATH` learning participation, regardless of Free/Premium/Specialty, Pass, payment, campaign, or exception source, produces one canonical Attendance and one Classroom Diary obligation/record.
- `OPEN_STUDIO_DISCOVERY` is explicitly a discovery participation context, not canonical House or Toppi learning-delivery evidence. It produces canonical Participation/Attendance but no Classroom Diary and no Session Learning Owner. The shared Syllabus version remains bounded acquisition/program provenance only.
- Each qualifying `HOUSE_PATH` learning Session has exactly one accountable Learning Owner for diary completion and learning-delivery accountability.
- Learning Owner is a canonical Workforce StaffMember relationship, not a job-title authorization shortcut.
- Classroom Diary records the bounded learner/session delivery account required by the learning domain. It is not raw audit, Workforce timekeeping, generalized notes, Journey mastery, or unrestricted child data.
- Diary completion/correction must retain author, accountable owner, Session/Student, occurrence time, record time, version/reason, and visibility classification.

## Access and trust

### Public and authenticated Parent

- Public Registration exposes only bounded intake and status contracts.
- Parent/member operations require member authentication and Guardian authorization for an existing Student; sibling/guest lanes remain Registration/pre-canonical.
- Parent-facing Attendance/Visit/Diary views expose only intentionally approved learner-safe projections. Staff notes, audit payloads, unrelated participant/occupancy, and internal commercial reasoning remain private.

### Staff/internal

- Booking/Registration decisions, check-in/out, Attendance submission/correction, Learning Owner assignment, and Diary submission/correction require Access Control Permission + Scope + Context.
- `session.attendance.submit` remains separate from Booking confirmation.
- Privileged corrections require a separate permission and reason; role/job title never authorizes directly.
- Learning Owner accountability does not automatically grant every mutation permission.

Exact authority uses `session.participation.manage` for Registration/Booking/Participation decisions, existing `session.attendance.submit` for reasoned Attendance submission/correction, `student.arrival.manage` for Visit actions, existing `session.evidence.submit` for reasoned Diary submission/correction, `session.roster.view` for bounded rosters, and `student.profile.view` for learner context. Each uses canonical scope/context and denies by default.

## Lifecycle and time

- Registration and Booking retain their distinct lifecycle timestamps and source provenance.
- Participation/access decision binds to a specific Session/occurrence, effective Policy/version, capacity decision, and commercial consequence.
- Attendance has Session occurrence time and record/correction time.
- Visit has actual check-in/check-out times and record/correction provenance.
- Diary has delivery Session context, authored/completed/corrected times, and version lineage.
- Center/House local time governs operational date while canonical timestamps remain unambiguous.
- Historical Attendance, Visit, and Diary are not silently deleted because a Booking, Subscription, Membership, or relationship later ends.

## Mutation safety and concurrency

Implementation must guarantee:

- idempotent Registration/Booking/Attendance/Visit/Diary commands;
- one Attendance per Student x Session;
- one active physical Visit per Student/House unless an explicit technical rule safely handles overlap;
- exactly one normal commercial settlement for one qualifying participation source;
- final hard-capacity admission and discretionary hold/confirmation are database-authoritative;
- no current-Student mutation through a sibling/guest Registration;
- promotion is mode-safe and atomic: `HOUSE_PATH` creates/reuses Student/Guardian/Free House Membership, while `OPEN_STUDIO_DISCOVERY` creates/reuses Student/Guardian only and can never create House Membership;
- check-in cannot implicitly create Attendance;
- every qualifying `HOUSE_PATH` learning participation creates/enforces the Diary obligation without duplicating retries; discovery participation must never fabricate one;
- correction appends/version-controls history and audit rather than erasing truth.

Generic command receipts remain shared infrastructure. The legacy `command_receipt_registration_state` trigger must be removed/replaced before legacy Registration persistence is retired.

## Audit and provenance

Material events include Registration submission/decision/cancellation, Booking request/decision/cancellation, participation access decision where required, check-in/out/correction, Attendance submission/correction, identity/Membership promotion, Learning Owner assignment/change, Diary completion/correction, and exceptional authorization.

Audit records actor/system source, Student or Registration, Session, participation basis, commercial/capacity consequence references, policy/version, occurrence and record time, reason, prior/resulting state, and correlation ID. PII is minimized. Existing audit history may preserve opaque erased mock learner IDs.

## Policy and configuration classification

### `INVARIANT`

- Registration is pre-canonical; Booking is discretionary occurrence participation;
- regular Premium does not require Booking;
- Attendance is exactly PRESENT/ABSENT and unique per Student x Session;
- confirmation/check-in is not Attendance;
- Visit and Attendance are separate;
- every qualifying `HOUSE_PATH` learning participation gets Attendance and Classroom Diary; `OPEN_STUDIO_DISCOVERY` gets Attendance with no Diary;
- one accountable Learning Owner per qualifying `HOUSE_PATH` learning Session; discovery has none;
- no automatic Trial.

### `POLICY`

- qualifying learning participation/promotion criteria;
- which discretionary participation bases are eligible in a context;
- cancellation/absence/commercial settlement rules where not invariant;
- Visit operational tolerances;
- Diary deadlines, required bounded fields, and learner-facing visibility;
- authorized exception constraints.

Owning participation/learning domains define payload validation, composition, effective-time resolution, and runtime effects supplied through Policy Center.

### `OPERATIONAL_DECISION`

Registration/Booking decision, check-in/out, Attendance submission/correction, Learning Owner assignment, Diary completion/correction, and authorized exception within Policy.

### `DEPLOYMENT_CONFIG`

Bindings, endpoints, secrets, logging destinations, and environment identity. Attendance/Visit/Diary policy does not belong in environment variables.

## Errors and observability

Stable failures include authentication/guardian denial, staff permission/scope denial, participant identity mismatch, invalid lifecycle transition, duplicate Attendance, Visit overlap/not-open, Session not eligible, hard capacity blocked, basis not eligible, commercial settlement conflict, stale correction, promotion conflict, Diary obligation/owner missing, policy unavailable, and dependency unavailable.

Correlation traces the intake/participation/Session/commercial/Attendance/Visit/Diary chain without logging unnecessary child contact/profile data. Public/member errors are bounded; operational details remain protected. Partial dependency failure must not fabricate Attendance, membership promotion, unit settlement, or Diary completion.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Core owns Registration, Booking, participation-decision evidence, Attendance, Visit, and Diary; Student, Parent User, Session, commercial movements, capacity, StaffMember, Journey, and Policy remain owning-domain references.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Public, Parent/member, staff, and Founder/policy contracts are separated; sibling/guest identity and learner-safe Diary visibility are explicit. Exact permissions/surfaces/scopes are materialized in the shared plan and handoff.

### F3. Lifecycle and Time

COMPLETE. Intake/reservation, participation decision, Session occurrence, Attendance, Visit interval, Diary history, promotion, and correction times/lifecycles remain distinct.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE at product-contract level. Unique Attendance, Visit overlap, final capacity, settlement, promotion, Diary obligation, retry, and correction invariants require protected transactions.

### F5. Audit and Change Provenance

COMPLETE. Material participation, presence, delivery, promotion, accountability, and correction actions retain bounded actor/source/time/reason/policy provenance.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Stable semantic invariants, domain-owned Policy, staff operational decisions, and deployment config are separated.

### F7. Errors, Observability, and Operational Failure

COMPLETE at product-contract level. Stable failure families, correlation, privacy/redaction, protected diagnostics, and no-fabrication behavior are defined.

## Acceptance criteria

- sibling/guest participation uses Registration and never fakes the current Student;
- regular Premium uses recurring participation without Booking;
- discretionary Booking remains separate from Attendance;
- access decisions explain identity, basis, commercial consequence, and capacity consequence;
- Attendance is PRESENT/ABSENT and unique per Student x Session;
- check-in/out creates Visit truth but not Attendance;
- qualifying `HOUSE_PATH` learning participation produces Attendance and Classroom Diary; bounded `OPEN_STUDIO_DISCOVERY` produces Attendance with no Diary;
- exactly one Learning Owner is accountable per qualifying `HOUSE_PATH` learning Session; discovery has none;
- qualifying first Attendance atomically follows persisted Session context: House promotion may create Free House Membership, discovery promotion must not; neither creates Trial;
- retries/concurrency cannot duplicate attendance, settlement, promotion, or diary obligations.

## Non-goals

- detailed Subscription/Service Unit implementation;
- recurrence/materialization/capacity schema;
- Journey progression or assessment semantics;
- Open Studio Pass eligibility;
- Workforce shift/timekeeping redesign;
- final Diary content design or UI;
- runtime migration.

## Supersession and greenfield authority

This target supersedes conflicting behavior in `member-session-access`, `registration-attendance-current`, and relevant Booking/Attendance semantics in `membership-access-booking-current`, including regular Premium participation through Booking and Booking attended/no-show as Attendance authority.

Current learner/delivery rows are disposable in the later approved rebase. Audit/platform and generic command receipt infrastructure remain preserved; the known registration-specific receipt trigger requires schema decoupling.

## Technical readiness

`LOCAL_INTEGRATED`. Core now implements the registered handoff's bounded Registration, Booking, Participation, Attendance, Visit, first-attendance promotion, Learning Owner and Classroom Diary contracts, including correction history, commercial/capacity settlement, permissions, atomicity/idempotency, audit, transports, and tests. Team UI, remote migration execution, staging, and production remain separate release work.

## Technical materialization amendments

- Registration sources are at least `PUBLIC_ACQUISITION | BRING_A_FRIEND | SIBLING | STAFF_INTAKE | CAMPAIGN` and retain target Session, arrival time, lifecycle, capacity reservation, sponsor where relevant, and resolved Student provenance.
- Booking basis is bounded to `EXPLORE | MAKE_UP | PAID_EXTRA | CAMPAIGN_EVENT | AUTHORIZED_EXCEPTION | OCCURRENCE_SWAP | ADVANCE_UNIT`; attended/no-show never becomes Booking status authority.
- `SessionParticipation` basis is `RECURRING | EXPLORE | MAKE_UP | PAID_EXTRA | CAMPAIGN_EVENT | AUTHORIZED_EXCEPTION | OCCURRENCE_SWAP | ADVANCE_UNIT | RENEWAL_GRACE`. Expected recurring rosters derive from Enrollment and are not pre-materialized.
- Attendance is exactly `PRESENT | ABSENT` with optional late/left-early/note and uniqueness by Student/Session.
- At most one Visit is open per Student/Center; one Visit may span multiple Sessions and check-in creates no Attendance.
- Every PRESENT qualifying `HOUSE_PATH` learning participation creates one Diary obligation/record; ABSENT creates no fabricated narrative. One accountable Learning Owner exists per qualifying House learning Session. Core now materializes that authority in `session_learning_owners`; Diary writes derive the canonical owner from Session, while caller-supplied `learningOwnerStaffId` is compatibility evidence only and cannot choose ownership. `OPEN_STUDIO_DISCOVERY` is excluded from Learning Owner/Diary materialization.
- First qualifying Registration Attendance is a server-resolved union. House mode atomically resolves identity, Student, Guardian, Participation, Attendance, Membership, Visit, and Diary obligation. Discovery mode atomically resolves identity, Student, Guardian, Registration linkage, Visit, `EXPLORE` Participation, and Attendance only; result/replay returns `houseMembershipId=null` and `diaryId=null`.

## Related implementation authority

- `docs/features/approved/participation-attendance-visit-diary-runtime-handoff-v1.md`
- `docs/features/approved/learner-delivery-greenfield-technical-readiness-plan-v1.md`
