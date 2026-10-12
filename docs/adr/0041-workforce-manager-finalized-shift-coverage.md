---
title: Manager-finalized shift coverage remains distinct from staff availability
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder decision PAP-485
---

# ADR 0041: Manager-finalized shift coverage remains distinct from staff availability

- Status: Accepted
- Date: 2026-10-12
- Authority: Founder / PAP-485

## Context

Workforce already separates Staff availability from final ShiftAssignment truth. Staff intentionally registers willingness at whole-ShiftTemplate granularity. Operations now needs Managers to finalize the actual working window without forcing Staff to submit fragmented availability and without creating a second scheduler, Space assignment authority, or timekeeping truth.

Teacher/Teaching Assistant responsibility can also be anchored to canonical RunningClass/Session obligations. The finalized working window therefore needs to express three operational decisions while preserving Session/RunningClass and ShiftTemplate ownership.

## Decision

`StaffAvailabilitySubmission` remains unchanged: each availability item is only `(work_date, shift_template_id)` and represents willingness for the full canonical shift.

`StaffShiftAssignment` gains immutable finalized coverage truth:

- `FULL_SHIFT`: effective start/end are the selected ShiftTemplate bounds.
- `CLASSROOM_TIME`: effective start/end are deterministically derived from all eligible assigned classroom obligations for the exact Staff, Center, work date and Shift. The persisted range is earliest Session start through latest Session end and retains Session/RunningClass provenance.
- `CUSTOM_RANGE`: a Manager explicitly chooses one contiguous start/end range fully contained inside the selected ShiftTemplate. Teacher/TA custom ranges must contain every assigned classroom obligation; Front Desk custom ranges need only satisfy Shift bounds.

The Manager decision persists `coverage_mode`, effective local bounds and derivation/decision provenance. Coverage is immutable on an assignment. Corrections continue to cancel the old assignment and create a replacement rather than editing historical coverage in place.

The pre-existing `time_basis=TEACHING_SESSIONS` contract remains compatibility-only. Historical/legacy teaching-session assignments continue their existing dynamic projection and reconciliation behavior. New explicit coverage decisions do not reinterpret old records.

Workforce Timekeeping and Duty consumers read the finalized effective work projection; they do not become coverage writers. Session/RunningClass remain canonical classroom responsibility sources, and Session Space remains canonical Space truth.

## Rationale

This keeps one simple Staff commitment surface while giving Managers operational precision. Persisting a finalized range prevents later Session drift from silently rewriting a Manager-approved work period, while provenance preserves explainability. Cancellation-plus-replacement keeps history trustworthy and avoids an additional temporal versioning model.

## Alternatives considered

- Let Staff submit arbitrary availability fragments: rejected because it conflates willingness with final assignment and makes registration materially more complex.
- Store only a free-form Manager time range: rejected because Classroom Time would lose deterministic derivation/provenance and could clip required classes.
- Derive all coverage dynamically forever: rejected because a finalized Manager decision could drift after later classroom changes.
- Add a second schedule/coverage table: rejected because ShiftAssignment is already the canonical final operational fact.

## Consequences

BO Workforce Planning becomes a dual-surface consumer/editor: Manager sees Full Shift / Classroom Time / Custom Range. TOS Staff availability remains full-shift, while post-finalization schedule/duty surfaces may display the effective assigned range.

Any future coverage correction must create a replacement assignment. No Staff-facing custom availability control is authorized by this ADR.

## Invariants

- Availability and final assignment remain distinct canonical facts.
- Staff cannot author `coverage_mode` or effective assignment bounds.
- Custom coverage is one contiguous range inside ShiftTemplate bounds.
- Teacher/TA custom coverage contains every assigned classroom obligation.
- Classroom coverage fails closed if canonical obligations are missing, cancelled, cross-Center/date, ambiguous, or outside the Shift.
- No `StaffSpaceAssignment`, generic DutySession/task authority, parallel scheduler, or second completion authority is introduced.
- Historical assignment/timekeeping/duty evidence is never rewritten by later coverage correction.

## Migration / rollout

Migration `0107_workforce_shift_assignment_coverage.sql` adds coverage columns and decision guards. Existing `TEACHING_SESSIONS` rows are tagged `CLASSROOM_TIME` but retain null persisted effective bounds so the legacy effective-work resolver continues its prior dynamic semantics. Existing ShiftTemplate rows retain full-shift semantics. New writes materialize finalized bounds and provenance.

PAP-467 owns later shared-environment migration/Production E2E. This DEV slice does not deploy or migrate shared D1.

## Supersedes / superseded by

Extends ADR 0027. It does not supersede ShiftAssignment ownership or cancellation-plus-replacement semantics.
