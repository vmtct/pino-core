-- Pinoria Companion readiness: Fruit resource, feed lineage, and competency credential. Keep LF line endings.
PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

DROP TRIGGER pinoria_wish_draw_wallet_guard;
DROP TRIGGER pinoria_resource_ledger_update_guard;
DROP TRIGGER pinoria_resource_ledger_delete_guard;
DROP INDEX idx_pinoria_resource_ledger_student;
ALTER TABLE pinoria_resource_ledger RENAME TO pinoria_resource_ledger_0055;
ALTER TABLE pinoria_resource_wallets RENAME TO pinoria_resource_wallets_0055;

CREATE TABLE pinoria_resource_wallets (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  resource_type TEXT NOT NULL CHECK(resource_type IN ('ENERGY_SEED','ECHO_COMMON','ECHO_RARE','ECHO_MYTHIC','FRUIT')),
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  last_mutation_id TEXT CHECK(last_mutation_id IS NULL OR (length(last_mutation_id)=36 AND lower(last_mutation_id)=last_mutation_id AND substr(last_mutation_id,15,1)='7')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(student_profile_id,resource_type)
);
INSERT INTO pinoria_resource_wallets(student_profile_id,resource_type,balance,version,last_mutation_id,created_at,updated_at)
SELECT student_profile_id,resource_type,balance,version,NULL,created_at,updated_at FROM pinoria_resource_wallets_0055;

CREATE TABLE pinoria_resource_ledger (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  resource_type TEXT NOT NULL CHECK(resource_type IN ('ENERGY_SEED','ECHO_COMMON','ECHO_RARE','ECHO_MYTHIC','FRUIT')),
  delta INTEGER NOT NULL CHECK(delta<>0),
  reason TEXT NOT NULL CHECK(reason IN ('ATTENDANCE','WEEKLY_MISSION','ARC_COMPLETION','DISCOVERY','EVENT','ADMIN_COMPENSATION','WISH_DRAW','WISH_DUPLICATE','LEARNING_EVIDENCE','COMPANION_FEED')),
  reference_type TEXT NOT NULL CHECK(length(trim(reference_type)) BETWEEN 1 AND 80),
  reference_id TEXT NOT NULL CHECK(length(trim(reference_id)) BETWEEN 1 AND 120),
  balance_after INTEGER NOT NULL CHECK(balance_after>=0),
  created_at TEXT NOT NULL,
  UNIQUE(student_profile_id,resource_type,reason,reference_type,reference_id),
  CHECK(
    (resource_type='ENERGY_SEED' AND ((reason='WISH_DRAW' AND delta<0) OR (reason IN ('ATTENDANCE','WEEKLY_MISSION','ARC_COMPLETION','DISCOVERY','EVENT','ADMIN_COMPENSATION') AND delta>0)))
    OR (resource_type IN ('ECHO_COMMON','ECHO_RARE','ECHO_MYTHIC') AND reason='WISH_DUPLICATE' AND delta>0)
    OR (resource_type='FRUIT' AND ((reason='LEARNING_EVIDENCE' AND delta>0) OR (reason='COMPANION_FEED' AND delta=-1)))
  )
);
INSERT INTO pinoria_resource_ledger SELECT * FROM pinoria_resource_ledger_0055;
DROP TABLE pinoria_resource_ledger_0055;
DROP TABLE pinoria_resource_wallets_0055;
CREATE INDEX idx_pinoria_resource_ledger_student ON pinoria_resource_ledger(student_profile_id,created_at,id);
CREATE TRIGGER pinoria_resource_ledger_update_guard BEFORE UPDATE ON pinoria_resource_ledger
BEGIN SELECT RAISE(ABORT,'PINORIA_RESOURCE_LEDGER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_resource_ledger_delete_guard BEFORE DELETE ON pinoria_resource_ledger
BEGIN SELECT RAISE(ABORT,'PINORIA_RESOURCE_LEDGER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_draw_wallet_guard BEFORE INSERT ON pinoria_wish_draws
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_resource_wallets w WHERE w.student_profile_id=NEW.student_profile_id
    AND w.resource_type='ENERGY_SEED' AND w.version=NEW.wallet_version_before AND w.balance>=NEW.seed_spent
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_WALLET_CONFLICT'); END;

CREATE TABLE pinoria_fruit_grant_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  amount INTEGER NOT NULL CHECK(amount=1),
  resource_ledger_id TEXT NOT NULL UNIQUE REFERENCES pinoria_resource_ledger(id) ON DELETE RESTRICT,
  source_classroom_diary_id TEXT NOT NULL REFERENCES classroom_diaries(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  UNIQUE(student_profile_id,source_classroom_diary_id)
);
CREATE TRIGGER pinoria_fruit_grant_update_guard BEFORE UPDATE ON pinoria_fruit_grant_events BEGIN SELECT RAISE(ABORT,'PINORIA_FRUIT_GRANT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_fruit_grant_delete_guard BEFORE DELETE ON pinoria_fruit_grant_events BEGIN SELECT RAISE(ABORT,'PINORIA_FRUIT_GRANT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_fruit_grant_evidence_guard BEFORE INSERT ON pinoria_fruit_grant_events
WHEN NOT EXISTS(
  SELECT 1 FROM classroom_diaries d
  JOIN session_participations p ON p.id=d.session_participation_id
  JOIN attendance_records a ON a.session_participation_id=p.id
  WHERE d.id=NEW.source_classroom_diary_id AND d.record_state='ACTIVE'
    AND p.student_profile_id=NEW.student_profile_id AND a.status='PRESENT'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_READINESS_EVIDENCE_INVALID'); END;
CREATE TRIGGER pinoria_fruit_grant_ledger_guard BEFORE INSERT ON pinoria_fruit_grant_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_resource_ledger l WHERE l.id=NEW.resource_ledger_id
    AND l.student_profile_id=NEW.student_profile_id AND l.resource_type='FRUIT'
    AND l.reason='LEARNING_EVIDENCE' AND l.delta=NEW.amount
    AND l.reference_type='CLASSROOM_DIARY' AND l.reference_id=NEW.source_classroom_diary_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_FRUIT_GRANT_LEDGER_MISMATCH'); END;

CREATE TABLE pinoria_competency_credentials (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  credential_key TEXT NOT NULL CHECK(credential_key='WATER_SIGIL'),
  source_classroom_diary_id TEXT NOT NULL REFERENCES classroom_diaries(id) ON DELETE RESTRICT,
  assessed_by_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  assessment_note TEXT CHECK(assessment_note IS NULL OR length(trim(assessment_note)) BETWEEN 1 AND 2000),
  awarded_at TEXT NOT NULL,
  UNIQUE(student_profile_id,credential_key)
);
CREATE INDEX idx_pinoria_competency_student ON pinoria_competency_credentials(student_profile_id,credential_key,awarded_at,id);
CREATE TRIGGER pinoria_competency_update_guard BEFORE UPDATE ON pinoria_competency_credentials BEGIN SELECT RAISE(ABORT,'PINORIA_COMPETENCY_CREDENTIAL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_competency_delete_guard BEFORE DELETE ON pinoria_competency_credentials BEGIN SELECT RAISE(ABORT,'PINORIA_COMPETENCY_CREDENTIAL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_competency_evidence_guard BEFORE INSERT ON pinoria_competency_credentials
WHEN NOT EXISTS(
  SELECT 1 FROM classroom_diaries d
  JOIN session_participations p ON p.id=d.session_participation_id
  JOIN attendance_records a ON a.session_participation_id=p.id
  WHERE d.id=NEW.source_classroom_diary_id AND d.record_state='ACTIVE'
    AND p.student_profile_id=NEW.student_profile_id AND a.status='PRESENT'
) OR NOT EXISTS(
  SELECT 1 FROM workforce_staff_members s WHERE s.id=NEW.assessed_by_staff_id AND s.status='active'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_READINESS_EVIDENCE_INVALID'); END;

CREATE TABLE pinoria_companion_feed_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  companion_id TEXT NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  materialization_level INTEGER NOT NULL CHECK(materialization_level IN (1,2)),
  stage_feed_number INTEGER NOT NULL CHECK(stage_feed_number>=1),
  resource_ledger_id TEXT NOT NULL UNIQUE REFERENCES pinoria_resource_ledger(id) ON DELETE RESTRICT,
  fed_at TEXT NOT NULL,
  UNIQUE(companion_id,materialization_level,stage_feed_number)
);
CREATE INDEX idx_pinoria_companion_feed_history ON pinoria_companion_feed_events(companion_id,materialization_level,stage_feed_number);
CREATE TRIGGER pinoria_companion_feed_update_guard BEFORE UPDATE ON pinoria_companion_feed_events BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_IMMUTABLE'); END;
CREATE TRIGGER pinoria_companion_feed_delete_guard BEFORE DELETE ON pinoria_companion_feed_events BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_IMMUTABLE'); END;
CREATE TRIGGER pinoria_companion_feed_context_guard BEFORE INSERT ON pinoria_companion_feed_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_companions c
  JOIN pinoria_companion_progression p ON p.companion_id=c.id
  JOIN student_visits v ON v.id=NEW.visit_id
  WHERE c.id=NEW.companion_id AND c.student_profile_id=NEW.student_profile_id AND c.status='ACTIVE'
    AND p.materialization_level=NEW.materialization_level AND p.state='GROWING'
    AND p.stage_feed_count+1=NEW.stage_feed_number
    AND v.student_profile_id=NEW.student_profile_id AND v.checked_out_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_CONTEXT_INVALID'); END;
CREATE TRIGGER pinoria_companion_feed_ledger_guard BEFORE INSERT ON pinoria_companion_feed_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_resource_ledger l WHERE l.id=NEW.resource_ledger_id AND l.student_profile_id=NEW.student_profile_id
    AND l.resource_type='FRUIT' AND l.reason='COMPANION_FEED' AND l.delta=-1 AND l.reference_type='COMPANION_FEED_EVENT' AND l.reference_id=NEW.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_LEDGER_MISMATCH'); END;

CREATE TRIGGER pinoria_companion_progress_feed_event_guard BEFORE UPDATE ON pinoria_companion_progression
WHEN NEW.stage_feed_count>OLD.stage_feed_count AND NOT EXISTS(
  SELECT 1 FROM pinoria_companion_feed_events f WHERE f.companion_id=NEW.companion_id
    AND f.materialization_level=OLD.materialization_level AND f.stage_feed_number=NEW.stage_feed_count
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_EVENT_REQUIRED'); END;
CREATE TRIGGER pinoria_companion_feed_progress_after_insert AFTER INSERT ON pinoria_companion_feed_events
BEGIN
  UPDATE pinoria_companion_progression SET
    stage_feed_count=NEW.stage_feed_number,
    state=CASE
      WHEN NEW.materialization_level=1 AND NEW.stage_feed_number>=2 THEN 'READY_FOR_RITUAL'
      WHEN NEW.materialization_level=2 AND NEW.stage_feed_number>=5 AND EXISTS(
        SELECT 1 FROM pinoria_competency_credentials c WHERE c.student_profile_id=NEW.student_profile_id AND c.credential_key='WATER_SIGIL'
      ) THEN 'READY_FOR_RITUAL'
      ELSE 'GROWING' END,
    readiness_rule_key=CASE
      WHEN NEW.materialization_level=1 AND NEW.stage_feed_number>=2 THEN 'FEED_2'
      WHEN NEW.materialization_level=2 AND NEW.stage_feed_number>=5 AND EXISTS(
        SELECT 1 FROM pinoria_competency_credentials c WHERE c.student_profile_id=NEW.student_profile_id AND c.credential_key='WATER_SIGIL'
      ) THEN 'FEED_5_AND_WATER_SIGIL'
      ELSE NULL END,
    updated_at=NEW.fed_at,
    version=version+1
  WHERE companion_id=NEW.companion_id AND materialization_level=NEW.materialization_level
    AND state='GROWING' AND stage_feed_count=NEW.stage_feed_number-1;
END;
CREATE TRIGGER pinoria_companion_ready_water_sigil_guard BEFORE UPDATE ON pinoria_companion_progression
WHEN NEW.state='READY_FOR_RITUAL' AND NEW.materialization_level=2 AND NEW.readiness_rule_key='FEED_5_AND_WATER_SIGIL'
  AND NOT EXISTS(
    SELECT 1 FROM pinoria_competency_credentials c JOIN pinoria_companions p ON p.student_profile_id=c.student_profile_id
    WHERE p.id=NEW.companion_id AND c.credential_key='WATER_SIGIL'
  )
BEGIN SELECT RAISE(ABORT,'PINORIA_WATER_SIGIL_REQUIRED'); END;
