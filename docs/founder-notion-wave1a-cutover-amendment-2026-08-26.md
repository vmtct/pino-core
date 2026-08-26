---
title: Founder Notion Wave 1A Cutover Amendment 2026-08-26
document_type: FOUNDER_AMENDMENT
spec_status: APPROVED
canonical_repo: pino-core
authority: Direct Founder decisions for the Notion to Core Wave 1A cutover
---

# Founder Notion Wave 1A Cutover Amendment — 2026-08-26

This amendment is implementation authority for the bounded, non-production Notion migration tooling and the canonical Student DOB precision extension below.

1. Notion Student DOB contributes only its year. Core stores it as `birth_precision = YEAR_ONLY` with null month and day. A Student with no source birth year remains importable with `birth_precision = UNKNOWN` and all birth fields null; this is a non-blocking manual-reconciliation warning, never a fabricated year. A later verified fact may enrich `UNKNOWN | YEAR_ONLY -> YEAR_MONTH | FULL_DATE`; precision may not be downgraded and known facts may not be silently corrected.
2. Parent phone values `0` and `0.0` are missing contact data, not invalid phone blockers. Parent identity may still migrate; authentication remains unavailable until a real contact identifier exists.
3. The only canonical Path codes in this cutover are `little-piner-art`, `little-piner-piano`, `artchitect`, and `pianohouse`. The Notion `Path` property identifies the family. Little Piner is split only by the source row name `Mầm Non - Hội Họa` or `Mầm non - Piano`.
4. A legacy 12-week Product Plan has a commitment of 2 sessions per week.
5. Xuân Thảo has a reviewed commitment of 3 sessions per week.
6. Bảo Trân has two subscriptions: Little Piner Art at 2 sessions per week and Little Piner Piano at 1 session per week.
7. Notion `Remaining` is never canonical. Cutover units are the scheduled session dates from the cutover/as-of local date through the last scheduled session date, inclusive. `End Date` is interpreted as the final day of the final learning week; cadence and the reviewed schedule determine that last session. Ambiguous cadence, schedule, or relation evidence blocks the row.

This amendment authorizes local files, schema migrations, tests, read-only target probes, a branch, and a pull request. It does not authorize production D1 mutation, deployment, or cutover execution.
