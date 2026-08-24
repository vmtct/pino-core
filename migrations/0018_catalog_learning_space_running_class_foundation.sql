PRAGMA foreign_keys = ON;

CREATE TABLE path_programs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  code TEXT NOT NULL UNIQUE CHECK (length(trim(code)) BETWEEN 1 AND 64 AND code=lower(trim(code))),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0)
);

CREATE TABLE specialty_families (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 64 AND code=lower(trim(code))),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order>=0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  UNIQUE(path_program_id,code)
);
CREATE INDEX idx_specialty_families_path_status ON specialty_families(path_program_id,status,sort_order);

CREATE TABLE specialty_modules (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  family_id TEXT NOT NULL REFERENCES specialty_families(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 64 AND code=lower(trim(code))),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  level INTEGER NOT NULL CHECK (level>0),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order>=0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  UNIQUE(family_id,code)
);
CREATE INDEX idx_specialty_modules_family_status ON specialty_modules(family_id,status,level,sort_order);
CREATE TRIGGER specialty_family_path_stable BEFORE UPDATE OF path_program_id ON specialty_families
WHEN NEW.path_program_id<>OLD.path_program_id
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;
CREATE TRIGGER specialty_module_path_stable BEFORE UPDATE OF family_id ON specialty_modules
WHEN (SELECT path_program_id FROM specialty_families WHERE id=NEW.family_id)<>(SELECT path_program_id FROM specialty_families WHERE id=OLD.family_id)
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;

CREATE TABLE specialty_prerequisites (
  specialty_module_id TEXT NOT NULL REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  prerequisite_kind TEXT NOT NULL CHECK (prerequisite_kind IN ('MODULE','FAMILY_LEVEL')),
  required_specialty_module_id TEXT REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  required_family_id TEXT REFERENCES specialty_families(id) ON DELETE RESTRICT,
  minimum_level INTEGER,
  created_at TEXT NOT NULL,
  CHECK (
    (prerequisite_kind='MODULE' AND required_specialty_module_id IS NOT NULL AND required_specialty_module_id<>specialty_module_id AND required_family_id IS NULL AND minimum_level IS NULL)
    OR
    (prerequisite_kind='FAMILY_LEVEL' AND required_specialty_module_id IS NULL AND required_family_id IS NOT NULL AND minimum_level IS NOT NULL AND minimum_level>0)
  )
);
CREATE UNIQUE INDEX idx_specialty_prerequisite_module ON specialty_prerequisites(specialty_module_id,required_specialty_module_id) WHERE prerequisite_kind='MODULE';
CREATE UNIQUE INDEX idx_specialty_prerequisite_family_level ON specialty_prerequisites(specialty_module_id,required_family_id,minimum_level) WHERE prerequisite_kind='FAMILY_LEVEL';

CREATE TRIGGER specialty_prerequisite_path_insert BEFORE INSERT ON specialty_prerequisites
WHEN (
  NEW.prerequisite_kind='MODULE' AND (
    SELECT f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=NEW.specialty_module_id
  ) <> (
    SELECT f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=NEW.required_specialty_module_id
  )
) OR (
  NEW.prerequisite_kind='FAMILY_LEVEL' AND (
    SELECT f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=NEW.specialty_module_id
  ) <> (SELECT path_program_id FROM specialty_families WHERE id=NEW.required_family_id)
)
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;

CREATE TABLE syllabi (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  short_description TEXT CHECK (short_description IS NULL OR length(short_description)<=500),
  public_description TEXT CHECK (public_description IS NULL OR length(public_description)<=4000),
  skill_summary TEXT CHECK (skill_summary IS NULL OR length(skill_summary)<=2000),
  keywords TEXT CHECK (keywords IS NULL OR length(keywords)<=1000),
  age_min_months INTEGER CHECK (age_min_months IS NULL OR age_min_months>=0),
  age_max_months INTEGER CHECK (age_max_months IS NULL OR age_max_months>=0),
  thumbnail_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  cover_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  specialty_module_id TEXT REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  publication_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (publication_status IN ('DRAFT','PUBLISHED','ARCHIVED')),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order>=0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (age_min_months IS NULL OR age_max_months IS NULL OR age_max_months>=age_min_months)
);
CREATE INDEX idx_syllabi_path_publication ON syllabi(path_program_id,publication_status,sort_order);
CREATE INDEX idx_syllabi_specialty_module ON syllabi(specialty_module_id,publication_status);
CREATE TRIGGER syllabus_specialty_path_insert BEFORE INSERT ON syllabi
WHEN NEW.specialty_module_id IS NOT NULL AND NEW.path_program_id<>(
  SELECT f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=NEW.specialty_module_id
)
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;
CREATE TRIGGER syllabus_specialty_path_update BEFORE UPDATE OF path_program_id,specialty_module_id ON syllabi
WHEN NEW.specialty_module_id IS NOT NULL AND NEW.path_program_id<>(
  SELECT f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=NEW.specialty_module_id
)
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;

