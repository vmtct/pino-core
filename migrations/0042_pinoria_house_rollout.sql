-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE access_staff_pin_credentials (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  login_identifier TEXT NOT NULL UNIQUE CHECK(length(login_identifier) BETWEEN 3 AND 320 AND login_identifier=lower(trim(login_identifier))),
  pin_hash TEXT NOT NULL CHECK(length(pin_hash)>=43),
  pin_salt TEXT NOT NULL CHECK(length(pin_salt)>=22),
  pepper_version INTEGER NOT NULL DEFAULT 1 CHECK(pepper_version=1),
  failed_attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(failed_attempt_count BETWEEN 0 AND 5),
  locked_until TEXT,
  configured_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE TABLE access_staff_pin_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND token_hash=lower(token_hash)),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK(expires_at>issued_at),
  last_used_at TEXT NOT NULL,
  revoked_at TEXT,
  revocation_reason TEXT CHECK(revocation_reason IS NULL OR length(trim(revocation_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND revocation_reason IS NOT NULL))
);
CREATE INDEX idx_access_staff_pin_sessions_user_active ON access_staff_pin_sessions(user_id,expires_at) WHERE revoked_at IS NULL;
CREATE TRIGGER access_staff_pin_session_identity_immutable BEFORE UPDATE ON access_staff_pin_sessions WHEN
  NEW.id<>OLD.id OR NEW.user_id<>OLD.user_id OR NEW.token_hash<>OLD.token_hash OR NEW.issued_at<>OLD.issued_at OR NEW.expires_at<>OLD.expires_at OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1
BEGIN SELECT RAISE(ABORT,'ACCESS_STAFF_PIN_SESSION_IMMUTABLE'); END;
CREATE TRIGGER access_staff_pin_session_delete_guard BEFORE DELETE ON access_staff_pin_sessions BEGIN SELECT RAISE(ABORT,'ACCESS_STAFF_PIN_SESSION_IMMUTABLE'); END;

CREATE TABLE pinoria_character_presets (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  preset_key TEXT NOT NULL UNIQUE CHECK(length(trim(preset_key)) BETWEEN 1 AND 80),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 120),
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','ARCHIVED')),
  sort_order INTEGER NOT NULL UNIQUE CHECK(sort_order BETWEEN 1 AND 10),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE TABLE pinoria_characters (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL UNIQUE REFERENCES student_profiles(id) ON DELETE RESTRICT,
  source_preset_id TEXT NOT NULL REFERENCES pinoria_character_presets(id) ON DELETE RESTRICT,
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE TRIGGER pinoria_character_delete_guard BEFORE DELETE ON pinoria_characters BEGIN SELECT RAISE(ABORT,'PINORIA_CHARACTER_IMMUTABLE'); END;

CREATE TABLE pinoria_house_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('ARRIVAL','DEPARTURE')),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  character_id TEXT NOT NULL REFERENCES pinoria_characters(id) ON DELETE RESTRICT,
  occurred_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_pinoria_house_events_visit_type ON pinoria_house_events(visit_id,event_type);
CREATE INDEX idx_pinoria_house_events_center_cursor ON pinoria_house_events(center_id,sequence);
CREATE TRIGGER pinoria_house_event_immutable BEFORE UPDATE ON pinoria_house_events BEGIN SELECT RAISE(ABORT,'PINORIA_HOUSE_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_house_event_delete_guard BEFORE DELETE ON pinoria_house_events BEGIN SELECT RAISE(ABORT,'PINORIA_HOUSE_EVENT_IMMUTABLE'); END;

INSERT INTO pinoria_character_presets(id,preset_key,display_name,config_json,status,sort_order,created_at,updated_at,version) VALUES
('019c0000-0001-7000-8000-000000000001','mori-sky','Mori Sky','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-01/v001/layer.png","outfit":"pinoria/assets/base-body-01/v001/layer.png","back":"pinoria/assets/hologram-wings/v001/layer.png"}','ACTIVE',1,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-0002-7000-8000-000000000002','mori-piano','Mori Piano','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-02/v001/layer.png","outfit":"pinoria/assets/piano-outfit-01/v001/layer.png"}','ACTIVE',2,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-0003-7000-8000-000000000003','mori-paint','Mori Paint','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-03/v001/layer.png","outfit":"pinoria/assets/painting-outfit-01/v001/layer.png"}','ACTIVE',3,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-0004-7000-8000-000000000004','mori-spark','Mori Spark','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-04/v001/layer.png","outfit":"pinoria/assets/painting-outfit-02/v001/layer.png","back":"pinoria/assets/hologram-wings/v001/layer.png"}','ACTIVE',4,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-0005-7000-8000-000000000005','pino-sun','Pino Sun','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-01/v001/layer.png","outfit":"pinoria/assets/painting-outfit-02/v001/layer.png"}','ACTIVE',5,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-0006-7000-8000-000000000006','pino-moon','Pino Moon','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-02/v001/layer.png","outfit":"pinoria/assets/base-body-01/v001/layer.png","back":"pinoria/assets/hologram-wings/v001/layer.png"}','ACTIVE',6,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-0007-7000-8000-000000000007','pino-bloom','Pino Bloom','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-03/v001/layer.png","outfit":"pinoria/assets/piano-outfit-01/v001/layer.png","back":"pinoria/assets/hologram-wings/v001/layer.png"}','ACTIVE',7,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-0008-7000-8000-000000000008','pino-wave','Pino Wave','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-04/v001/layer.png","outfit":"pinoria/assets/painting-outfit-01/v001/layer.png"}','ACTIVE',8,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-0009-7000-8000-000000000009','pino-star','Pino Star','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-01/v001/layer.png","outfit":"pinoria/assets/piano-outfit-01/v001/layer.png","back":"pinoria/assets/hologram-wings/v001/layer.png"}','ACTIVE',9,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
('019c0000-000a-7000-8000-00000000000a','pino-cloud','Pino Cloud','{"hair":"pinoria/assets/hair-01/v001/layer.png","face":"pinoria/assets/face-02/v001/layer.png","outfit":"pinoria/assets/painting-outfit-02/v001/layer.png"}','ACTIVE',10,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1);
