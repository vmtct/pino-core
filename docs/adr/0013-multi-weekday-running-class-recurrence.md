# ADR 0013: Multi-weekday Running Class recurrence

## Status

Accepted.

## Context

ADR 0009 established `RunningClass` as the recurring operational schedule master for one Path, but described recurrence using one weekly weekday. The implemented delivery model has since evolved so one Running Class may intentionally recur on more than one weekday while preserving one shared Path, local time window, capacity baseline, and lifecycle.

Migration `0007_multi_weekday_running_classes.sql` introduced `running_class_weekdays` as the canonical recurrence source. The legacy `running_classes.recurrence_weekday` column remains populated only for migration/trigger compatibility and cannot represent the complete schedule when multiple weekdays are selected.

## Decision

- A Running Class may own one or more recurrence weekdays.
- The canonical recurrence set is the collection of weekday rows associated with the Running Class, not the legacy singular `recurrence_weekday` value.
- `running_classes.recurrence_weekday` is a compatibility field only; while retained, it stores the lowest selected weekday and must not be used as the complete recurrence definition by new application contracts.
- Session materialization validates the requested local date against the canonical recurrence set.
- Existing Session timestamps remain immutable historical snapshots; changing the Running Class recurrence set affects only future materialization/operating intent.
- The Running Class continues to represent recurring schedule intent rather than Student attendance flexibility or enrollment timing.

## Rationale

Several PINO cohorts operate on more than one weekly day while remaining one recurring class identity. Modeling those days as separate Running Classes would duplicate class identity, enrollment relationships, capacity configuration, and operational history merely to express recurrence.

A one-to-many weekday set preserves the existing Running Class boundary while allowing the schedule master to represent the actual recurring timetable.

## Consequences

- Founder/Manager scheduling surfaces should read and write the complete weekday set.
- New APIs and domain logic must not infer recurrence from the legacy singular column.
- Historical code paths that still depend on the compatibility column should be migrated deliberately rather than silently assumed canonical.
- This decision does not define flexible learner arrival windows; those are separate participation/schedule semantics.

## Invariants

- Running Class remains schedule intent; Session remains dated runtime truth.
- Existing Session timestamps are not rewritten when recurrence changes.
- Recurrence weekday set and learner enrollment/attendance mode are separate concepts.

## Migration / rollout

Migration `0007_multi_weekday_running_classes.sql` backfills one weekday row for every existing Running Class that had a non-null legacy weekday. New multi-weekday writes populate the canonical weekday set while maintaining the compatibility column as required by existing triggers/readers until those dependencies are removed through a later migration.

## Supersedes / superseded by

This ADR supersedes only the singular-weekday recurrence portion of ADR 0009. All other decisions in ADR 0009 remain accepted.
