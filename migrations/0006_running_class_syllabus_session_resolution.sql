PRAGMA foreign_keys = ON;

ALTER TABLE running_classes ADD COLUMN recurrence_weekday INTEGER CHECK (recurrence_weekday IS NULL OR recurrence_weekday BETWEEN 0 AND 6);
ALTER TABLE running_classes ADD COLUMN start_local_time TEXT CHECK (start_local_time IS NULL OR start_local_time GLOB '[0-2][0-9]:[0-5][0-9]');
ALTER TABLE running_classes ADD COLUMN end_local_time TEXT CHECK (end_local_time IS NULL OR end_local_time GLOB '[0-2][0-9]:[0-5][0-9]');
ALTER TABLE running_classes ADD COLUMN default_capacity INTEGER CHECK (default_capacity IS NULL OR default_capacity > 0);

CREATE TRIGGER running_class_schedule_insert BEFORE INSERT ON running_classes
WHEN NEW.path_program_id IS NULL OR NEW.recurrence_weekday IS NULL OR NEW.start_local_time IS NULL
  OR NEW.end_local_time IS NULL OR NEW.default_capacity IS NULL OR NEW.end_local_time <= NEW.start_local_time
BEGIN SELECT RAISE(ABORT,'RUNNING_CLASS_INVALID_SCHEDULE'); END;

CREATE TRIGGER running_class_schedule_update BEFORE UPDATE OF path_program_id,recurrence_weekday,start_local_time,end_local_time,default_capacity ON running_classes
WHEN NEW.path_program_id IS NULL OR NEW.recurrence_weekday IS NULL OR NEW.start_local_time IS NULL
  OR NEW.end_local_time IS NULL OR NEW.default_capacity IS NULL OR NEW.end_local_time <= NEW.start_local_time
BEGIN SELECT RAISE(ABORT,'RUNNING_CLASS_INVALID_SCHEDULE'); END;

CREATE TABLE syllabi (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  curriculum_week INTEGER NOT NULL CHECK (curriculum_week > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  short_description TEXT CHECK (short_description IS NULL OR length(short_description) <= 500),
  public_description TEXT CHECK (public_description IS NULL OR length(public_description) <= 4000),
  skill_summary TEXT CHECK (skill_summary IS NULL OR length(skill_summary) <= 2000),
  keywords TEXT CHECK (keywords IS NULL OR length(keywords) <= 1000),
  age_min INTEGER CHECK (age_min IS NULL OR age_min >= 0),
  age_max INTEGER CHECK (age_max IS NULL OR age_max >= 0),
  thumbnail_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  cover_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  publication_status TEXT NOT NULL DEFAULT 'draft' CHECK (publication_status IN ('draft','published','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (age_min IS NULL OR age_max IS NULL OR age_max >= age_min),
  UNIQUE(path_program_id,curriculum_week)
);
CREATE INDEX idx_syllabi_public ON syllabi(path_program_id,publication_status,curriculum_week);

ALTER TABLE sessions ADD COLUMN syllabus_id TEXT REFERENCES syllabi(id) ON DELETE RESTRICT;
ALTER TABLE sessions ADD COLUMN local_date TEXT CHECK (local_date IS NULL OR local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
ALTER TABLE sessions ADD COLUMN capacity_override INTEGER CHECK (capacity_override IS NULL OR capacity_override > 0);
CREATE INDEX idx_sessions_syllabus ON sessions(syllabus_id,starts_at);

DROP TRIGGER capacity_hold_validate_insert;
DROP TRIGGER capacity_hold_reacquire;
DROP TRIGGER session_capacity_floor;

CREATE TRIGGER capacity_hold_validate_insert BEFORE INSERT ON capacity_holds BEGIN
  SELECT RAISE(ABORT,'SESSION_NOT_OPEN') WHERE NOT EXISTS (
    SELECT 1 FROM sessions s WHERE s.id=NEW.session_id AND s.status='open'
      AND unixepoch(NEW.created_at) BETWEEN unixepoch(s.booking_opens_at) AND unixepoch(s.booking_closes_at)
      AND (NEW.status='confirmed' OR unixepoch(NEW.expires_at)<=unixepoch(s.booking_closes_at))
      AND ((NEW.source_type='public_registration' AND EXISTS(SELECT 1 FROM lead_public_registrations r WHERE r.id=NEW.public_registration_id AND r.session_id=s.id))
        OR (NEW.source_type='booking' AND EXISTS(SELECT 1 FROM bookings b JOIN booking_access_decisions d ON d.booking_id=b.id WHERE b.id=NEW.booking_id AND b.session_id=s.id)))
  );
  SELECT RAISE(ABORT,'SESSION_FULL') WHERE NEW.quantity + COALESCE((
    SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=NEW.session_id
      AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch(NEW.created_at)))
    ),0) > (SELECT COALESCE(s.capacity_override,rc.default_capacity,s.capacity) FROM sessions s LEFT JOIN running_classes rc ON rc.id=s.running_class_id WHERE s.id=NEW.session_id);
END;

CREATE TRIGGER capacity_hold_reacquire BEFORE UPDATE OF status ON capacity_holds
WHEN NEW.status='confirmed' AND OLD.status='active' AND unixepoch(OLD.expires_at)<=unixepoch(NEW.confirmed_at)
BEGIN
  SELECT RAISE(ABORT,'SESSION_FULL') WHERE 1 + COALESCE((SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=NEW.session_id AND h.id<>NEW.id
    AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch(NEW.confirmed_at)))),0)
    > (SELECT COALESCE(s.capacity_override,rc.default_capacity,s.capacity) FROM sessions s LEFT JOIN running_classes rc ON rc.id=s.running_class_id WHERE s.id=NEW.session_id);
END;

CREATE TRIGGER session_capacity_floor BEFORE UPDATE OF capacity,capacity_override ON sessions BEGIN
  SELECT RAISE(ABORT,'CAPACITY_BELOW_ALLOCATIONS') WHERE COALESCE(NEW.capacity_override,(SELECT default_capacity FROM running_classes WHERE id=NEW.running_class_id),NEW.capacity)
    < COALESCE((SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=OLD.id
      AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch('now')))),0);
END;

CREATE TRIGGER running_class_capacity_floor BEFORE UPDATE OF default_capacity ON running_classes
WHEN NEW.default_capacity < OLD.default_capacity BEGIN
  SELECT RAISE(ABORT,'CAPACITY_BELOW_ALLOCATIONS') WHERE EXISTS (
    SELECT 1 FROM sessions s WHERE s.running_class_id=NEW.id AND s.capacity_override IS NULL
      AND NEW.default_capacity < COALESCE((SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=s.id
        AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch('now')))),0)
  );
END;
