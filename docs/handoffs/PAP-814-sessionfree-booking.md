# PAP-814 — FC1 handoff: Session-free Classroom Booking REQUESTED intake

Date: 2026-10-20 ICT. Parent: PAP-727.
Founder authority: Classroom V18b UI approved; Session globally retired target; actual lesson and consumption evidence is per-Path Classroom Diary (PAP-724/PAP-626).
Scope: REQUESTED-only Booking intake. Does not admit/confirm a seat, change forecast roster, charge, attend, or create Session.
Repository: vmtct/pino-core.
FC1 replay base: GitHub main b441256338ca66b9d6b469ae6070191ce4c03733 (PAP-798, PAP-723, PAP-804, PAP-800 merged).
FC1 replay branch: fc1/pap814-booking-main-replay (original DEV branch prep/pap-814-sessionfree-booking-intake preserved).
FC1 i5 worktree: D:\pino-worktrees\fc1-pap814-booking-main-replay.
Authority: External conversation DEV/Review/handoff only; FC1 exclusively merges via PAP-512.

## Source

1. Migration migrations/0125_sessionfree_classroom_booking_requests.sql: immutable booking request; unique student × target RunningClass × target local date while REQUESTED; hashed idempotency and request fingerprint, staff actor/time/reason, swap source/target class+date. Triggers validate active class/space/student, Center, weekday, Calendar exclusions and same Path for swaps. Append-only UPDATE/DELETE guard. No Session FK, no fake materialized Session.
2. Service src/modules/participation/application/session-free-booking-request-service.ts: request(), list(); OccurrenceResolver for target and swap source; staff actor from authenticated Core principal; D1AtomicWriter with audit only for successful new INSERT, exact idempotent replay, conflicting request 409. Status always REQUESTED. Basis MAKE_UP, PAID_EXTRA, OCCURRENCE_SWAP, AUTHORIZED_EXCEPTION. Cross-Path swaps denied.
3. API src/transport/tos/day-of-learning-transport.ts: POST classroom/booking-requests, GET classroom/booking-requests scoped by target Center/RunningClass/date; POST uses session.evidence.submit, GET session.roster.view, with target resource looked up from Core and client actor ignored. Legacy permission names do not imply Session materialization.
4. Tests test/session-free-classroom-booking-request.test.ts: Workers D1 and scoped TOS auth, cross-staff readback, retries, conflicting idempotency, concurrent same-student submissions, swap source/target, holidays, inactive learner, Center/Path restrictions, no Session/Attendance/Visit/Diary/Service Unit side effects, immutability.

## Required additional work before production

- Booking REQUESTED is not confirmed seat, expected roster, actual Attendance, Diary or purchased unit consumption. Never treat its presence as admission/charge.
- Confirm/admit capacity rules and manager approval, rejection/cancellation or supersession, integration into roster only after confirmation, and UI in BO/TOS are OUT of this slice and need explicit Founder policy.
- Session-bound legacy bookings table and APIs remain in code. Publish the new path only after separate verified legacy writer cutover/retirement so the product never maintains two competing Booking authorities.
- Ad-hoc/moved/double same-day lesson needs unique exception business identity. This service rejects unprojected dates rather than inventing Sessions.
- PAP-724 Diary Core, PAP-728 V18b UI, PAP-626 service-unit policy untouched.
- FC1 resolved migration collision with PAP-804 by renumbering Booking migration to 0125; schema contract epoch advanced 70 -> 71.
- FC1 replay is merge-only under PAP-512. No Production/Staging D1 mutation or release authorized.

## FC1 checklist

Verify exact PR branch head/base and CI; rerun D1 Workers Vitest + TypeScript + ESLint + remote D1 migration portability at exact SHA; inspect source-backed auth and DB triggers; decide Booking cutover and Capacity/Confirm backlog; merge only through FC1 under PAP-512.
