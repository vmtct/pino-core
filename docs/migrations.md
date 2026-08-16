# Migrations

Migrations are numbered, forward-only SQL files in `migrations/`. Wrangler records applied files in `d1_migrations`.

Rules:

1. Never edit a migration after it has reached a shared environment.
2. Apply and test the complete history against a blank local D1.
3. Promote the same reviewed files through development, staging, and production.
4. Name the target environment explicitly for every remote command.
5. Export or otherwise verify an approved recovery point before a production migration.
6. Production migration execution requires separate Founder approval.

`0001_platform_foundation.sql` establishes the platform foundation, including canonical ID support, legacy ID mapping, audit foundations, command receipts, and shared infrastructure required by later modules.

`0002_identity_foundation.sql` adds pre-canonical public registrations, canonical Parents and Students, guardian relationships, promotion provenance, hashed parent sessions, and immutable lifetime Trial state. Apply migrations in numeric order. The upgrade path is validated from a database containing `0001`; the blank path applies both migrations. Development remote migration is permitted only after local validation and publication of the matching commit.

`0003_open_studio_delivery_foundation.sql` adds Running Classes, Sessions, explicit Capacity Holds, canonical Attendance, command receipts, and the Public Registration delivery lifecycle. It also replaces the identity-promotion admission trigger so promotion is accepted only from confirmed delivery attendance orchestration. Blank and `0001+0002` upgrade paths must both pass before development deployment.

`0004_membership_enrollment_access_booking.sql` adds Path Programs, Membership, Enrollment, Session access offers, canonical Booking, immutable access decisions, weekly Explore claims, and upgrade intents. It rebuilds Sessions, Capacity Holds, and Attendance without rewriting `0001`–`0003`, preserving Phase 2 rows. Validate a blank history and a populated `0001`–`0003` upgrade, followed by `PRAGMA foreign_key_check`, before remote development migration.

`0005_media_foundation.sql` adds provider-neutral media metadata only. Object bytes remain in R2 and public URLs are derived from the configured delivery origin. The `(bucket, object_key)` pair is unique.

`0006_running_class_syllabus_session_resolution.sql` evolves Running Classes into explicit weekly schedule masters, adds canonical Syllabi, and links Sessions to a local date and Syllabus while retaining resolved timestamps as historical snapshots. Capacity triggers use inherited Running Class capacity with an optional Session override and a legacy fallback during migration.

`0007_multi_weekday_running_classes.sql` adds `running_class_weekdays` as the canonical one-to-many recurrence source so one Running Class can recur on multiple weekdays. Existing `running_classes.recurrence_weekday` remains populated with the lowest selected weekday only for migration/trigger compatibility and must not be treated as the complete canonical recurrence set. See ADR 0013 for the decision boundary.
