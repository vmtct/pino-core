PRAGMA foreign_keys = ON;

-- Retire only prototype learner/delivery receipt scopes. Receipts for preserved
-- domains remain generic and retain their original opaque subject identifiers.
DELETE FROM command_receipts
WHERE command_scope LIKE 'registration.%'
   OR command_scope LIKE 'booking.%'
   OR command_scope = 'attendance.record';

-- Remove prototype-specific coupling and normalize the already-retired broad
-- subject uniqueness index for migration-chain portability.
DROP TRIGGER IF EXISTS command_receipt_registration_state;
DROP INDEX IF EXISTS idx_command_receipts_one_subject_command;

-- These four append-only guards protect disposable prototype data. They must be
-- handled explicitly before the prototype rows can be retired.
DROP TRIGGER IF EXISTS attendance_immutable_delete;
DROP TRIGGER IF EXISTS booking_access_decisions_immutable_delete;
DROP TRIGGER IF EXISTS identity_promotions_immutable_delete;
DROP TRIGGER IF EXISTS student_trials_immutable_delete;

-- Delete dependent rows first while foreign-key enforcement remains enabled.
DELETE FROM attendance_records;
DELETE FROM capacity_holds;
DELETE FROM weekly_explore_claims;
DELETE FROM booking_access_decisions;
DELETE FROM bookings;
DELETE FROM upgrade_intents;
DELETE FROM identity_promotions;
DELETE FROM student_trials;
DELETE FROM subscription_pauses;
DELETE FROM enrollments;
DELETE FROM session_access_offers;
DELETE FROM parent_auth_sessions;
DELETE FROM guardian_relationships;
DELETE FROM parent_contact_identifiers;
DELETE FROM lead_public_registrations;
DELETE FROM sessions;
DELETE FROM syllabi;
DELETE FROM subscriptions;
DELETE FROM running_class_weekdays;
DELETE FROM running_classes;
DELETE FROM students;
DELETE FROM parents;
DELETE FROM path_programs;

-- A0 leaves no prototype learner/delivery tables behind. A1 owns their
-- greenfield replacements and is intentionally outside this migration.
DROP TABLE attendance_records;
DROP TABLE capacity_holds;
DROP TABLE weekly_explore_claims;
DROP TABLE booking_access_decisions;
DROP TABLE bookings;
DROP TABLE upgrade_intents;
DROP TABLE identity_promotions;
DROP TABLE student_trials;
DROP TABLE subscription_pauses;
DROP TABLE enrollments;
DROP TABLE session_access_offers;
DROP TABLE parent_auth_sessions;
DROP TABLE guardian_relationships;
DROP TABLE parent_contact_identifiers;
DROP TABLE lead_public_registrations;
DROP TABLE sessions;
DROP TABLE syllabi;
DROP TABLE subscriptions;
DROP TABLE running_class_weekdays;
DROP TABLE running_classes;
DROP TABLE students;
DROP TABLE parents;
DROP TABLE path_programs;
