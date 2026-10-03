PRAGMA foreign_keys = ON;

CREATE TABLE acquisition_intent_crm_profiles (
  intent_id TEXT PRIMARY KEY NOT NULL REFERENCES acquisition_intents(id) ON DELETE RESTRICT,
  interest_area TEXT NOT NULL DEFAULT 'GENERAL' CHECK (interest_area IN ('GENERAL','ART','PIANO','OPEN_STUDIO','PROGRAM','OTHER')),
  path_program_id TEXT REFERENCES path_programs(id) ON DELETE RESTRICT,
  product_plan_id TEXT REFERENCES product_plans(id) ON DELETE RESTRICT,
  preferred_center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  owner_staff_member_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  next_follow_up_at TEXT,
  qualification_status TEXT NOT NULL DEFAULT 'UNQUALIFIED' CHECK (qualification_status IN ('UNQUALIFIED','QUALIFIED','NOT_A_FIT')),
  qualification_reason TEXT CHECK (qualification_reason IS NULL OR length(trim(qualification_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK (qualification_status <> 'NOT_A_FIT' OR qualification_reason IS NOT NULL),
  CHECK (next_follow_up_at IS NULL OR length(trim(next_follow_up_at)) BETWEEN 20 AND 64)
);

INSERT INTO acquisition_intent_crm_profiles(
  intent_id,interest_area,created_at,updated_at,version
)
SELECT id,
  CASE intent_kind WHEN 'OPEN_STUDIO' THEN 'OPEN_STUDIO' WHEN 'PROGRAM_INTEREST' THEN 'PROGRAM' ELSE 'GENERAL' END,
  created_at,updated_at,1
FROM acquisition_intents;

CREATE INDEX idx_acquisition_crm_followup
  ON acquisition_intent_crm_profiles(next_follow_up_at,qualification_status,owner_staff_member_id);
CREATE INDEX idx_acquisition_crm_owner
  ON acquisition_intent_crm_profiles(owner_staff_member_id,updated_at DESC);

CREATE TABLE acquisition_intent_activities (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  intent_id TEXT NOT NULL REFERENCES acquisition_intents(id) ON DELETE RESTRICT,
  activity_kind TEXT NOT NULL CHECK (activity_kind IN ('NOTE','CONTACT_OUTCOME')),
  contact_outcome TEXT CHECK (contact_outcome IS NULL OR contact_outcome IN ('CONNECTED','NO_ANSWER','CALL_BACK','NOT_INTERESTED','OTHER')),
  note TEXT CHECK (note IS NULL OR length(trim(note)) BETWEEN 1 AND 2000),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK (
    (activity_kind='NOTE' AND note IS NOT NULL AND contact_outcome IS NULL)
    OR
    (activity_kind='CONTACT_OUTCOME' AND contact_outcome IS NOT NULL)
  )
);

CREATE INDEX idx_acquisition_intent_activities_timeline
  ON acquisition_intent_activities(intent_id,created_at DESC,id DESC);

CREATE TRIGGER acquisition_intent_crm_profile_key_immutable
BEFORE UPDATE OF intent_id,created_at ON acquisition_intent_crm_profiles
BEGIN SELECT RAISE(ABORT,'ACQUISITION_CRM_PROFILE_KEY_IMMUTABLE'); END;

CREATE TRIGGER acquisition_intent_crm_profile_no_delete
BEFORE DELETE ON acquisition_intent_crm_profiles
BEGIN SELECT RAISE(ABORT,'ACQUISITION_CRM_PROFILE_DELETE_FORBIDDEN'); END;

CREATE TRIGGER acquisition_intent_activity_immutable
BEFORE UPDATE ON acquisition_intent_activities
BEGIN SELECT RAISE(ABORT,'ACQUISITION_CRM_ACTIVITY_IMMUTABLE'); END;

CREATE TRIGGER acquisition_intent_activity_no_delete
BEFORE DELETE ON acquisition_intent_activities
BEGIN SELECT RAISE(ABORT,'ACQUISITION_CRM_ACTIVITY_DELETE_FORBIDDEN'); END;
