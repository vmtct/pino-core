-- PAP-2287 · PLT-LEAD M2 additive household foundation.
-- Acquisition candidates are NOT canonical Persons or Guardians.
ALTER TABLE acquisition_leads ADD COLUMN contact_display_name TEXT CHECK (contact_display_name IS NULL OR length(trim(contact_display_name)) BETWEEN 1 AND 160);
ALTER TABLE acquisition_leads ADD COLUMN primary_contact_member_id TEXT;
ALTER TABLE acquisition_leads ADD COLUMN created_by TEXT;
ALTER TABLE acquisition_leads ADD COLUMN updated_by TEXT;

CREATE TABLE acquisition_lead_members (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  lead_id TEXT NOT NULL REFERENCES acquisition_leads(id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 160),
  intended_roles_json TEXT NOT NULL CHECK(json_valid(intended_roles_json) AND json_type(intended_roles_json)='array' AND json_array_length(intended_roles_json) BETWEEN 1 AND 3),
  gender TEXT CHECK(gender IS NULL OR gender IN ('MALE','FEMALE','OTHER','UNSPECIFIED')),
  birth_precision TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK(birth_precision IN ('UNKNOWN','YEAR','MONTH','FULL')),
  birth_year INTEGER CHECK(birth_year IS NULL OR birth_year BETWEEN 1900 AND 2200),
  birth_month INTEGER CHECK(birth_month IS NULL OR birth_month BETWEEN 1 AND 12),
  birth_day INTEGER CHECK(birth_day IS NULL OR birth_day BETWEEN 1 AND 31),
  reported_age INTEGER CHECK(reported_age IS NULL OR reported_age BETWEEN 0 AND 120),
  age_observed_at TEXT,
  interest_kinds_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(interest_kinds_json) AND json_type(interest_kinds_json)='array' AND json_array_length(interest_kinds_json)<=4),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','RETIRED')),
  retired_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  UNIQUE(lead_id,id),
  CHECK((birth_precision='UNKNOWN' AND birth_year IS NULL AND birth_month IS NULL AND birth_day IS NULL)
     OR (birth_precision='YEAR' AND birth_year IS NOT NULL AND birth_month IS NULL AND birth_day IS NULL)
     OR (birth_precision='MONTH' AND birth_year IS NOT NULL AND birth_month IS NOT NULL AND birth_day IS NULL)
     OR (birth_precision='FULL' AND birth_year IS NOT NULL AND birth_month IS NOT NULL AND birth_day IS NOT NULL)),
  CHECK((reported_age IS NULL AND age_observed_at IS NULL) OR (reported_age IS NOT NULL AND age_observed_at IS NOT NULL)),
  CHECK(reported_age IS NULL OR birth_precision='UNKNOWN'),
  CHECK(reported_age IS NULL OR typeof(reported_age)='integer'),
  CHECK(birth_precision<>'FULL' OR date(printf('%04d-%02d-%02d',birth_year,birth_month,birth_day),'+0 days')=printf('%04d-%02d-%02d',birth_year,birth_month,birth_day)),
  CHECK((status='ACTIVE' AND retired_at IS NULL) OR (status='RETIRED' AND retired_at IS NOT NULL))
);
CREATE INDEX idx_acquisition_lead_members_lead ON acquisition_lead_members(lead_id,status,created_at);
CREATE TRIGGER acquisition_lead_members_no_delete BEFORE DELETE ON acquisition_lead_members BEGIN SELECT RAISE(ABORT,'ACQUISITION_LEAD_MEMBER_DELETE_FORBIDDEN'); END;
CREATE TRIGGER acquisition_leads_primary_member_guard BEFORE UPDATE OF primary_contact_member_id ON acquisition_leads
WHEN NEW.primary_contact_member_id IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM acquisition_lead_members m WHERE m.id=NEW.primary_contact_member_id AND m.lead_id=NEW.id AND m.status='ACTIVE'
) BEGIN SELECT RAISE(ABORT,'ACQUISITION_PRIMARY_MEMBER_INVALID'); END;

