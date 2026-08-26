# Notion CSV → canonical Wave 1A source adapter

Status: migration tooling only. No production D1 mutation, Notion write, schema migration, deploy, or cutover is authorized by this adapter.

## Authority direction

D1/Core is canonical. Notion CSV is immutable legacy source evidence.

The adapter does **not** model D1 after Notion. It converts exported rows into the existing `NotionWave1ASource` boundary, with canonical meaning supplied by an explicit crosswalk.

```text
Notion CSV export
  -> parse legacy page ids + relations
  -> explicit canonical crosswalk
  -> NotionWave1ASource
  -> existing inventory/planning/cutover tooling
```

## Current scoped datasets

Included:

- Student
- Parent
- Subscription
- Bills
- Path Programs
- Product Plan commercial facts read from CSV and optionally reviewed through the crosswalk

Explicitly discarded from this CSV cutover slice:

- Running Classes
- Locations
- Studios

The adapter emits empty arrays for those delivery-topology datasets. It does not invent Enrollment or placement from Subscription schedules.

## Canonical crosswalk rules

### Path

A Notion Path Program row is never itself canonical. Its `Path` property identifies the approved family, while the source row name splits Little Piner. The only approved canonical codes are:

- `little-piner-art` for `Path = Little Piner`, name `Mầm Non - Hội Họa`
- `little-piner-piano` for `Path = Little Piner`, name `Mầm non - Piano`
- `artchitect`
- `pianohouse`

An optional reviewed crosswalk can confirm this result but cannot contradict it. Unclassified rows remain `rootPath: null` and are surfaced in the audit.

### Product Plan

Notion Product Plan is not a canonical D1 entity in the recurring-learning commercial spine. Its reviewed commercial facts are supplied through `crosswalk.productPlans` and materialized only into the legacy-source shape needed by the existing planner:

- `weeklySessionCommitment`
- original purchased-unit quantity, when known and semantically valid
- optional source length/price provenance

This includes ultra-legacy one-month packages: their duration/cadence may be used as evidence for a Subscription, but their Product Plan row is not reproduced in Core. The reviewed 12-week legacy plan has an explicit fallback of two sessions per week when the source cadence is blank.

A Bill relation to an unmapped Product Plan is preserved as source evidence with null commercial facts and reported in the audit. This avoids a hard relation failure without fabricating cadence or units.

### Subscription balance

The current Notion `Remaining` column is ignored. It is a date-derived formula and is not canonical Service Unit balance.

Cutover `remainingUnits` is derived from the as-of local date through the last scheduled session date, inclusive. `End Date` is the final day of the final learning week; the reviewed cadence and schedule determine session weekdays. Any ambiguity returns null and fails closed. A reviewed explicit override remains available only for exceptional, separately approved evidence.

### Student DOB

Every Notion DOB contributes only `YYYY`. Month and day are discarded and the Student is emitted with `YEAR_ONLY`. A missing year remains blocked.

Age is never used to fabricate DOB.

### Parent

Phone values `0` and `0.0` are treated as missing rather than invalid. Blank Parent rows with no Student/Bill/Contract relation are discarded as lead-only noise and reported in the audit. A blank-name Parent with canonical learner/commercial evidence fails closed.

Guardian primary authority is not inferred by this adapter.

## CSV identity and relation parsing

Every row must have `Legacy Page ID`/`Legacy page id`. Relations are parsed from the 32-hex Notion page ids embedded in exported relation URLs. Names are never used as identity keys.

Notion export timestamps are interpreted in the PINO workspace timezone (`Asia/Ho_Chi_Minh`, UTC+07) and converted to UTC ISO instants.

## Audit output

`buildNotionWave1ASourceFromCsv` returns both source data and a read-only audit containing:

- dataset counts
- unresolved Path mappings
- unresolved Product Plan commercial mappings
- Subscriptions whose cutover units cannot be derived
- Student rows migrated with year-only DOB
- discarded blank lead-only Parent rows

No audit finding is auto-resolved by guessing.

## Reviewed bundle command

The founder-reviewed upload bundle is generated with:

```bash
npm run ops:notion-wave1a:bundle -- \
  --input-dir <extracted-notion-export-directory> \
  --output-dir <review-output-directory> \
  --config docs/migrations/notion-wave1a-reviewed-decisions-2026-08-26.json
```

The command discovers the exported datasets by their CSV headers, rejects conflicting duplicate exports, and emits canonical Student, Parent, guardian relationship, Path, Subscription, and opening Service Unit movement CSVs plus a manifest and finding report. Bills and Product Plans remain input evidence only. The command performs no database or network operation.

Current test fixtures named `E2E Mock` are explicitly deferred through the reviewed decision file rather than silently treated as real migration data. Exceptional cadence/split decisions also live in that file so reruns remain deterministic and reviewable.
