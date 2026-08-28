# Notion 26C Syllabus identity import

## Purpose

Create a deterministic, reviewable bridge from the current Notion `Syllabus` database into the disposable runtime `syllabi` table without turning the legacy Notion calendar into Core curriculum authority.

This slice is intentionally **identity-only**. It preserves lesson identity, Path, 26C sequence, and immutable Notion provenance. It does not claim to be the future curriculum model governed by `learner-journey`.

## Reviewed source

- Notion Syllabus data source: `3168156e-326f-80f3-abf6-000b79aa7614`.
- Cycle: `26C`.
- Sequence authority: the explicit Week relation labels `26C (01)` through `26C (12)`.
- Do **not** derive operational dates from the Notion numeric `Week Num` property. Founder-confirmed operational OFF range is `[2026-08-31, 2026-09-07)` and is already canonical in Core through a HOUSE `ACADEMIC_BREAK` exclusion.

Exact reviewed Path mapping:

| Notion Path Program | Core Path | Import state |
| --- | --- | --- |
| Artchitect | `artchitect` | 12 normalized rows, eligible |
| Mầm Non - Hội Họa | `little-piner-art` | 12 normalized rows, eligible |
| Mầm Non - Piano | `little-piner-piano` | 12 normalized rows, eligible |
| Piano - Nền Tảng | `pianohouse` | blocked: no normalized 26C week rows |

Legacy/monolithic rows with no exact Path + Week relation are not import authority.

## Generated plan

`ops/notion-syllabus-26c-import-plan.ts` validates the committed source snapshot and generates:

- 36 deterministic DRAFT `syllabi` inserts;
- 36 immutable `legacy_id_mappings` rows with `source_scope=pino-syllabus-26c-2026-08-28`;
- provenance metadata containing `cycle=26C`, sequence 1–12, source Week page id, and Core Path code.

IDs derive from immutable Notion row identity, not title. Repeated titles therefore remain distinct.

The planner never executes D1 and its manifest always reports `productionMutation=false`.

## Deliberate exclusions

- No PianoHouse Syllabus is fabricated from `PianoHouse - Tổng hợp` or other monolithic pages.
- No Syllabus is published automatically.
- No Session `primary_syllabus_id` is changed by the import-plan slice.
- No Learning Owner is inferred or assigned.
- No Attendance, Visit, Diary, Registration, Booking, Open Studio, or commercial record is changed.

## Follow-up gates

1. Validate and merge the deterministic import plan.
2. Add a production preflight/apply workflow that proves the 36 target source mappings are either fully absent or exactly already applied before any write.
3. Apply the 36 DRAFT Syllabi + provenance mappings as one governed application-data mutation.
4. Reconcile Session linkage separately using Core calendar truth: 26C sequence 01 before the OFF break, sequence 02 after the break. Only exact eligible Paths may be linked.
5. Keep PianoHouse Sessions blocked until a normalized, reviewed 26C PianoHouse source exists.
6. Rerun Attendance readiness after each mutation gate.
