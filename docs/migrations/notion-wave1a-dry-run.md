# Notion → Core Wave 1A dry-run boundary

Status: implementation foundation only. No production mutation is authorized by this change.

## Scope

Wave 1A plans current operational learner/commercial cutover without replaying fabricated history:

1. canonical umbrella Path roots;
2. Center and Learning Space references;
3. one-weekday canonical Running Classes derived from Notion multi-day rows;
4. canonical Parent, Student, and non-primary Guardian relationships;
5. current Subscription cutover balance and recurring Enrollment placement;
6. source-only Bill and legacy catalog provenance.

The planner is read-only. It inventories normalized source records, computes a stable checksum, produces CREATE/REUSE/DEFER/BLOCKED/CONFLICT plan items, and can return an immutable dry-run copy.

## Fail-closed decisions

- Lead-only Parent rows are deferred rather than promoted into authenticated Parent principals.
- Missing Student birth year blocks canonical Student creation; every present Notion DOB is reduced to trusted year-only precision.
- Notion Path Program rows do not become root Paths. `Path` identifies the family; the exact Little Piner source name splits Art and Piano into the four approved canonical codes.
- Studio does not own physical Learning Space capacity, so an unmapped Studio is blocked until explicit Learning Space capacity exists.
- Notion Running Class `Capacity` is not silently interpreted as both Core optimal and hard capacity. New Running Class creation remains blocked until that semantic is approved; previously mapped rows may be reused.
- A multi-day Notion Running Class expands into one derived source key per weekday, matching Core's one-weekday Running Class invariant.
- Product Plan `Session/Week` is the commercial cadence authority, with reviewed row overrides and a 2/week fallback for the legacy 12-week plan. If schedule evidence is ambiguous, the Subscription is blocked.
- Notion `Remaining` is ignored. Cutover units count scheduled sessions from the as-of date through the last scheduled session in the final learning week, inclusive.
- Bills are deferred because payment/invoice accounting is outside the current Core commercial spine.
- House Membership is deferred because Core requires qualifying Attendance provenance and Wave 1A does not fabricate Attendance.
- Guardian relations imported from Notion are non-primary unless source evidence later proves primary authority.

## Mapping scopes

The existing `legacy_id_mappings` infrastructure remains the only identity bridge.

- base source scope: direct Parent, Student, Center, Learning Space, root Path, Subscription mappings;
- `${sourceScope}/guardian`: derived Student↔Parent relationship key;
- `${sourceScope}/running-class`: derived `${notionRunningClassPageId}#weekday:${isoWeekday}` key;
- `${sourceScope}/enrollment`: derived `${notionSubscriptionPageId}#weekday:${isoWeekday}` key.

A mapping whose `entity_kind` disagrees with the requested canonical target fails closed.

## Explicitly outside this round

- production D1 reads or writes;
- Notion writes;
- schema migrations;
- payment/refund history;
- historical Attendance/session replay;
- House Membership backfill;
- automatic conflict resolution;
- production deploy or cutover.