CREATE TABLE acquisition_lead_relationship_intents (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 lead_id TEXT NOT NULL REFERENCES acquisition_leads(id) ON DELETE RESTRICT,
 from_member_id TEXT NOT NULL,
 to_member_id TEXT NOT NULL,
 relation_label TEXT NOT NULL CHECK(length(trim(relation_label)) BETWEEN 1 AND 120),
 status TEXT NOT NULL CHECK(status IN ('DECLARED','CONFIRMED','RETIRED')),
 confirmed_at TEXT,
 confirmed_by TEXT,
 retired_at TEXT,
 created_at TEXT NOT NULL,
 created_by TEXT,
 updated_at TEXT NOT NULL,
 updated_by TEXT,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 FOREIGN KEY(lead_id,from_member_id) REFERENCES acquisition_lead_members(lead_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(lead_id,to_member_id) REFERENCES acquisition_lead_members(lead_id,id) ON DELETE RESTRICT,
 CHECK(from_member_id<>to_member_id),
 CHECK((status='CONFIRMED' AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL AND retired_at IS NULL)
 OR (status='DECLARED' AND confirmed_at IS NULL AND confirmed_by IS NULL AND retired_at IS NULL)
 OR (status='RETIRED' AND retired_at IS NOT NULL)),
 CHECK((confirmed_at IS NULL AND confirmed_by IS NULL) OR (confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL))
);
CREATE INDEX idx_acquisition_lead_relationships_lead ON acquisition_lead_relationship_intents(lead_id,status);
CREATE TRIGGER acquisition_lead_relationships_no_delete BEFORE DELETE ON acquisition_lead_relationship_intents BEGIN SELECT RAISE(ABORT,'ACQUISITION_LEAD_RELATION_DELETE_FORBIDDEN'); END;

-- PAP-2376: repeatable household commands, isolated receipt scope, no PII payload.
CREATE TABLE acquisition_lead_command_receipts (
 id TEXT PRIMARY KEY NOT NULL,
 lead_id TEXT NOT NULL REFERENCES acquisition_leads(id) ON DELETE RESTRICT,
 actor_id TEXT NOT NULL,
 operation TEXT NOT NULL,
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 completed_at TEXT NOT NULL,
 UNIQUE(lead_id,actor_id,operation,key_hash)
);
CREATE TRIGGER acquisition_lead_command_receipts_no_update BEFORE UPDATE ON acquisition_lead_command_receipts BEGIN SELECT RAISE(ABORT,'ACQUISITION_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER acquisition_lead_command_receipts_no_delete BEFORE DELETE ON acquisition_lead_command_receipts BEGIN SELECT RAISE(ABORT,'ACQUISITION_RECEIPT_IMMUTABLE'); END;

CREATE TABLE acquisition_lead_create_receipts (
 id TEXT PRIMARY KEY NOT NULL,
 lead_id TEXT NOT NULL REFERENCES acquisition_leads(id) ON DELETE RESTRICT,
 actor_id TEXT NOT NULL,
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 completed_at TEXT NOT NULL,
 UNIQUE(actor_id,key_hash)
);
CREATE TRIGGER acquisition_lead_create_receipts_no_update BEFORE UPDATE ON acquisition_lead_create_receipts BEGIN SELECT RAISE(ABORT,'ACQUISITION_CREATE_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER acquisition_lead_create_receipts_no_delete BEFORE DELETE ON acquisition_lead_create_receipts BEGIN SELECT RAISE(ABORT,'ACQUISITION_CREATE_RECEIPT_IMMUTABLE'); END;

CREATE TRIGGER acquisition_member_enum_insert BEFORE INSERT ON acquisition_lead_members WHEN EXISTS(SELECT 1 FROM json_each(NEW.intended_roles_json) WHERE type<>'text' OR value NOT IN ('PARENT','STUDENT','GUEST')) OR (SELECT count(DISTINCT value) FROM json_each(NEW.intended_roles_json))<>json_array_length(NEW.intended_roles_json) OR EXISTS(SELECT 1 FROM json_each(NEW.interest_kinds_json) WHERE type<>'text' OR value NOT IN ('AFTERSCHOOL_ART','AFTERSCHOOL_PIANO','MYTIME_ACRYLIC','MYTIME_PIANO')) OR (SELECT count(DISTINCT value) FROM json_each(NEW.interest_kinds_json))<>json_array_length(NEW.interest_kinds_json) BEGIN SELECT RAISE(ABORT,'ACQUISITION_MEMBER_ENUM_INVALID'); END;

CREATE TRIGGER acquisition_member_enum_update BEFORE UPDATE OF intended_roles_json,interest_kinds_json ON acquisition_lead_members WHEN EXISTS(SELECT 1 FROM json_each(NEW.intended_roles_json) WHERE type<>'text' OR value NOT IN ('PARENT','STUDENT','GUEST')) OR (SELECT count(DISTINCT value) FROM json_each(NEW.intended_roles_json))<>json_array_length(NEW.intended_roles_json) OR EXISTS(SELECT 1 FROM json_each(NEW.interest_kinds_json) WHERE type<>'text' OR value NOT IN ('AFTERSCHOOL_ART','AFTERSCHOOL_PIANO','MYTIME_ACRYLIC','MYTIME_PIANO')) OR (SELECT count(DISTINCT value) FROM json_each(NEW.interest_kinds_json))<>json_array_length(NEW.interest_kinds_json) BEGIN SELECT RAISE(ABORT,'ACQUISITION_MEMBER_ENUM_INVALID'); END;

CREATE TRIGGER acquisition_member_retire_guard BEFORE UPDATE OF status ON acquisition_lead_members WHEN NEW.status='RETIRED' AND (EXISTS(SELECT 1 FROM acquisition_leads l WHERE l.id=OLD.lead_id AND l.primary_contact_member_id=OLD.id) OR EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=OLD.lead_id AND r.status<>'RETIRED' AND (r.from_member_id=OLD.id OR r.to_member_id=OLD.id))) BEGIN SELECT RAISE(ABORT,'ACQUISITION_MEMBER_REFERENCED'); END;

-- PAP-2376 direct SQL integrity: command layer still owns actor/ACL/CAS.
CREATE UNIQUE INDEX idx_acquisition_relationship_active_pair ON acquisition_lead_relationship_intents(lead_id,from_member_id,to_member_id,relation_label) WHERE status<>'RETIRED';
CREATE TRIGGER acquisition_relationship_endpoint_insert BEFORE INSERT ON acquisition_lead_relationship_intents WHEN NEW.status<>'RETIRED' AND NEW.from_member_id<>NEW.to_member_id AND NOT EXISTS(SELECT 1 FROM acquisition_lead_members a JOIN acquisition_lead_members b ON b.lead_id=a.lead_id WHERE a.lead_id=NEW.lead_id AND a.id=NEW.from_member_id AND b.id=NEW.to_member_id AND a.status='ACTIVE' AND b.status='ACTIVE' AND EXISTS(SELECT 1 FROM json_each(a.intended_roles_json) WHERE value='PARENT') AND (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='STUDENT') OR (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='GUEST') AND ((b.birth_year IS NOT NULL AND date(printf('%04d-%02d-%02d',b.birth_year+18,coalesce(b.birth_month,1),coalesce(b.birth_day,1)),'+0 days',CASE WHEN b.birth_month=2 AND b.birth_day=29 THEN '-1 day' ELSE '+0 days' END)>date(NEW.updated_at)) OR (b.birth_precision='UNKNOWN' AND b.reported_age BETWEEN 0 AND 17 AND julianday(date(NEW.updated_at))-julianday(date(b.age_observed_at)) BETWEEN 0 AND (17-b.reported_age)*365))))) BEGIN SELECT RAISE(ABORT,'ACQUISITION_RELATION_ENDPOINT_INVALID'); END;
CREATE TRIGGER acquisition_relationship_endpoint_update BEFORE UPDATE OF from_member_id,to_member_id,relation_label,status,updated_at ON acquisition_lead_relationship_intents WHEN NEW.status<>'RETIRED' AND NEW.from_member_id<>NEW.to_member_id AND NOT EXISTS(SELECT 1 FROM acquisition_lead_members a JOIN acquisition_lead_members b ON b.lead_id=a.lead_id WHERE a.lead_id=NEW.lead_id AND a.id=NEW.from_member_id AND b.id=NEW.to_member_id AND a.status='ACTIVE' AND b.status='ACTIVE' AND EXISTS(SELECT 1 FROM json_each(a.intended_roles_json) WHERE value='PARENT') AND (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='STUDENT') OR (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='GUEST') AND ((b.birth_year IS NOT NULL AND date(printf('%04d-%02d-%02d',b.birth_year+18,coalesce(b.birth_month,1),coalesce(b.birth_day,1)),'+0 days',CASE WHEN b.birth_month=2 AND b.birth_day=29 THEN '-1 day' ELSE '+0 days' END)>date(NEW.updated_at)) OR (b.birth_precision='UNKNOWN' AND b.reported_age BETWEEN 0 AND 17 AND julianday(date(NEW.updated_at))-julianday(date(b.age_observed_at)) BETWEEN 0 AND (17-b.reported_age)*365))))) BEGIN SELECT RAISE(ABORT,'ACQUISITION_RELATION_ENDPOINT_INVALID'); END;
CREATE TRIGGER acquisition_member_role_reference_guard BEFORE UPDATE OF intended_roles_json,birth_precision,birth_year,birth_month,birth_day,reported_age,age_observed_at ON acquisition_lead_members WHEN (NOT EXISTS(SELECT 1 FROM json_each(NEW.intended_roles_json) WHERE value='PARENT') AND EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=OLD.lead_id AND r.from_member_id=OLD.id AND r.status<>'RETIRED')) OR (NOT coalesce((EXISTS(SELECT 1 FROM json_each(NEW.intended_roles_json) WHERE value='STUDENT') OR (EXISTS(SELECT 1 FROM json_each(NEW.intended_roles_json) WHERE value='GUEST') AND ((NEW.birth_year IS NOT NULL AND date(printf('%04d-%02d-%02d',NEW.birth_year+18,coalesce(NEW.birth_month,1),coalesce(NEW.birth_day,1)),'+0 days',CASE WHEN NEW.birth_month=2 AND NEW.birth_day=29 THEN '-1 day' ELSE '+0 days' END)>date(NEW.updated_at)) OR (NEW.birth_precision='UNKNOWN' AND NEW.reported_age BETWEEN 0 AND 17 AND julianday(date(NEW.updated_at))-julianday(date(NEW.age_observed_at)) BETWEEN 0 AND (17-NEW.reported_age)*365)))),0) AND EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=OLD.lead_id AND r.to_member_id=OLD.id AND r.status<>'RETIRED')) BEGIN SELECT RAISE(ABORT,'ACQUISITION_MEMBER_RELATION_ROLE_INVALID'); END;
CREATE TRIGGER acquisition_member_identity_immutable BEFORE UPDATE OF id,lead_id ON acquisition_lead_members WHEN NEW.id<>OLD.id OR NEW.lead_id<>OLD.lead_id BEGIN SELECT RAISE(ABORT,'ACQUISITION_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER acquisition_relationship_identity_immutable BEFORE UPDATE OF id,lead_id ON acquisition_lead_relationship_intents WHEN NEW.id<>OLD.id OR NEW.lead_id<>OLD.lead_id BEGIN SELECT RAISE(ABORT,'ACQUISITION_IDENTITY_IMMUTABLE'); END;
