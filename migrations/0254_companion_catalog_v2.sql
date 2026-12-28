-- PAP-3142. Immutable Pi3 authoring revisions. Published species retain canonical IDs.
CREATE TABLE pinoria_companion_revisions (
 id TEXT PRIMARY KEY NOT NULL,
 species_key TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>0),
 family_json TEXT NOT NULL CHECK(json_valid(family_json)),
 source_version INTEGER NOT NULL CHECK(source_version>=0),
 created_at TEXT NOT NULL,
 UNIQUE(species_key,version)
);
CREATE TRIGGER companion_revision_guard BEFORE INSERT ON pinoria_companion_revisions
WHEN EXISTS (SELECT 1 FROM pinoria_companion_species WHERE species_key=NEW.species_key)
 OR NEW.version<>1+COALESCE((SELECT MAX(version) FROM pinoria_companion_revisions WHERE species_key=NEW.species_key),0)
BEGIN SELECT RAISE(ABORT,'COMPANION_VERSION_CONFLICT'); END;

CREATE TRIGGER companion_publication_guard BEFORE INSERT ON pinoria_companion_species
WHEN EXISTS(SELECT 1 FROM pinoria_companion_revisions WHERE species_key=NEW.species_key)
 AND NOT EXISTS(SELECT 1 FROM pinoria_companion_revisions r WHERE r.species_key=NEW.species_key
 AND NEW.status='ACTIVE' AND r.id=json_extract(NEW.metadata_json,'$.catalogV2.revisionId')
 AND r.version=(SELECT MAX(version) FROM pinoria_companion_revisions WHERE species_key=r.species_key))
BEGIN SELECT RAISE(ABORT,'COMPANION_VERSION_CONFLICT'); END;
CREATE TRIGGER companion_reserved_key BEFORE UPDATE OF species_key ON pinoria_companion_species
WHEN NEW.species_key<>OLD.species_key AND EXISTS(SELECT 1 FROM pinoria_companion_revisions WHERE species_key=NEW.species_key)
BEGIN SELECT RAISE(ABORT,'COMPANION_VERSION_CONFLICT'); END;

-- A clock-based egg must never bypass verified attendance.
CREATE TRIGGER companion_no_clock_egg BEFORE INSERT ON pinoria_companion_eggs
WHEN EXISTS(SELECT 1 FROM pinoria_companion_species p JOIN pinoria_companion_revisions r ON r.species_key=p.species_key WHERE p.id=NEW.species_id)
BEGIN SELECT RAISE(ABORT,'COMPANION_ATTENDANCE_REQUIRED'); END;

-- Each grant is one immutable identity. An egg becomes an instance via one hatch receipt.
CREATE TABLE pinoria_companion_grants (
 id TEXT PRIMARY KEY NOT NULL,
 species_id TEXT NOT NULL REFERENCES pinoria_companion_species(id),
 student_profile_id TEXT NOT NULL REFERENCES student_profiles(id),
 center_id TEXT NOT NULL REFERENCES centers(id),
 source_key TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('DIRECT','EGG')),
 required_sessions INTEGER NOT NULL CHECK((kind='DIRECT' AND required_sessions=0) OR (kind='EGG' AND required_sessions>0)),
 stars INTEGER NOT NULL CHECK(stars BETWEEN 0 AND 5),
 granted_at TEXT NOT NULL,
 UNIQUE(student_profile_id,source_key)
);
CREATE UNIQUE INDEX companion_single_owner_tier ON pinoria_companion_grants(student_profile_id,species_id)
 WHERE stars=0 OR stars>=4;
CREATE INDEX companion_grant_scope ON pinoria_companion_grants(student_profile_id,center_id,granted_at);
CREATE VIEW pinoria_companion_scope AS
 SELECT a.student_profile_id,a.center_id FROM student_center_affiliations a JOIN student_profiles p
 ON p.id=a.student_profile_id WHERE p.status='ACTIVE';
CREATE TRIGGER companion_grant_guard BEFORE INSERT ON pinoria_companion_grants
WHEN NOT EXISTS(SELECT 1 FROM pinoria_companion_scope WHERE student_profile_id=NEW.student_profile_id AND center_id=NEW.center_id)
 OR NOT EXISTS(SELECT 1 FROM pinoria_companion_species p JOIN pinoria_companion_revisions r
 ON r.id=json_extract(p.metadata_json,'$.catalogV2.revisionId') AND r.species_key=p.species_key
 WHERE p.id=NEW.species_id AND p.status='ACTIVE' AND NEW.stars=json_extract(r.family_json,'$.stars')
 AND (NEW.kind='DIRECT' OR (NEW.stars BETWEEN 1 AND 3 AND NEW.required_sessions=json_extract(r.family_json,'$.hatchSessions'))))
BEGIN SELECT RAISE(ABORT,'COMPANION_GRANT_DENIED'); END;

CREATE VIEW pinoria_companion_present_sessions AS
 SELECT DISTINCT g.id grant_id,s.id session_id FROM pinoria_companion_grants g
 JOIN session_participations p ON p.student_profile_id=g.student_profile_id
 JOIN sessions s ON s.id=p.session_id AND s.center_id=g.center_id
 JOIN attendance_records a ON a.session_participation_id=p.id
 WHERE g.kind='EGG' AND s.status='DELIVERED' AND a.status='PRESENT'
 AND s.delivered_at>g.granted_at AND a.recorded_at>g.granted_at
 AND s.delivered_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 AND a.recorded_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now');
CREATE TABLE pinoria_companion_hatches (
 grant_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_companion_grants(id),
 visit_id TEXT NOT NULL REFERENCES student_visits(id),
 hatched_at TEXT NOT NULL,
 sessions_json TEXT NOT NULL CHECK(json_valid(sessions_json))
);
CREATE TRIGGER companion_hatch_guard BEFORE INSERT ON pinoria_companion_hatches
WHEN NOT EXISTS(SELECT 1 FROM pinoria_companion_grants g
 JOIN pinoria_companion_scope a ON a.student_profile_id=g.student_profile_id AND a.center_id=g.center_id
 JOIN student_visits v ON v.student_profile_id=g.student_profile_id AND v.center_id=g.center_id
 WHERE g.id=NEW.grant_id AND g.kind='EGG' AND v.id=NEW.visit_id AND v.checked_out_at IS NULL
 AND json_array_length(NEW.sessions_json)>=g.required_sessions
 AND (SELECT COUNT(DISTINCT e.session_id) FROM pinoria_companion_present_sessions e
 JOIN json_each(NEW.sessions_json) j ON j.value=e.session_id WHERE e.grant_id=g.id)>=g.required_sessions)
BEGIN SELECT RAISE(ABORT,'COMPANION_HATCH_DENIED'); END;
