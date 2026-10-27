-- PAP-1020: MANUAL ONE-SHOT CANDIDATE ONLY. NEVER INCLUDE IN migration directory.
-- DO NOT RUN until PAP-185 release lease, D1 Time Travel rollback receipt,
-- 0142 schema deployed, exact manifest/fingerprints checked and Founder Production writer permit.
-- Target: existing PRODUCTION canonical Center key can-tho, not e2e-comparator.
-- Exact-count fence: otherwise INSERT 0 rows and release admission MUST FAIL.
INSERT INTO student_center_affiliations
  (student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version)
SELECT sp.id,c.id,'FOUNDER_LEGACY','PAP-1020 founder-approved PINO Can Tho legacy backfill',
       strftime('%Y-%m-%dT%H:%M:%fZ','now'),NULL,1
FROM student_profiles sp
JOIN centers c ON c.center_key='can-tho' AND c.id='01a0b0ce-6e54-76e5-b4a4-fc9729166123' AND c.status='active'
WHERE sp.status='ACTIVE'
  AND NOT EXISTS (SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=sp.id)
  AND (SELECT COUNT(*) FROM student_profiles WHERE status='ACTIVE')=121
  AND (SELECT COUNT(*) FROM student_center_affiliations)=0
  AND (SELECT COUNT(*) FROM enrollments)=0
  AND (SELECT COUNT(*) FROM subscriptions WHERE lifecycle='ACTIVE')=21
  AND (SELECT COUNT(*) FROM access_users)=17
  AND (SELECT COUNT(*) FROM access_roles)=7
  AND (SELECT COUNT(*) FROM access_role_assignments)=30;

-- Mandatory release readback: exactly 121 mapped to the PINO Can Tho ID,
-- 0 ACTIVE without affiliation, 0 affiliations to e2e-comparator;
-- access users/roles/grants/parents unchanged; 21 subscriptions and unit ledger unchanged;
-- FK check=0, source_reference/assigned_at populated and BO Center-scope denied tests PASS.
-- If exact counts drift, DO NOT override these guards. Refresh preflight and re-admit.