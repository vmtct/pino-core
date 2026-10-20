# PAP-798 — FC1 handoff: Durable Classroom Roster Inclusion & Authenticated Day Read

Date: 2026-10-19 ICT. Parent: PAP-727 (Learning). Founder-approved TOS V18b remains the UI authority.
**DEV branch (isolated i5):** `prep/pap-798-classroom-roster-inclusion`.
**Stack base:** PAP-797 `prep/pap-797-sessionfree-classroom`, currently PR #1754; stacked PR must be merged only after PAP-797 is accepted/rebased. FC1 exclusively merges via PAP-512.

## Source deliverables

- `migrations/0123_classroom_roster_inclusions.sql`: append-only roster inclusions, unique RunningClass×localDate×Student, separate idempotency key uniqueness, validated Center/ACTIVE class/learner/date/calendar status with DB triggers, immutable UPDATE/DELETE. No Session FK and no replacement Session ledger.
- `src/modules/participation/application/classroom-roster-inclusion-service.ts`: authenticated actor context supplied by transport; atomic add and audit only on first inclusion. Exact replay of same Idempotency-Key returns same inclusion; reused key changed request conflicts; different key same natural identity returns same inclusion, with no second audit. List is read from D1, visible across staff devices. Do not create Attendance/Visit/Diary/Subscription or consume service units.
- `src/modules/participation/application/session-free-classroom-today-service.ts`: keep membership-based `expectedRoster` separate from persisted `manualRosterInclusions`, expose merged unique visible `roster` with planned/manually-added flags. Planned roster conflict attribution remains explicit; an extra manual addition is not a second billable entitlement.
- `src/transport/tos/day-of-learning-transport.ts`: GET `classroom/day` resource-scoped by Center/Path/RunningClass, with active staff proof; POST `classroom/roster-inclusions` with `session.evidence.submit` on canonical class's actual Center+Path, not caller claims. Reuse existing TOS auth and request idempotency SHA-256 binding.
- `test/session-free-classroom-roster-inclusion.test.ts`: Workers/D1 integration and TOS authorized transport tests; prior PAP-797 and existing TOS transport regression tests still run.

## Acceptance and limitations

Included: cross-staff read-after-write, immutable audit receipt, duplicate/race/idempotency safety, staff actor spoof resistance, Center/Path scoped ACL, calendar exclusion/inactive student reject, no artificial Session, no attendance/diary/billing side effects.

**Limitations, explicit not-ready:**
- Recurring projected RunningClass local date only. Staff additions on rescheduled, ad-hoc, off-weekday, multiple physical same-day occurrences require a separate canonical teachingContextKey discriminator and transport flow. This slice *fails closed* for nonprojected occurrence; no fake Session.
- Subscription/Enrollment expected roster derives from PAP-797, and legacy Booking/Occurrence Swap remain Session-FK dependent. The day projection intentionally carries the incomplete-coverage diagnostic.
- No TOS React UI hydration yet; PAP-728 must use these Core endpoints and approved V18b.
- No PAP-724 Diary Mission/Draft/CLOSE or PAP-626 usage policy.
- No global Session FK retire/migration in Workforce/Attendance/Open Studio/Duty/Piano/Service Unit.
- No real production authorization smoke before FC1 merge, no staging or Production D1 migration.

## Handoff/merge instructions

1. FC1 must verify PAP-797 PR #1754 merge result before processing PAP-798 stacked PR. Once #1754 merges into main, rebase this branch and retarget PR to main. Verify potential `0123` migration index collision with concurrent FC1 migrations; adjust only after reconcile, not by ignoring conflict.
2. Re-run exact head workers Vitest/TypeScript/ESLint/SQL portability/PR CI and inspect source auth tests. PR creation or green local tests do NOT mark merged.
3. Follow PAP-512 one-executor governance. Status may reach Review here only; no merge, staging deployment, Production write or PAP-512 queue edit authorized in this conversation.
