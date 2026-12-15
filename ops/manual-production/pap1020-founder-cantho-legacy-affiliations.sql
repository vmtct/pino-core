-- PAP-1020 / Founder decision 2026-10-28: historical PINO Learners belong to can-tho.
-- MANUAL-ONLY PREPARED OPERATOR. NEVER run from CI, Staging CD or a migration runner.
-- Requires separate PAP-1054 Production execution permit, isolated restore proof,
-- fresh live D1/worker readback, serialized writer and human confirmation.
-- Required first: migrations 0137..0143 applied, especially 0142; preserve all data.
-- The one INSERT statement is atomic and idempotent. Any guard drift -> zero inserts;
-- zero inserts is NOT a PASS: operator must perform and document post-write readback.
-- Production-only baseline at 2026-10-28: 123 profiles, 121 ACTIVE, 21 subscriptions,
-- 0 enrollments, can-tho ID 01a0b0ce-6e54-76e5-b4a4-fc9729166123.
-- This operator touches student_center_affiliations only: no Enrollment, Parent,
-- Subscription, credential, Center, finance, audit, or other data mutation.
INSERT INTO student_center_affiliations (
  student_profile_id, center_id, source, source_reference, assigned_at, assigned_by_user_id
)
SELECT
  sp.id, c.id, 'FOUNDER_LEGACY',
  'PAP-1020#17268; NPP-20261028-01',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL
FROM student_profiles AS sp
CROSS JOIN centers AS c
WHERE c.center_key = 'can-tho'
  AND c.id = '01a0b0ce-6e54-76e5-b4a4-fc9729166123'
  AND (SELECT COUNT(*) FROM centers WHERE center_key='can-tho') = 1
  AND (SELECT COUNT(*) FROM student_profiles) = 123
  AND (SELECT COUNT(*) FROM student_profiles WHERE status='ACTIVE') = 121
  AND (SELECT COUNT(*) FROM subscriptions) = 21
  AND (SELECT COUNT(*) FROM enrollments) = 0
  AND (SELECT COUNT(*) FROM d1_migrations
       WHERE name='0142_student_center_affiliations.sql') = 1
  AND NOT EXISTS (
    SELECT 1 FROM student_center_affiliations AS a WHERE a.center_id <> c.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM student_center_affiliations AS a WHERE a.student_profile_id = sp.id
  );
