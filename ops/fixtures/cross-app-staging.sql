-- Synthetic cross-app staging fixture. Never run against production.
PRAGMA foreign_keys = ON;

INSERT OR IGNORE INTO student_profiles(
  id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version
) VALUES (
  '019d2000-0001-7000-8000-000000000001','Mori Cross-App',2018,NULL,NULL,'YEAR_ONLY','ACTIVE',NULL,
  '2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z',1
);

INSERT OR IGNORE INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES (
  '019d2000-0002-7000-8000-000000000001','Mori Parent · Cross-App','ACTIVE',
  '2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z',1
);

INSERT OR IGNORE INTO parent_contact_identifiers(
  id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at
) VALUES (
  '019d2000-0014-7000-8000-000000000001','019d2000-0002-7000-8000-000000000001',
  'PHONE','+84900000123',1,NULL,'2026-08-29T12:00:00.000Z',NULL
);

INSERT INTO guardian_relationships(
  id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,
  effective_until_exclusive,source_registration_id,created_at,updated_at,version
)
SELECT
  '019d2000-0003-7000-8000-000000000001','019d2000-0001-7000-8000-000000000001',
  '019d2000-0002-7000-8000-000000000001','PARENT',1,'ACTIVE','2026-08-01T00:00:00.000Z',
  NULL,NULL,'2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z',1
WHERE NOT EXISTS (SELECT 1 FROM guardian_relationships WHERE id='019d2000-0003-7000-8000-000000000001');


INSERT OR IGNORE INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES (
  '019d2000-0006-7000-8000-000000000001','Staging Piano Mentor','active',
  '2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z'
);

INSERT OR IGNORE INTO piano_repertoire_items(
  id,path_program_id,code,title,repertoire_class,specialty_module_id,progression_profile_id,
  thumbnail_media_asset_id,cover_media_asset_id,status,sort_order,version,created_at,updated_at
) VALUES (
  '019d2000-0007-7000-8000-000000000001','01a03c6e-cc59-725c-a74b-efd1712cd555',
  'staging-always-with-me','Always With Me · Staging','HANH_TRINH',NULL,
  '00000000-0000-7000-8000-000000002802',NULL,NULL,'PUBLISHED',900,1,
  '2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z'
);

INSERT OR IGNORE INTO subscriptions(
  id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,
  commercial_reference,created_at,updated_at,version
) VALUES (
  '019d2000-0008-7000-8000-000000000001','019d2000-0001-7000-8000-000000000001',
  '01a03c6e-cc59-725c-a74b-efd1712cd555','DRAFT','2026-08-01',2,
  'STAGING_CROSS_APP','2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z',1
);

INSERT INTO service_unit_movements(
  id,subscription_id,movement_type,quantity_delta,source_subscription_id,session_id,
  reason_code,reason_detail,actor_user_id,created_at
)
SELECT '019d2000-0009-7000-8000-000000000001','019d2000-0008-7000-8000-000000000001',
  'PURCHASED',12,NULL,NULL,NULL,NULL,NULL,'2026-08-29T12:01:00.000Z'
WHERE NOT EXISTS (SELECT 1 FROM service_unit_movements WHERE id='019d2000-0009-7000-8000-000000000001');

UPDATE subscriptions
SET lifecycle='ACTIVE',activated_at='2026-08-29T12:02:00.000Z',updated_at='2026-08-29T12:02:00.000Z',version=version+1
WHERE id='019d2000-0008-7000-8000-000000000001' AND lifecycle='DRAFT';

INSERT OR IGNORE INTO student_repertoire_progress(
  id,student_profile_id,piano_repertoire_item_id,started_at,status,created_at,updated_at,version
) VALUES (
  '019d2000-0010-7000-8000-000000000001','019d2000-0001-7000-8000-000000000001',
  '019d2000-0007-7000-8000-000000000001','2026-08-10T10:00:00.000Z','ACTIVE',
  '2026-08-29T12:03:00.000Z','2026-08-29T12:03:00.000Z',1
);

INSERT OR IGNORE INTO piano_milestone_achievements(
  id,student_repertoire_progress_id,progression_milestone_id,achieved_at,assessed_by_staff_id,
  source_session_id,source_classroom_diary_id,assessment_note,created_at
) VALUES (
  '019d2000-0011-7000-8000-000000000001','019d2000-0010-7000-8000-000000000001',
  '00000000-0000-7000-8000-000000002821','2026-08-20T10:00:00.000Z',
  '019d2000-0006-7000-8000-000000000001',NULL,NULL,'Synthetic staging milestone 1','2026-08-20T10:00:00.000Z'
);

INSERT OR IGNORE INTO piano_milestone_achievements(
  id,student_repertoire_progress_id,progression_milestone_id,achieved_at,assessed_by_staff_id,
  source_session_id,source_classroom_diary_id,assessment_note,created_at
) VALUES (
  '019d2000-0012-7000-8000-000000000001','019d2000-0010-7000-8000-000000000001',
  '00000000-0000-7000-8000-000000002822','2026-08-23T10:00:00.000Z',
  '019d2000-0006-7000-8000-000000000001',NULL,NULL,'Synthetic staging milestone 2','2026-08-23T10:00:00.000Z'
);

INSERT OR IGNORE INTO piano_milestone_achievements(
  id,student_repertoire_progress_id,progression_milestone_id,achieved_at,assessed_by_staff_id,
  source_session_id,source_classroom_diary_id,assessment_note,created_at
) VALUES (
  '019d2000-0013-7000-8000-000000000001','019d2000-0010-7000-8000-000000000001',
  '00000000-0000-7000-8000-000000002823','2026-08-26T10:00:00.000Z',
  '019d2000-0006-7000-8000-000000000001',NULL,NULL,'Synthetic staging milestone 3','2026-08-26T10:00:00.000Z'
);
