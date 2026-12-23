-- PAP-2945 Sky Garden HO definitions, separate from grantable item inventory.
CREATE TABLE pinoria_garden_roots(
 root_id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('ELEMENT','REGION','LAYOUT','ACTIVITY','WEATHER','ENCOUNTER')),
 root_key TEXT NOT NULL CHECK(length(root_key) BETWEEN 1 AND 120),
 UNIQUE(kind,root_key)
);
CREATE TABLE pinoria_garden_root_versions(
 id TEXT PRIMARY KEY,
 root_id TEXT NOT NULL REFERENCES pinoria_garden_roots(root_id),
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','RETIRED')),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 config TEXT NOT NULL CHECK(json_valid(config) AND json_type(config)='object'),
 actor_id TEXT NOT NULL REFERENCES access_users(id),
 request_key TEXT NOT NULL CHECK(length(trim(request_key)) BETWEEN 1 AND 160),
 fingerprint TEXT NOT NULL,
 at_utc TEXT NOT NULL,
 UNIQUE(actor_id,request_key), UNIQUE(root_id,version)
);
CREATE TRIGGER garden_root_guard BEFORE INSERT ON pinoria_garden_root_versions
BEGIN
 SELECT RAISE(ABORT,'GARDEN_ROOT_STALE') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM pinoria_garden_root_versions WHERE root_id=NEW.root_id),0);
 SELECT RAISE(ABORT,'GARDEN_ROOT_RETIRED') WHERE EXISTS(SELECT 1 FROM pinoria_garden_root_versions WHERE root_id=NEW.root_id AND status='RETIRED');
 SELECT RAISE(ABORT,'GARDEN_ROOT_STATE') WHERE NEW.status<>'DRAFT' AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_root_versions WHERE root_id=NEW.root_id AND version=NEW.version-1 AND name=NEW.name AND config=NEW.config
 AND (status='DRAFT' OR (status='PUBLISHED' AND NEW.status='RETIRED')));
END;
CREATE TRIGGER garden_root_identity BEFORE UPDATE ON pinoria_garden_roots BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TRIGGER garden_root_keep BEFORE DELETE ON pinoria_garden_root_versions BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TRIGGER garden_root_freeze BEFORE UPDATE ON pinoria_garden_root_versions BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE VIEW pinoria_garden_published_roots AS
 SELECT r.kind,r.root_key,v.root_id,v.version,v.name,v.config FROM pinoria_garden_roots r
 JOIN pinoria_garden_root_versions v ON v.root_id=r.root_id WHERE v.status='PUBLISHED'
 AND NOT EXISTS(SELECT 1 FROM pinoria_garden_root_versions n WHERE n.root_id=r.root_id AND n.version>v.version AND n.status<>'DRAFT');
