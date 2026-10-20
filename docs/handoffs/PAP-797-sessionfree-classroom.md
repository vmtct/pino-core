# PAP-797 — FC1 Handoff: Session-free Classroom Today & Expected Roster

**Owner:** external Founder-authorized DEV conversation, handoff only (FC1 sole merge executor).
**Date:** 2026-10-19 ICT. **Parent:** PAP-727; **Founder UI:** TOS Classroom V18b authoritative.
**GitHub repository:** vmtct/pino-core
**Branch:** prep/pap-797-sessionfree-classroom
**Worktree on i5:** D:\PINO\worktrees\pap-797-sessionfree-classroom-i5
**Base main SHA (worktree creation):** f3da25d01912ef74cee6c20e505b33e29d082bc0

## Delivered boundary

New internal read-only Core service `SessionFreeClassroomTodayService.projectDay(centerId, localDate, asOfEffectiveInstant)` and isolated Worker/D1 regression tests.

- Resolve current day's ACTIVE Running Classes and ACTIVE learning spaces in authorized Center-scope input, with existing OccurrenceResolver for timezone, actual intervals, exclusions, provenance and optional TermWeek. Never query or materialize Session on the NEW read path. Recurring teachingContextKey uses the existing resolver occurrenceKey.
- Project planned students from effective Enrollment + ACTIVE Subscription (matching Path, service-start date, student ACTIVE, non-paused), plus non-revoked Renewal Grace within its date range. Explicitly return CANDIDATE vs CONFLICT with sources; never pick an ambiguous Subscription.
- Distinguish projected ordinary classes from calendar-EXCLUDED suppression, including stable context identity. Return only expected roster: no Attendance, Visit, Diary, Duty, PLS, Service Unit or financial writes.
- **Partial roster coverage explicitly declared:** legacy Booking swaps and other booking flows use Session FK. Response diagnostics say BOOKING/SWAP source is not migrated. Do not claim full expected attendance without this next slice.

## Quality receipts

7/7 targeted tests PASS using isolated Cloudflare Worker D1; TypeScript noEmit PASS after running Wrangler types in this clean worktree. ESLint/diff check per Jira handoff receipt. No D1 Production/Staging mutations.

Files:
- src/modules/participation/application/session-free-classroom-today-service.ts
- test/session-free-classroom-today.test.ts

## Strict non-goals

NOT a public authenticated API yet; secure Core transport/TeamOS facade and real TOS V18b hydration are follow-ups. Manual add-student to actual class must become durable Core roster inclusion, but is NOT implemented in this read-only slice. Ad-hoc/rescheduled/double-same-day real lessons require a distinct stable occurrence discriminator and separate source authority. No global Session table removal, no Booking, Workforce, Attendance, Duty, Open Studio, Piano or Service Unit migrations in this PR. No Diary write, SaveDraft, Close or consumption rules in this PR. All are separate owner boundaries.

## FC1 receiving checklist

1. Reconcile latest origin/main, branch head, PR CI and current FC1 active transaction before considering merge; avoid PAP-723 file overlap.
2. Run targeted Vitest + TypeScript and source-bound PR CI at exact branch SHA.
3. Do NOT mark product ready until authenticated Core/TeamOS reads, manual roster inclusion, Booking/swap migration, Diary aggregate and commercial policy follow-ups land.
4. No staging/Production deploy or D1 mutation; only FC1 may merge by PAP-512.
