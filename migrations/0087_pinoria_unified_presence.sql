-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

-- Unified actor-transition history. Source rows remain owned by Participation and
-- Workforce; this table records only Pinoria presentation transitions.
CREATE TABLE pinoria_presence_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('ARRIVAL','DEPARTURE')),
  actor_type TEXT NOT NULL CHECK(actor_type IN ('LEARNER','STAFF')),
  source_type TEXT NOT NULL CHECK(source_type IN ('STUDENT_VISIT','TIMEKEEPING_SESSION')),
  source_id TEXT NOT NULL CHECK(length(source_id)=36 AND lower(source_id)=source_id AND substr(source_id,15,1)='7'),
  pinoria_self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  occurred_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_pinoria_presence_source_event
  ON pinoria_presence_events(source_type,source_id,event_type);
CREATE INDEX idx_pinoria_presence_center_cursor
  ON pinoria_presence_events(center_id,sequence);
CREATE INDEX idx_pinoria_presence_self_time
  ON pinoria_presence_events(pinoria_self_id,occurred_at,id);
CREATE TRIGGER pinoria_presence_event_update_guard
BEFORE UPDATE ON pinoria_presence_events
BEGIN SELECT RAISE(ABORT,'PINORIA_PRESENCE_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_presence_event_delete_guard
BEFORE DELETE ON pinoria_presence_events
BEGIN SELECT RAISE(ABORT,'PINORIA_PRESENCE_EVENT_IMMUTABLE'); END;

-- Cursor stream can tell TV to re-read the canonical snapshot when a Self moves
-- 1 -> N or N -> 1 sources without replaying an ARRIVAL/DEPARTURE hero scene.
CREATE TABLE pinoria_presence_projection_stream (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  stream_kind TEXT NOT NULL CHECK(stream_kind IN ('PRESENCE_EVENT','RECONCILE_REQUIRED')),
  presence_event_id TEXT REFERENCES pinoria_presence_events(id) ON DELETE RESTRICT,
  pinoria_self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL CHECK(source_type IN ('STUDENT_VISIT','TIMEKEEPING_SESSION')),
  source_id TEXT NOT NULL CHECK(length(source_id)=36 AND lower(source_id)=source_id AND substr(source_id,15,1)='7'),
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK((stream_kind='PRESENCE_EVENT' AND presence_event_id IS NOT NULL) OR (stream_kind='RECONCILE_REQUIRED' AND presence_event_id IS NULL))
);
CREATE UNIQUE INDEX idx_pinoria_presence_projection_event
  ON pinoria_presence_projection_stream(presence_event_id) WHERE presence_event_id IS NOT NULL;
CREATE INDEX idx_pinoria_presence_projection_center_cursor
  ON pinoria_presence_projection_stream(center_id,sequence);
CREATE TRIGGER pinoria_presence_projection_update_guard
BEFORE UPDATE ON pinoria_presence_projection_stream
BEGIN SELECT RAISE(ABORT,'PINORIA_PRESENCE_PROJECTION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_presence_projection_delete_guard
BEFORE DELETE ON pinoria_presence_projection_stream
BEGIN SELECT RAISE(ABORT,'PINORIA_PRESENCE_PROJECTION_IMMUTABLE'); END;

-- Compatibility bridge for the migration-to-runtime cutover. Legacy Core writes only
-- pinoria_house_events; the new runtime temporarily disables this flag inside the same
-- atomic House batch while it writes the richer unified-presence transition itself.
CREATE TABLE pinoria_presence_legacy_bridge (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
);
INSERT INTO pinoria_presence_legacy_bridge(singleton,enabled) VALUES(1,1);

CREATE TRIGGER pinoria_presence_legacy_house_event_bridge
AFTER INSERT ON pinoria_house_events
WHEN COALESCE((SELECT enabled FROM pinoria_presence_legacy_bridge WHERE singleton=1),0)=1
BEGIN
  INSERT INTO persons(id,created_at,updated_at,version)
  SELECT
    substr(NEW.student_profile_id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(NEW.student_profile_id,36,1)) % 16)+1,1),
    NEW.created_at,NEW.created_at,1
  WHERE NOT EXISTS (
    SELECT 1 FROM person_student_profile_links WHERE student_profile_id=NEW.student_profile_id
  );

  INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at)
  SELECT
    NEW.student_profile_id,
    substr(NEW.student_profile_id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(NEW.student_profile_id,36,1)) % 16)+1,1),
    'MIGRATION_STUDENT_COMPAT',
    NEW.created_at
  WHERE NOT EXISTS (
    SELECT 1 FROM person_student_profile_links WHERE student_profile_id=NEW.student_profile_id
  );

  INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version)
  SELECT
    substr(NEW.student_profile_id,1,35) || substr('0123456789abcdef',((instr('0123456789abcdef',substr(NEW.student_profile_id,36,1))+1) % 16)+1,1),
    l.person_id,'ACTIVE',NEW.created_at,NEW.created_at,1
  FROM person_student_profile_links l
  WHERE l.student_profile_id=NEW.student_profile_id
    AND NOT EXISTS (SELECT 1 FROM pinoria_selfs ps WHERE ps.person_id=l.person_id);

  INSERT INTO pinoria_presence_events(
    id,center_id,event_type,actor_type,source_type,source_id,pinoria_self_id,occurred_at,payload_json,created_at
  )
  SELECT NEW.id,NEW.center_id,NEW.event_type,'LEARNER','STUDENT_VISIT',NEW.visit_id,ps.id,NEW.occurred_at,NEW.payload_json,NEW.created_at
  FROM person_student_profile_links l
  JOIN pinoria_selfs ps ON ps.person_id=l.person_id
  WHERE l.student_profile_id=NEW.student_profile_id
    AND NOT (
      EXISTS(
        SELECT 1 FROM student_visits v
        JOIN person_student_profile_links spl ON spl.student_profile_id=v.student_profile_id
        JOIN pinoria_selfs sps ON sps.person_id=spl.person_id
        WHERE sps.id=ps.id AND v.center_id=NEW.center_id AND v.checked_out_at IS NULL AND v.id<>NEW.visit_id
      )
      OR EXISTS(
        SELECT 1 FROM workforce_timekeeping_sessions t
        JOIN person_staff_member_links wpl ON wpl.staff_member_id=t.staff_member_id
        JOIN pinoria_selfs wps ON wps.person_id=wpl.person_id
        WHERE wps.id=ps.id AND t.center_id=NEW.center_id AND t.status='OPEN'
      )
    );

  INSERT INTO pinoria_presence_projection_stream(
    center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at
  )
  SELECT center_id,'PRESENCE_EVENT',id,pinoria_self_id,source_type,source_id,occurred_at,created_at
  FROM pinoria_presence_events
  WHERE id=NEW.id;

  INSERT INTO pinoria_presence_projection_stream(
    center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at
  )
  SELECT NEW.center_id,'RECONCILE_REQUIRED',NULL,ps.id,'STUDENT_VISIT',NEW.visit_id,NEW.occurred_at,NEW.created_at
  FROM person_student_profile_links l
  JOIN pinoria_selfs ps ON ps.person_id=l.person_id
  WHERE l.student_profile_id=NEW.student_profile_id
    AND NOT EXISTS(SELECT 1 FROM pinoria_presence_events WHERE id=NEW.id)
    AND (
      EXISTS(
        SELECT 1 FROM student_visits v
        JOIN person_student_profile_links spl ON spl.student_profile_id=v.student_profile_id
        JOIN pinoria_selfs sps ON sps.person_id=spl.person_id
        WHERE sps.id=ps.id AND v.center_id=NEW.center_id AND v.checked_out_at IS NULL AND v.id<>NEW.visit_id
      )
      OR EXISTS(
        SELECT 1 FROM workforce_timekeeping_sessions t
        JOIN person_staff_member_links wpl ON wpl.staff_member_id=t.staff_member_id
        JOIN pinoria_selfs wps ON wps.person_id=wpl.person_id
        WHERE wps.id=ps.id AND t.center_id=NEW.center_id AND t.status='OPEN'
      )
    );
