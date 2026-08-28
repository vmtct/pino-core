# Migrations

Migrations are numbered, forward-only SQL files in `migrations/`. Wrangler records applied files in `d1_migrations`.

Rules:

1. Never edit a migration after it has reached a shared environment.
2. Apply and test the complete history against a blank local D1.
3. Promote the same reviewed files through development, staging, and production.
4. Name the target environment explicitly for every remote command.
5. Export or otherwise verify an approved recovery point before a production migration.
6. Production migration execution requires separate Founder approval.

Pre-production exception: `0011_workforce_staff_records.sql` was rewritten on 2026-08-20 before any shared apply under ADR 0025 after the Founder selected a greenfield Staff/User model. Disposable local databases that saw the former file must be recreated; no shared reset is authorized.
`0002_identity_foundation.sql` adds pre-canonical public registrations, canonical Parents and Students, guardian relationships, promotion provenance, hashed parent sessions, and immutable lifetime trial state. Apply migrations in numeric order. The upgrade path is validated from a database containing `0001`; the blank path applies both migrations. Development remote migration is permitted only after local validation and publication of the matching commit.

`0003_open_studio_delivery_foundation.sql` adds Running Classes, Sessions, explicit Capacity Holds, canonical Attendance, command receipts, and the Public Registration delivery lifecycle. It also replaces the identity-promotion admission trigger so promotion is accepted only from confirmed delivery attendance orchestration. Blank and `0001+0002` upgrade paths must both pass before development deployment.

`0004_membership_enrollment_access_booking.sql` adds Path Programs, Membership, Enrollment, Session access offers, canonical Booking, immutable access decisions, weekly Explore claims, and upgrade intents. It rebuilds Sessions, Capacity Holds, and Attendance without rewriting `0001`–`0003`, preserving Phase 2 rows. Validate a blank history and a populated `0001`–`0003` upgrade, followed by `PRAGMA foreign_key_check`, before remote development migration.

`0005_media_foundation.sql` adds provider-neutral media metadata only. Object bytes remain in R2 and public URLs are derived from the configured delivery origin. The `(bucket, object_key)` pair is unique.

`0006_running_class_syllabus_session_resolution.sql` evolves Running Classes into explicit weekly schedule masters, adds canonical Syllabi, and links Sessions to a local date and Syllabus while retaining resolved timestamps as historical snapshots. Capacity triggers use inherited Running Class capacity with an optional Session override and a legacy fallback during migration.

`0015_policy_center_workforce_seed.sql` adds canonical Policy Stream/Version history for the bounded Center-scoped Workforce seed. Published versions use effective intervals, remain immutable except for atomic closure of the prior open interval during chronological publication, and retain typed domain payload validation at the application boundary. It contains no Notion provenance, transient Timekeeping evidence, generic rules DSL, UI state, or scheduling state.

`0044_toppi_enrollment_management.sql` additively introduces the dedicated Toppi Delivery Slot, Enrollment, Level Package, Placement, and append-only Service Unit movement spine. It references the shared StudentProfile and Center identities without renaming or reusing PINO House commercial tables, and protects eligibility, deterministic successor lineage, exact 12-unit purchase, effective placement overlap, and final slot capacity inside D1. No remote migration is authorized by the feature handoff alone.
