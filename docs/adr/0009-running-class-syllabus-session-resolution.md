# ADR 0009: Running Class, Syllabus, and Session resolution

## Status

Accepted.

## Decision

A Running Class is the recurring operational schedule master for one Path. It owns the weekly weekday, explicit `Asia/Ho_Chi_Minh` timezone, local start/end times, default capacity, and lifecycle status.

A Syllabus is the canonical master lesson/content record for one curriculum week of one Path. Public lesson fields and canonical `media_assets` references belong to Syllabus. For the current PINO model there is one Syllabus entry per `(path_program_id, curriculum_week)`.

A Session is a dated occurrence. Materialization combines its local date with the Running Class local times in the PINO timezone and stores the resulting UTC `starts_at` and `ends_at` values as immutable historical snapshots. Later Running Class schedule changes affect only subsequently materialized Sessions.

Session capacity is `COALESCE(capacity_override, running_class.default_capacity, legacy session.capacity)`. Availability subtracts confirmed allocations and non-expired active holds. The D1 admission triggers remain the authoritative concurrency boundary.

Open Studio is an access offer on a Session. It is not curriculum and no `open_studio_activity` entity exists.

## Media and publication

Public Session reads require a published Syllabus. Ready thumbnail and cover assets resolve from canonical R2 object keys; drafts, archived Syllabi, archived media, internal keywords, and facilitation content are not exposed.

## Compatibility

Legacy recurrence, duration, and Session capacity columns remain temporarily as upgrade-compatible fallbacks. New canonical commands use the explicit schedule-master and capacity-inheritance fields.
