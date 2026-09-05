# WFM-DUTY — Staff Duty Lifecycle

Status: F0 LOCAL_INTEGRATED · F1 READY_FOR_IMPLEMENTATION

## Boundary

WFM-DUTY orchestrates duties around the canonical WFM-TIME `TimekeepingSession`; it does not create a second duty/timekeeping session or write CHECK_IN/CHECK_OUT.

## Lifecycle

**CHECK_IN — Know & Acknowledge**
- show today's/shift's work briefing, assignment, role, notices, exceptions;
- require acknowledgement when policy says blocking;
- occurs before TimekeepingSession creation.

**TIMED_MILESTONE — Do & Submit on time**
- obligations can have `requiredAt`, `dueAt`, `blockingAt` and optional named milestone;
- Attendance, Classroom Diary, readiness/evidence, incident handoff can become due during the shift;
- unfinished timed duties carry forward to checkout.

**CHECK_OUT — Prove & Close**
- verify closeout-specific work submission, cleanup evidence, handoff;
- also surface/block unresolved timed duties from the same open TimekeepingSession.

Classroom Diary remains Learning-owned and is not inherently a checkout task.

## F0

Pure/read-only evaluator only. ADVISORY surfaces issues; ENFORCED fails closed for due blockers or ambiguous state. No migration, UI, scheduler, source adapter, Timekeeping wiring, deploy, or production behavior.

## F1

F1 adds source adapters plus the staff duty timeline/checklist, immutable briefing acknowledgement, and bounded checkout-exception orchestration. If checkout duties remain unresolved, staff must provide a reason and a separately authorized Manager must freshly authenticate to approve the exception; the unresolved duties remain unresolved and auditable.

WFM-TIME/F1-CENTER-NETWORK is a composed dependency for CHECK_IN/CHECK_OUT physical-presence verification. Presence is not a Duty obligation and WFM-DUTY never owns raw IP, QR, SSID, or presence proof. TIMED_MILESTONE duties remain independent of Center presence.

## Next

Implement F1 under runtime handoff v2. F2 may activate Center-scoped enforcement and timed reminder/escalation policy, with WFM-TIME remaining the actual CHECK_IN/CHECK_OUT mutation authority.