CREATE TABLE learning_spaces (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 64 AND code=lower(trim(code))),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  optimal_concurrent_capacity INTEGER NOT NULL CHECK (optimal_concurrent_capacity>0),
  hard_concurrent_capacity INTEGER CHECK (hard_concurrent_capacity IS NULL OR hard_concurrent_capacity>0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (hard_concurrent_capacity IS NULL OR hard_concurrent_capacity>=optimal_concurrent_capacity),
  UNIQUE(center_id,code)
);
CREATE INDEX idx_learning_spaces_center_status ON learning_spaces(center_id,status,code);
CREATE TRIGGER learning_space_center_stable BEFORE UPDATE OF center_id ON learning_spaces
WHEN NEW.center_id<>OLD.center_id
BEGIN SELECT RAISE(ABORT,'DELIVERY_LEARNING_SPACE_MISMATCH'); END;

CREATE TABLE running_classes (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  learning_space_id TEXT NOT NULL REFERENCES learning_spaces(id) ON DELETE RESTRICT,
  operational_name TEXT NOT NULL CHECK (length(trim(operational_name)) BETWEEN 1 AND 200),
  weekday_iso INTEGER NOT NULL CHECK (weekday_iso BETWEEN 1 AND 7),
  window_starts_local TEXT NOT NULL CHECK (window_starts_local GLOB '[0-2][0-9]:[0-5][0-9]'),
  window_ends_local TEXT NOT NULL CHECK (window_ends_local GLOB '[0-2][0-9]:[0-5][0-9]' AND window_ends_local>window_starts_local),
  delivery_topology TEXT NOT NULL CHECK (delivery_topology IN ('FIXED_COHORT','FLEXIBLE_STUDIO','OVERLAPPING_COHORT')),
  default_participation_minutes INTEGER CHECK (default_participation_minutes IS NULL OR default_participation_minutes>0),
  optimal_concurrent_capacity INTEGER NOT NULL CHECK (optimal_concurrent_capacity>0),
  hard_concurrent_capacity INTEGER CHECK (hard_concurrent_capacity IS NULL OR hard_concurrent_capacity>0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (hard_concurrent_capacity IS NULL OR hard_concurrent_capacity>=optimal_concurrent_capacity),
  CHECK (
    (delivery_topology='FLEXIBLE_STUDIO' AND default_participation_minutes IS NOT NULL AND default_participation_minutes<=((CAST(substr(window_ends_local,1,2) AS INTEGER)*60+CAST(substr(window_ends_local,4,2) AS INTEGER))-(CAST(substr(window_starts_local,1,2) AS INTEGER)*60+CAST(substr(window_starts_local,4,2) AS INTEGER))))
    OR
    (delivery_topology IN ('FIXED_COHORT','OVERLAPPING_COHORT') AND (default_participation_minutes IS NULL OR default_participation_minutes=((CAST(substr(window_ends_local,1,2) AS INTEGER)*60+CAST(substr(window_ends_local,4,2) AS INTEGER))-(CAST(substr(window_starts_local,1,2) AS INTEGER)*60+CAST(substr(window_starts_local,4,2) AS INTEGER)))))
  )
);
CREATE INDEX idx_running_classes_center_weekday ON running_classes(center_id,weekday_iso,status,window_starts_local);
CREATE INDEX idx_running_classes_path_status ON running_classes(path_program_id,status);
CREATE INDEX idx_running_classes_space_weekday ON running_classes(learning_space_id,weekday_iso,window_starts_local,window_ends_local);
CREATE TRIGGER running_class_space_center_insert BEFORE INSERT ON running_classes
WHEN NEW.center_id<>(SELECT center_id FROM learning_spaces WHERE id=NEW.learning_space_id)
BEGIN SELECT RAISE(ABORT,'DELIVERY_LEARNING_SPACE_MISMATCH'); END;
CREATE TRIGGER running_class_space_center_update BEFORE UPDATE OF center_id,learning_space_id ON running_classes
WHEN NEW.center_id<>(SELECT center_id FROM learning_spaces WHERE id=NEW.learning_space_id)
BEGIN SELECT RAISE(ABORT,'DELIVERY_LEARNING_SPACE_MISMATCH'); END;

CREATE TABLE running_class_blocks (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  block_kind TEXT NOT NULL CHECK (block_kind IN ('LEARNING','BRIDGE','TRANSITION')),
  starts_offset_minutes INTEGER NOT NULL CHECK (starts_offset_minutes>=0),
  ends_offset_minutes INTEGER NOT NULL CHECK (ends_offset_minutes>starts_offset_minutes),
  shared_block_key TEXT CHECK (shared_block_key IS NULL OR length(trim(shared_block_key)) BETWEEN 1 AND 96),
  label TEXT CHECK (label IS NULL OR length(trim(label)) BETWEEN 1 AND 200),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (shared_block_key IS NULL OR block_kind='BRIDGE')
);
CREATE INDEX idx_running_class_blocks_class_offsets ON running_class_blocks(running_class_id,starts_offset_minutes,ends_offset_minutes);
CREATE INDEX idx_running_class_blocks_shared_key ON running_class_blocks(shared_block_key) WHERE shared_block_key IS NOT NULL;
CREATE TRIGGER running_class_block_bounds_insert BEFORE INSERT ON running_class_blocks
WHEN NEW.ends_offset_minutes>(
  SELECT (CAST(substr(window_ends_local,1,2) AS INTEGER)*60+CAST(substr(window_ends_local,4,2) AS INTEGER))-(CAST(substr(window_starts_local,1,2) AS INTEGER)*60+CAST(substr(window_starts_local,4,2) AS INTEGER)) FROM running_classes WHERE id=NEW.running_class_id
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_BLOCK_INVALID'); END;
CREATE TRIGGER running_class_block_bounds_update BEFORE UPDATE OF running_class_id,starts_offset_minutes,ends_offset_minutes ON running_class_blocks
WHEN NEW.ends_offset_minutes>(
  SELECT (CAST(substr(window_ends_local,1,2) AS INTEGER)*60+CAST(substr(window_ends_local,4,2) AS INTEGER))-(CAST(substr(window_starts_local,1,2) AS INTEGER)*60+CAST(substr(window_starts_local,4,2) AS INTEGER)) FROM running_classes WHERE id=NEW.running_class_id
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_BLOCK_INVALID'); END;
CREATE TRIGGER running_class_shared_bridge_insert BEFORE INSERT ON running_class_blocks
WHEN NEW.shared_block_key IS NOT NULL AND EXISTS (
  SELECT 1 FROM running_class_blocks b
  JOIN running_classes existing_class ON existing_class.id=b.running_class_id
  JOIN running_classes new_class ON new_class.id=NEW.running_class_id
  WHERE b.shared_block_key=NEW.shared_block_key AND (
    b.block_kind<>'BRIDGE' OR existing_class.center_id<>new_class.center_id OR existing_class.learning_space_id<>new_class.learning_space_id
    OR existing_class.weekday_iso<>new_class.weekday_iso
    OR (CAST(substr(existing_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(existing_class.window_starts_local,4,2) AS INTEGER)+b.starts_offset_minutes)<>
       (CAST(substr(new_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(new_class.window_starts_local,4,2) AS INTEGER)+NEW.starts_offset_minutes)
    OR (CAST(substr(existing_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(existing_class.window_starts_local,4,2) AS INTEGER)+b.ends_offset_minutes)<>
       (CAST(substr(new_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(new_class.window_starts_local,4,2) AS INTEGER)+NEW.ends_offset_minutes)
  )
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_BRIDGE_INCOMPATIBLE'); END;
CREATE TRIGGER running_class_shared_bridge_update BEFORE UPDATE OF running_class_id,block_kind,starts_offset_minutes,ends_offset_minutes,shared_block_key ON running_class_blocks
WHEN NEW.shared_block_key IS NOT NULL AND EXISTS (
  SELECT 1 FROM running_class_blocks b
  JOIN running_classes existing_class ON existing_class.id=b.running_class_id
  JOIN running_classes new_class ON new_class.id=NEW.running_class_id
  WHERE b.id<>OLD.id AND b.shared_block_key=NEW.shared_block_key AND (
    b.block_kind<>'BRIDGE' OR existing_class.center_id<>new_class.center_id OR existing_class.learning_space_id<>new_class.learning_space_id
    OR existing_class.weekday_iso<>new_class.weekday_iso
    OR (CAST(substr(existing_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(existing_class.window_starts_local,4,2) AS INTEGER)+b.starts_offset_minutes)<>
       (CAST(substr(new_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(new_class.window_starts_local,4,2) AS INTEGER)+NEW.starts_offset_minutes)
    OR (CAST(substr(existing_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(existing_class.window_starts_local,4,2) AS INTEGER)+b.ends_offset_minutes)<>
       (CAST(substr(new_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(new_class.window_starts_local,4,2) AS INTEGER)+NEW.ends_offset_minutes)
  )
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_BRIDGE_INCOMPATIBLE'); END;
CREATE TRIGGER running_class_block_bounds_preserve BEFORE UPDATE OF window_starts_local,window_ends_local ON running_classes
WHEN EXISTS (
  SELECT 1 FROM running_class_blocks b WHERE b.running_class_id=OLD.id AND b.ends_offset_minutes>(
    (CAST(substr(NEW.window_ends_local,1,2) AS INTEGER)*60+CAST(substr(NEW.window_ends_local,4,2) AS INTEGER))-(CAST(substr(NEW.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(NEW.window_starts_local,4,2) AS INTEGER))
  )
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_BLOCK_INVALID'); END;
CREATE TRIGGER running_class_shared_bridge_preserve BEFORE UPDATE OF center_id,learning_space_id,weekday_iso,window_starts_local ON running_classes
WHEN EXISTS (
  SELECT 1 FROM running_class_blocks own_block
  JOIN running_class_blocks peer_block ON peer_block.shared_block_key=own_block.shared_block_key AND peer_block.id<>own_block.id
  JOIN running_classes peer_class ON peer_class.id=peer_block.running_class_id
  WHERE own_block.running_class_id=OLD.id AND own_block.shared_block_key IS NOT NULL AND (
    NEW.center_id<>peer_class.center_id OR NEW.learning_space_id<>peer_class.learning_space_id OR NEW.weekday_iso<>peer_class.weekday_iso
    OR (CAST(substr(NEW.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(NEW.window_starts_local,4,2) AS INTEGER)+own_block.starts_offset_minutes)<>
       (CAST(substr(peer_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(peer_class.window_starts_local,4,2) AS INTEGER)+peer_block.starts_offset_minutes)
    OR (CAST(substr(NEW.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(NEW.window_starts_local,4,2) AS INTEGER)+own_block.ends_offset_minutes)<>
       (CAST(substr(peer_class.window_starts_local,1,2) AS INTEGER)*60+CAST(substr(peer_class.window_starts_local,4,2) AS INTEGER)+peer_block.ends_offset_minutes)
  )
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_BRIDGE_INCOMPATIBLE'); END;

CREATE TRIGGER path_program_archive_guard BEFORE UPDATE OF status ON path_programs WHEN OLD.status='ARCHIVED' AND NEW.status<>'ARCHIVED' BEGIN SELECT RAISE(ABORT,'ARCHIVED_RECORD_IMMUTABLE'); END;
CREATE TRIGGER specialty_family_archive_guard BEFORE UPDATE OF status ON specialty_families WHEN OLD.status='ARCHIVED' AND NEW.status<>'ARCHIVED' BEGIN SELECT RAISE(ABORT,'ARCHIVED_RECORD_IMMUTABLE'); END;
CREATE TRIGGER specialty_module_archive_guard BEFORE UPDATE OF status ON specialty_modules WHEN OLD.status='ARCHIVED' AND NEW.status<>'ARCHIVED' BEGIN SELECT RAISE(ABORT,'ARCHIVED_RECORD_IMMUTABLE'); END;
CREATE TRIGGER syllabus_archive_guard BEFORE UPDATE OF publication_status ON syllabi WHEN OLD.publication_status='ARCHIVED' AND NEW.publication_status<>'ARCHIVED' BEGIN SELECT RAISE(ABORT,'ARCHIVED_RECORD_IMMUTABLE'); END;
CREATE TRIGGER learning_space_archive_guard BEFORE UPDATE OF status ON learning_spaces WHEN OLD.status='ARCHIVED' AND NEW.status<>'ARCHIVED' BEGIN SELECT RAISE(ABORT,'ARCHIVED_RECORD_IMMUTABLE'); END;
CREATE TRIGGER running_class_archive_guard BEFORE UPDATE OF status ON running_classes WHEN OLD.status='ARCHIVED' AND NEW.status<>'ARCHIVED' BEGIN SELECT RAISE(ABORT,'ARCHIVED_RECORD_IMMUTABLE'); END;
