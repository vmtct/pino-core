-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE piano_progression_profiles (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  code TEXT NOT NULL UNIQUE CHECK(code IN ('KHOI_HANH_V1','HANH_TRINH_V1','CHUYEN_DE_V1')),
  repertoire_class TEXT NOT NULL UNIQUE CHECK(repertoire_class IN ('KHOI_HANH','HANH_TRINH','CHUYEN_DE')),
  display_name TEXT CHECK(display_name IS NULL OR length(trim(display_name)) BETWEEN 1 AND 200),
  expected_milestone_count INTEGER NOT NULL CHECK(expected_milestone_count IN (2,4,10)),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','RETIRED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL
);

CREATE TABLE piano_progression_milestones (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  progression_profile_id TEXT NOT NULL REFERENCES piano_progression_profiles(id) ON DELETE RESTRICT,
  milestone_number INTEGER NOT NULL CHECK(milestone_number>0),
  milestone_code TEXT,
  display_label TEXT CHECK(display_label IS NULL OR length(trim(display_label)) BETWEEN 1 AND 200),
  sort_order INTEGER NOT NULL CHECK(sort_order>=0),
  created_at TEXT NOT NULL,
  UNIQUE(progression_profile_id,milestone_number),
  UNIQUE(progression_profile_id,milestone_code),
  CHECK(milestone_code IS NULL OR milestone_code IN ('SING','PLAY','MELODY','TWO_HANDS','PERFORM','ARPEGGIO','NEW_KEY','HARMONY','EXPRESSION','PERFORM_PLUS'))
);

CREATE TABLE piano_repertoire_items (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK(length(trim(code)) BETWEEN 1 AND 64 AND code=lower(trim(code))),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
  repertoire_class TEXT NOT NULL CHECK(repertoire_class IN ('KHOI_HANH','HANH_TRINH','CHUYEN_DE')),
  specialty_module_id TEXT REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  progression_profile_id TEXT NOT NULL REFERENCES piano_progression_profiles(id) ON DELETE RESTRICT,
  thumbnail_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  cover_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','PUBLISHED','RETIRED')),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order>=0),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(path_program_id,code),
  CHECK((repertoire_class='CHUYEN_DE' AND specialty_module_id IS NOT NULL) OR repertoire_class<>'CHUYEN_DE')
);
CREATE INDEX idx_piano_repertoire_path_status ON piano_repertoire_items(path_program_id,status,sort_order);
CREATE INDEX idx_piano_repertoire_specialty ON piano_repertoire_items(specialty_module_id) WHERE specialty_module_id IS NOT NULL;

CREATE TABLE piano_repertoire_milestone_specs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  piano_repertoire_item_id TEXT NOT NULL REFERENCES piano_repertoire_items(id) ON DELETE RESTRICT,
  progression_milestone_id TEXT NOT NULL REFERENCES piano_progression_milestones(id) ON DELETE RESTRICT,
  specification_text TEXT NOT NULL CHECK(length(trim(specification_text)) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(piano_repertoire_item_id,progression_milestone_id)
);

ALTER TABLE syllabi ADD COLUMN piano_repertoire_item_id TEXT REFERENCES piano_repertoire_items(id) ON DELETE RESTRICT;
CREATE INDEX idx_syllabi_piano_repertoire ON syllabi(piano_repertoire_item_id) WHERE piano_repertoire_item_id IS NOT NULL;

