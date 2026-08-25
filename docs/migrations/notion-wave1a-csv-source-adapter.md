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
- Product Plan commercial facts supplied through the crosswalk

Explicitly discarded from this CSV cutover slice:

- Running Classes
- Locations
- Studios

The adapter emits empty arrays for those delivery-topology datasets. It does not invent Enrollment or placement from Subscription schedules.

## Canonical crosswalk rules

### Path

A Notion Path Program row is never itself canonical merely because its `Path` column says `Little Piner`, `Architect`, or `PianoHouse`.

`crosswalk.pathPrograms[notionPageId]` must explicitly resolve the legacy row to one approved canonical root code:

- `little-piner`
- `artchitect`
- `pianohouse`

Unmapped rows remain `rootPath: null` and are surfaced in the audit. No mapping is inferred from the row title or Notion Path label.

### Product Plan

Notion Product Plan is not a canonical D1 entity in the recurring-learning commercial spine. Its reviewed commercial facts are supplied through `crosswalk.productPlans` and materialized only into the legacy-source shape needed by the existing planner:

- `weeklySessionCommitment`
- original purchased-unit quantity, when known and semantically valid
- optional source length/price provenance

A Bill relation to an unmapped Product Plan is preserved as source evidence with null commercial facts and reported in the audit. This avoids a hard relation failure without fabricating cadence or units.

### Subscription balance

The current Notion `Remaining` column is ignored. It is a date-derived formula and is not canonical Service Unit balance.

Only `crosswalk.subscriptionCutoverUnits[subscriptionPageId]` may populate `remainingUnits`. Missing values remain null so the commercial planner fails closed instead of reconstructing consumption from dates.

### Student DOB

CSV dates of `01/01/YYYY` are treated as suspicious by default because the current source uses many January 1 values as likely placeholders. They are emitted as missing DOB unless explicitly reviewed through `studentBirthDateOverrides`.

Age is never used to fabricate DOB.

### Parent

Blank Parent rows with no Student/Bill/Contract relation are discarded as lead-only noise and reported in the audit. A blank-name Parent with canonical learner/commercial evidence fails closed.

Guardian primary authority is not inferred by this adapter.

## CSV identity and relation parsing

Every row must have `Legacy Page ID`/`Legacy page id`. Relations are parsed from the 32-hex Notion page ids embedded in exported relation URLs. Names are never used as identity keys.

Notion export timestamps are interpreted in the PINO workspace timezone (`Asia/Ho_Chi_Minh`, UTC+07) and converted to UTC ISO instants.

## Audit output

`buildNotionWave1ASourceFromCsv` returns both source data and a read-only audit containing:

- dataset counts
- unresolved Path mappings
- unresolved Product Plan commercial mappings
- Subscriptions missing explicit cutover units
- suspicious Student January-1 DOB rows
- discarded blank lead-only Parent rows

No audit finding is auto-resolved by guessing.
