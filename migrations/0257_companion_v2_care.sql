-- PAP-3166. Additive Companion V2 Care & Progression state and immutable event receipts.
-- Reuses pinoria_companion_grants, pinoria_companion_scope, pinoria_garden_inventory, and audit_events.
CREATE TABLE pinoria_companion_v2_states (
  grant_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_companion_grants(id),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id),
  center_id TEXT NOT NULL REFERENCES centers(id),
  gender TEXT NOT NULL DEFAULT 'F' CHECK(gender IN ('F','M')),
  level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 90),
  xp INTEGER NOT NULL DEFAULT 0 CHECK(xp>=0),
  bond INTEGER NOT NULL DEFAULT 0 CHECK(bond BETWEEN 0 AND 100),
  bond_tier INTEGER NOT NULL DEFAULT 1 CHECK(bond_tier BETWEEN 1 AND 5),
  current_form TEXT NOT NULL CHECK(length(trim(current_form)) BETWEEN 1 AND 120),
  display_form TEXT NOT NULL CHECK(length(trim(display_form)) BETWEEN 1 AND 120),
  open_forms_json TEXT NOT NULL CHECK(json_valid(open_forms_json)),
  nickname TEXT NOT NULL DEFAULT '' CHECK(length(nickname)<=36),
  slot TEXT NOT NULL DEFAULT 'idle' CHECK(slot IN ('idle','garden','avatar')),
  traded INTEGER NOT NULL DEFAULT 0 CHECK(traded IN (0,1)),
  released_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  updated_at TEXT NOT NULL
);
CREATE INDEX companion_v2_states_owner ON pinoria_companion_v2_states(student_profile_id,center_id,slot);

CREATE TABLE pinoria_companion_v2_events (
  id TEXT PRIMARY KEY NOT NULL,
  grant_id TEXT NOT NULL REFERENCES pinoria_companion_grants(id),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id),
  center_id TEXT NOT NULL REFERENCES centers(id),
  idempotency_key TEXT NOT NULL CHECK(length(trim(idempotency_key)) BETWEEN 1 AND 160),
  action TEXT NOT NULL CHECK(action IN ('FEED','BOND','EVOLVE','DISPLAY','NICKNAME','ASSIGN','RELEASE')),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  actor_id TEXT NOT NULL CHECK(length(trim(actor_id)) BETWEEN 1 AND 160),
  created_at TEXT NOT NULL,
  UNIQUE(student_profile_id,idempotency_key)
);
CREATE INDEX companion_v2_events_grant ON pinoria_companion_v2_events(grant_id,created_at);

CREATE TRIGGER companion_v2_events_no_update BEFORE UPDATE ON pinoria_companion_v2_events
BEGIN SELECT RAISE(ABORT,'COMPANION_EVENT_IMMUTABLE'); END;
CREATE TRIGGER companion_v2_events_no_delete BEFORE DELETE ON pinoria_companion_v2_events
BEGIN SELECT RAISE(ABORT,'COMPANION_EVENT_IMMUTABLE'); END;