END;

-- Catch up learner identity created by legacy Core after 0086 committed but before
-- 0087 starts. Use the same deterministic transform as 0086 so this path converges.
INSERT INTO persons(id,created_at,updated_at,version)
SELECT
  substr(s.id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(s.id,36,1)) % 16)+1,1),
  s.created_at,s.updated_at,1
FROM student_profiles s
LEFT JOIN person_student_profile_links l ON l.student_profile_id=s.id
WHERE l.student_profile_id IS NULL;

INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at)
SELECT
  s.id,
  substr(s.id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(s.id,36,1)) % 16)+1,1),
  'MIGRATION_STUDENT_COMPAT',
  s.updated_at
FROM student_profiles s
LEFT JOIN person_student_profile_links l ON l.student_profile_id=s.id
WHERE l.student_profile_id IS NULL;

INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version)
SELECT
  substr(s.id,1,35) || substr('0123456789abcdef',((instr('0123456789abcdef',substr(s.id,36,1))+1) % 16)+1,1),
  l.person_id,'ACTIVE',s.created_at,s.updated_at,1
FROM student_profiles s
JOIN person_student_profile_links l ON l.student_profile_id=s.id
LEFT JOIN pinoria_selfs ps ON ps.person_id=l.person_id
WHERE ps.id IS NULL;

UPDATE pinoria_characters
SET pinoria_self_id=(
  SELECT ps.id
  FROM person_student_profile_links l
  JOIN pinoria_selfs ps ON ps.person_id=l.person_id
  WHERE l.student_profile_id=pinoria_characters.student_profile_id
)
WHERE pinoria_self_id IS NULL;

-- Before Staff presence existed every legacy learner House event was necessarily an
-- actor transition. Preserve its payload and sequence order in the unified stream.
INSERT INTO pinoria_presence_events(
  id,center_id,event_type,actor_type,source_type,source_id,pinoria_self_id,occurred_at,payload_json,created_at
)
SELECT e.id,e.center_id,e.event_type,'LEARNER','STUDENT_VISIT',e.visit_id,ps.id,e.occurred_at,e.payload_json,e.created_at
FROM pinoria_house_events e
JOIN person_student_profile_links l ON l.student_profile_id=e.student_profile_id
JOIN pinoria_selfs ps ON ps.person_id=l.person_id
ORDER BY e.sequence;

INSERT INTO pinoria_presence_projection_stream(
  center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at
)
SELECT center_id,'PRESENCE_EVENT',id,pinoria_self_id,source_type,source_id,occurred_at,created_at
FROM pinoria_presence_events
ORDER BY sequence;

-- 0087 now owns cutover compatibility through pinoria_presence_legacy_house_event_bridge.
DROP TRIGGER person_student_identity_cutover_insert_v0086;