CREATE TABLE syllabus_practice_pages (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  syllabus_id TEXT NOT NULL REFERENCES syllabi(id) ON DELETE RESTRICT,
  page_number INTEGER NOT NULL CHECK(page_number>0),
  sheet_media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  worksheet_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  layout_profile TEXT NOT NULL CHECK(length(trim(layout_profile)) BETWEEN 1 AND 64),
  sort_order INTEGER NOT NULL CHECK(sort_order>=0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(syllabus_id,page_number)
);
CREATE INDEX idx_syllabus_practice_pages_order ON syllabus_practice_pages(syllabus_id,page_number,sort_order);

CREATE TABLE student_repertoire_progress (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  piano_repertoire_item_id TEXT NOT NULL REFERENCES piano_repertoire_items(id) ON DELETE RESTRICT,
  started_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','COMPLETED','STOPPED')),
  completed_at TEXT,
  stopped_at TEXT,
  stopped_by_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  stop_reason TEXT CHECK(stop_reason IS NULL OR length(trim(stop_reason)) BETWEEN 1 AND 500),
  resumed_at TEXT,
  resumed_by_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  resume_reason TEXT CHECK(resume_reason IS NULL OR length(trim(resume_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(student_profile_id,piano_repertoire_item_id),
  CHECK((status='COMPLETED' AND completed_at IS NOT NULL AND stopped_at IS NULL AND stopped_by_staff_id IS NULL AND stop_reason IS NULL)
    OR (status='STOPPED' AND completed_at IS NULL AND stopped_at IS NOT NULL AND stopped_by_staff_id IS NOT NULL AND stop_reason IS NOT NULL)
    OR (status='ACTIVE' AND completed_at IS NULL AND stopped_at IS NULL AND stopped_by_staff_id IS NULL AND stop_reason IS NULL)),
  CHECK((resumed_at IS NULL AND resumed_by_staff_id IS NULL AND resume_reason IS NULL) OR (resumed_at IS NOT NULL AND resumed_by_staff_id IS NOT NULL AND resume_reason IS NOT NULL))
);
CREATE INDEX idx_student_repertoire_history ON student_repertoire_progress(student_profile_id,status,started_at,id);

CREATE TABLE piano_milestone_achievements (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_repertoire_progress_id TEXT NOT NULL REFERENCES student_repertoire_progress(id) ON DELETE RESTRICT,
  progression_milestone_id TEXT NOT NULL REFERENCES piano_progression_milestones(id) ON DELETE RESTRICT,
  achieved_at TEXT NOT NULL,
  assessed_by_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  source_session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT,
  source_classroom_diary_id TEXT REFERENCES classroom_diaries(id) ON DELETE RESTRICT,
  assessment_note TEXT CHECK(assessment_note IS NULL OR length(trim(assessment_note)) BETWEEN 1 AND 2000),
  voided_at TEXT,
  voided_by_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  void_reason TEXT CHECK(void_reason IS NULL OR length(trim(void_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK((voided_at IS NULL AND voided_by_staff_id IS NULL AND void_reason IS NULL) OR (voided_at IS NOT NULL AND voided_by_staff_id IS NOT NULL AND void_reason IS NOT NULL))
);
CREATE UNIQUE INDEX idx_piano_milestone_active ON piano_milestone_achievements(student_repertoire_progress_id,progression_milestone_id) WHERE voided_at IS NULL;
CREATE INDEX idx_piano_milestone_history ON piano_milestone_achievements(student_repertoire_progress_id,achieved_at,id);

CREATE TRIGGER piano_repertoire_shape_insert BEFORE INSERT ON piano_repertoire_items WHEN
  NEW.repertoire_class<>(SELECT repertoire_class FROM piano_progression_profiles WHERE id=NEW.progression_profile_id)
  OR (NEW.repertoire_class='CHUYEN_DE' AND NEW.specialty_module_id IS NULL)
  OR (NEW.specialty_module_id IS NOT NULL AND NEW.path_program_id<>(SELECT f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=NEW.specialty_module_id))
BEGIN SELECT RAISE(ABORT,'PIANO_REPERTOIRE_PROFILE_MISMATCH'); END;
CREATE TRIGGER piano_repertoire_shape_update BEFORE UPDATE OF path_program_id,repertoire_class,specialty_module_id,progression_profile_id ON piano_repertoire_items WHEN
  NEW.repertoire_class<>(SELECT repertoire_class FROM piano_progression_profiles WHERE id=NEW.progression_profile_id)
  OR (NEW.repertoire_class='CHUYEN_DE' AND NEW.specialty_module_id IS NULL)
  OR (NEW.specialty_module_id IS NOT NULL AND NEW.path_program_id<>(SELECT f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=NEW.specialty_module_id))
  OR (EXISTS(SELECT 1 FROM student_repertoire_progress p WHERE p.piano_repertoire_item_id=OLD.id) AND (NEW.path_program_id<>OLD.path_program_id OR NEW.repertoire_class<>OLD.repertoire_class OR NEW.progression_profile_id<>OLD.progression_profile_id))
BEGIN SELECT RAISE(ABORT,'PIANO_REPERTOIRE_PROFILE_MISMATCH'); END;
CREATE TRIGGER piano_repertoire_published_guard BEFORE UPDATE ON piano_repertoire_items WHEN
  OLD.status='RETIRED'
  OR (OLD.status='PUBLISHED' AND NOT (
    NEW.id=OLD.id AND NEW.path_program_id=OLD.path_program_id AND NEW.code=OLD.code AND NEW.title=OLD.title
    AND NEW.repertoire_class=OLD.repertoire_class AND NEW.specialty_module_id IS OLD.specialty_module_id
    AND NEW.progression_profile_id=OLD.progression_profile_id AND NEW.thumbnail_media_asset_id IS OLD.thumbnail_media_asset_id
    AND NEW.cover_media_asset_id IS OLD.cover_media_asset_id AND NEW.sort_order=OLD.sort_order AND NEW.status='RETIRED'
    AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
  ))
  OR (EXISTS(SELECT 1 FROM student_repertoire_progress p WHERE p.piano_repertoire_item_id=OLD.id) AND NOT (
    NEW.id=OLD.id AND NEW.path_program_id=OLD.path_program_id AND NEW.code=OLD.code AND NEW.title=OLD.title
    AND NEW.repertoire_class=OLD.repertoire_class AND NEW.specialty_module_id IS OLD.specialty_module_id
    AND NEW.progression_profile_id=OLD.progression_profile_id AND NEW.thumbnail_media_asset_id IS OLD.thumbnail_media_asset_id
    AND NEW.cover_media_asset_id IS OLD.cover_media_asset_id AND NEW.sort_order=OLD.sort_order
    AND NEW.status IN (OLD.status,'RETIRED') AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
  ))
BEGIN SELECT RAISE(ABORT,'PIANO_LEARNING_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER piano_repertoire_delete_guard BEFORE DELETE ON piano_repertoire_items BEGIN SELECT RAISE(ABORT,'PIANO_LEARNING_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER repertoire_spec_profile_insert BEFORE INSERT ON piano_repertoire_milestone_specs WHEN NOT EXISTS(
  SELECT 1 FROM piano_repertoire_items i JOIN piano_progression_milestones m ON m.id=NEW.progression_milestone_id
  WHERE i.id=NEW.piano_repertoire_item_id AND i.progression_profile_id=m.progression_profile_id
)
BEGIN SELECT RAISE(ABORT,'PIANO_REPERTOIRE_PROFILE_MISMATCH'); END;
CREATE TRIGGER repertoire_spec_profile_update BEFORE UPDATE OF piano_repertoire_item_id,progression_milestone_id ON piano_repertoire_milestone_specs WHEN NOT EXISTS(
  SELECT 1 FROM piano_repertoire_items i JOIN piano_progression_milestones m ON m.id=NEW.progression_milestone_id
  WHERE i.id=NEW.piano_repertoire_item_id AND i.progression_profile_id=m.progression_profile_id
)
BEGIN SELECT RAISE(ABORT,'PIANO_REPERTOIRE_PROFILE_MISMATCH'); END;

CREATE TRIGGER syllabus_repertoire_shape_insert BEFORE INSERT ON syllabi WHEN NEW.piano_repertoire_item_id IS NOT NULL AND (
  NEW.specialty_module_id IS NOT NULL OR NEW.path_program_id<>(SELECT path_program_id FROM piano_repertoire_items WHERE id=NEW.piano_repertoire_item_id)
)
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;
CREATE TRIGGER syllabus_repertoire_shape_update BEFORE UPDATE OF path_program_id,specialty_module_id,piano_repertoire_item_id ON syllabi WHEN NEW.piano_repertoire_item_id IS NOT NULL AND (
  NEW.specialty_module_id IS NOT NULL OR NEW.path_program_id<>(SELECT path_program_id FROM piano_repertoire_items WHERE id=NEW.piano_repertoire_item_id)
)
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;
CREATE TRIGGER syllabus_repertoire_history_guard BEFORE UPDATE OF piano_repertoire_item_id ON syllabi WHEN EXISTS(
  SELECT 1 FROM piano_milestone_achievements a JOIN classroom_diaries d ON d.id=a.source_classroom_diary_id
  WHERE d.syllabus_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'PIANO_LEARNING_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER piano_progress_update_guard BEFORE UPDATE ON student_repertoire_progress WHEN NOT (
  NEW.student_profile_id=OLD.student_profile_id AND NEW.piano_repertoire_item_id=OLD.piano_repertoire_item_id AND NEW.started_at=OLD.started_at AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
  AND ((OLD.status='ACTIVE' AND NEW.status='STOPPED') OR (OLD.status='STOPPED' AND NEW.status='ACTIVE') OR (OLD.status='ACTIVE' AND NEW.status='COMPLETED') OR (OLD.status='COMPLETED' AND NEW.status='ACTIVE'))
  AND (NEW.status<>'COMPLETED' OR (
    (SELECT count(*) FROM piano_milestone_achievements a WHERE a.student_repertoire_progress_id=OLD.id AND a.voided_at IS NULL)=
    (SELECT profile.expected_milestone_count FROM piano_repertoire_items i JOIN piano_progression_profiles profile ON profile.id=i.progression_profile_id WHERE i.id=OLD.piano_repertoire_item_id)
    AND NEW.completed_at=(SELECT a.achieved_at FROM piano_milestone_achievements a JOIN piano_progression_milestones m ON m.id=a.progression_milestone_id WHERE a.student_repertoire_progress_id=OLD.id AND a.voided_at IS NULL ORDER BY m.milestone_number DESC LIMIT 1)
  ))
  AND (OLD.status<>'COMPLETED' OR NEW.status<>'ACTIVE' OR (
    NEW.completed_at IS NULL AND (SELECT count(*) FROM piano_milestone_achievements a WHERE a.student_repertoire_progress_id=OLD.id AND a.voided_at IS NULL)<
    (SELECT profile.expected_milestone_count FROM piano_repertoire_items i JOIN piano_progression_profiles profile ON profile.id=i.progression_profile_id WHERE i.id=OLD.piano_repertoire_item_id)
  ))
)
BEGIN SELECT RAISE(ABORT,'PIANO_PROGRESS_INVALID_STATE'); END;
CREATE TRIGGER piano_progress_delete_guard BEFORE DELETE ON student_repertoire_progress BEGIN SELECT RAISE(ABORT,'PIANO_LEARNING_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER piano_achievement_profile_insert BEFORE INSERT ON piano_milestone_achievements WHEN NOT EXISTS(
  SELECT 1 FROM student_repertoire_progress p JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id JOIN piano_progression_milestones m ON m.id=NEW.progression_milestone_id
  WHERE p.id=NEW.student_repertoire_progress_id AND p.status='ACTIVE' AND i.progression_profile_id=m.progression_profile_id
)
BEGIN SELECT RAISE(ABORT,'PIANO_REPERTOIRE_PROFILE_MISMATCH'); END;
CREATE TRIGGER piano_achievement_sequence_insert BEFORE INSERT ON piano_milestone_achievements WHEN EXISTS(
  SELECT 1 FROM student_repertoire_progress p JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id JOIN piano_progression_milestones target ON target.id=NEW.progression_milestone_id
  JOIN piano_progression_milestones prior ON prior.progression_profile_id=i.progression_profile_id AND prior.milestone_number<target.milestone_number
  WHERE p.id=NEW.student_repertoire_progress_id AND NOT EXISTS(
    SELECT 1 FROM piano_milestone_achievements a WHERE a.student_repertoire_progress_id=p.id AND a.progression_milestone_id=prior.id AND a.voided_at IS NULL
  )
)
BEGIN SELECT RAISE(ABORT,'PIANO_MILESTONE_SEQUENCE_INVALID'); END;
CREATE TRIGGER piano_achievement_source_insert BEFORE INSERT ON piano_milestone_achievements WHEN
  (NEW.source_classroom_diary_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM classroom_diaries d JOIN session_participations sp ON sp.id=d.session_participation_id JOIN sessions s ON s.id=sp.session_id
    JOIN syllabi y ON y.id=d.syllabus_id JOIN student_repertoire_progress p ON p.id=NEW.student_repertoire_progress_id
    JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id
    WHERE d.id=NEW.source_classroom_diary_id AND sp.student_profile_id=p.student_profile_id AND s.path_program_id=i.path_program_id
      AND y.piano_repertoire_item_id=i.id AND (NEW.source_session_id IS NULL OR NEW.source_session_id=sp.session_id)
  ))
  OR (NEW.source_classroom_diary_id IS NULL AND NEW.source_session_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM sessions s JOIN student_repertoire_progress p ON p.id=NEW.student_repertoire_progress_id JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id
    WHERE s.id=NEW.source_session_id AND s.path_program_id=i.path_program_id
  ))
BEGIN SELECT RAISE(ABORT,'PIANO_MILESTONE_SOURCE_INVALID'); END;
CREATE TRIGGER piano_achievement_complete_progress AFTER INSERT ON piano_milestone_achievements WHEN NEW.voided_at IS NULL AND (
  SELECT count(*) FROM piano_milestone_achievements a WHERE a.student_repertoire_progress_id=NEW.student_repertoire_progress_id AND a.voided_at IS NULL
)=(
  SELECT profile.expected_milestone_count FROM student_repertoire_progress p JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id JOIN piano_progression_profiles profile ON profile.id=i.progression_profile_id WHERE p.id=NEW.student_repertoire_progress_id
)
BEGIN
  UPDATE student_repertoire_progress SET status='COMPLETED',completed_at=NEW.achieved_at,updated_at=NEW.achieved_at,version=version+1 WHERE id=NEW.student_repertoire_progress_id AND status='ACTIVE';
END;
CREATE TRIGGER piano_achievement_void_guard BEFORE UPDATE ON piano_milestone_achievements WHEN NOT (
  OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL AND NEW.voided_by_staff_id IS NOT NULL AND NEW.void_reason IS NOT NULL
  AND NEW.id=OLD.id AND NEW.student_repertoire_progress_id=OLD.student_repertoire_progress_id AND NEW.progression_milestone_id=OLD.progression_milestone_id
  AND NEW.achieved_at=OLD.achieved_at AND NEW.assessed_by_staff_id=OLD.assessed_by_staff_id AND NEW.source_session_id IS OLD.source_session_id
  AND NEW.source_classroom_diary_id IS OLD.source_classroom_diary_id AND NEW.assessment_note IS OLD.assessment_note AND NEW.created_at=OLD.created_at
) OR EXISTS(
  SELECT 1 FROM piano_progression_milestones target JOIN piano_progression_milestones later ON later.progression_profile_id=target.progression_profile_id AND later.milestone_number>target.milestone_number
  JOIN piano_milestone_achievements active_later ON active_later.progression_milestone_id=later.id AND active_later.student_repertoire_progress_id=OLD.student_repertoire_progress_id AND active_later.voided_at IS NULL
  WHERE target.id=OLD.progression_milestone_id
)
BEGIN SELECT RAISE(ABORT,'PIANO_PROGRESS_INVALID_STATE'); END;
CREATE TRIGGER piano_achievement_reopen_progress AFTER UPDATE OF voided_at ON piano_milestone_achievements WHEN OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
BEGIN
  UPDATE student_repertoire_progress SET status='ACTIVE',completed_at=NULL,updated_at=NEW.voided_at,version=version+1 WHERE id=NEW.student_repertoire_progress_id AND status='COMPLETED';
END;
CREATE TRIGGER piano_achievement_delete_guard BEFORE DELETE ON piano_milestone_achievements BEGIN SELECT RAISE(ABORT,'PIANO_LEARNING_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER piano_profile_update_guard BEFORE UPDATE ON piano_progression_profiles BEGIN SELECT RAISE(ABORT,'PIANO_REFERENCE_PROFILE_IMMUTABLE'); END;
CREATE TRIGGER piano_profile_delete_guard BEFORE DELETE ON piano_progression_profiles BEGIN SELECT RAISE(ABORT,'PIANO_REFERENCE_PROFILE_IMMUTABLE'); END;
CREATE TRIGGER piano_milestone_update_guard BEFORE UPDATE ON piano_progression_milestones BEGIN SELECT RAISE(ABORT,'PIANO_REFERENCE_PROFILE_IMMUTABLE'); END;
CREATE TRIGGER piano_milestone_delete_guard BEFORE DELETE ON piano_progression_milestones BEGIN SELECT RAISE(ABORT,'PIANO_REFERENCE_PROFILE_IMMUTABLE'); END;

INSERT INTO piano_progression_profiles(id,code,repertoire_class,display_name,expected_milestone_count,status,version,created_at) VALUES
('00000000-0000-7000-8000-000000002801','KHOI_HANH_V1','KHOI_HANH',NULL,2,'ACTIVE',1,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002802','HANH_TRINH_V1','HANH_TRINH',NULL,10,'ACTIVE',1,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002803','CHUYEN_DE_V1','CHUYEN_DE',NULL,4,'ACTIVE',1,'2026-08-23T00:00:00.000Z');

INSERT INTO piano_progression_milestones(id,progression_profile_id,milestone_number,milestone_code,display_label,sort_order,created_at) VALUES
('00000000-0000-7000-8000-000000002811','00000000-0000-7000-8000-000000002801',1,NULL,NULL,1,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002812','00000000-0000-7000-8000-000000002801',2,NULL,NULL,2,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002821','00000000-0000-7000-8000-000000002802',1,'SING','SING',1,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002822','00000000-0000-7000-8000-000000002802',2,'PLAY','PLAY',2,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002823','00000000-0000-7000-8000-000000002802',3,'MELODY','MELODY',3,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002824','00000000-0000-7000-8000-000000002802',4,'TWO_HANDS','TWO_HANDS',4,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002825','00000000-0000-7000-8000-000000002802',5,'PERFORM','PERFORM',5,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002826','00000000-0000-7000-8000-000000002802',6,'ARPEGGIO','ARPEGGIO',6,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002827','00000000-0000-7000-8000-000000002802',7,'NEW_KEY','NEW_KEY',7,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002828','00000000-0000-7000-8000-000000002802',8,'HARMONY','HARMONY',8,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002829','00000000-0000-7000-8000-000000002802',9,'EXPRESSION','EXPRESSION',9,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002830','00000000-0000-7000-8000-000000002802',10,'PERFORM_PLUS','PERFORM_PLUS',10,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002841','00000000-0000-7000-8000-000000002803',1,NULL,NULL,1,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002842','00000000-0000-7000-8000-000000002803',2,NULL,NULL,2,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002843','00000000-0000-7000-8000-000000002803',3,NULL,NULL,3,'2026-08-23T00:00:00.000Z'),
('00000000-0000-7000-8000-000000002844','00000000-0000-7000-8000-000000002803',4,NULL,NULL,4,'2026-08-23T00:00:00.000Z');

CREATE TRIGGER piano_profile_insert_guard BEFORE INSERT ON piano_progression_profiles BEGIN SELECT RAISE(ABORT,'PIANO_REFERENCE_PROFILE_IMMUTABLE'); END;
CREATE TRIGGER piano_milestone_insert_guard BEFORE INSERT ON piano_progression_milestones BEGIN SELECT RAISE(ABORT,'PIANO_REFERENCE_PROFILE_IMMUTABLE'); END;
