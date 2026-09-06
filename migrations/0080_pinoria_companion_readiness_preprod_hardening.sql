-- PNR-COMP-READY PRE_PROD hardening: make READY snapshot evidence fail closed.
DROP VIEW IF EXISTS pinoria_companion_effective_readiness_rules;
CREATE VIEW pinoria_companion_effective_readiness_rules AS
WITH catalog_transition AS (
  SELECT c.id companion_id,
    CAST(json_extract(t.value,'$.fromLevel') AS INTEGER) from_level,
    CAST(json_extract(t.value,'$.toLevel') AS INTEGER) to_level,
    json_extract(t.value,'$.requirements') requirements_json
  FROM pinoria_companions c
  JOIN pinoria_companion_species s ON s.id=c.species_id
  JOIN json_each(s.metadata_json,'$.catalogV1.transitions') t
  WHERE json_type(s.metadata_json,'$.catalogV1')='object'
    AND json_type(s.metadata_json,'$.catalogV1.transitions')='array'
), catalog_projected AS (
  SELECT companion_id,from_level,to_level,requirements_json,
    COALESCE((SELECT json_extract(r.value,'$.amount') FROM json_each(requirements_json) r WHERE json_extract(r.value,'$.kind')='FEED_FRUIT' LIMIT 1),0) fruit_required,
    COALESCE((SELECT group_concat(credential_key,'+') FROM (
      SELECT trim(json_extract(r.value,'$.credentialKey')) credential_key
      FROM json_each(requirements_json) r
      WHERE json_extract(r.value,'$.kind')='CREDENTIAL'
      ORDER BY credential_key
    )), '') credential_keys,
    (SELECT COUNT(*) FROM json_each(requirements_json) r WHERE json_extract(r.value,'$.kind')='CREDENTIAL') credential_count
  FROM catalog_transition
), catalog_rule AS (
  SELECT companion_id,from_level,to_level,requirements_json,fruit_required,credential_keys,credential_count,
    CASE
      WHEN fruit_required=2 AND credential_keys='' THEN 'FEED_2'
      WHEN fruit_required=5 AND credential_keys='WATER_SIGIL' THEN 'FEED_5_AND_WATER_SIGIL'
      ELSE 'CATALOG_V1:'||fruit_required||':'||CASE WHEN credential_keys='' THEN 'NONE' ELSE credential_keys END
    END rule_key
  FROM catalog_projected
)
SELECT companion_id,from_level,to_level,requirements_json,fruit_required,credential_keys,credential_count,rule_key,'CATALOG_V1' source
FROM catalog_rule
UNION ALL
SELECT c.id,1,2,json('[{"kind":"FEED_FRUIT","amount":2}]'),2,'',0,'FEED_2','LEGACY_FALLBACK'
FROM pinoria_companions c JOIN pinoria_companion_species s ON s.id=c.species_id
WHERE COALESCE(json_type(s.metadata_json,'$.catalogV1'),'') NOT IN ('object','array')
UNION ALL
SELECT c.id,2,3,json('[{"kind":"FEED_FRUIT","amount":5},{"kind":"CREDENTIAL","credentialKey":"WATER_SIGIL"}]'),5,'WATER_SIGIL',1,'FEED_5_AND_WATER_SIGIL','LEGACY_FALLBACK'
FROM pinoria_companions c JOIN pinoria_companion_species s ON s.id=c.species_id
WHERE COALESCE(json_type(s.metadata_json,'$.catalogV1'),'') NOT IN ('object','array');

CREATE TABLE pinoria_companion_readiness_0080_guard (
  invalid_count INTEGER NOT NULL CHECK(invalid_count = 0)
);
INSERT INTO pinoria_companion_readiness_0080_guard(invalid_count)
SELECT COUNT(*) FROM pinoria_companion_progression p
WHERE p.state='READY_FOR_RITUAL' AND NOT EXISTS (
  SELECT 1 FROM pinoria_companion_effective_readiness_rules e
  WHERE e.companion_id=p.companion_id
    AND e.from_level=p.materialization_level AND e.to_level=p.materialization_level+1
    AND e.rule_key=p.readiness_rule_key
    AND p.readiness_rule_snapshot_json IS NOT NULL
    AND json_valid(p.readiness_rule_snapshot_json)=1
    AND json_type(p.readiness_rule_snapshot_json,'$')='object'
    AND json_type(p.readiness_rule_snapshot_json,'$.schemaVersion')='integer' AND json_extract(p.readiness_rule_snapshot_json,'$.schemaVersion')=1
    AND json_type(p.readiness_rule_snapshot_json,'$.fromLevel')='integer' AND json_extract(p.readiness_rule_snapshot_json,'$.fromLevel')=p.materialization_level
    AND json_type(p.readiness_rule_snapshot_json,'$.toLevel')='integer' AND json_extract(p.readiness_rule_snapshot_json,'$.toLevel')=p.materialization_level+1
    AND json_type(p.readiness_rule_snapshot_json,'$.requirements')='array'
    AND json_array_length(p.readiness_rule_snapshot_json,'$.requirements')=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)+e.credential_count
    AND (SELECT COUNT(*) FROM json_each(p.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='FEED_FRUIT' AND json_type(sr.value,'$.amount')='integer' AND json_extract(sr.value,'$.amount')=e.fruit_required)=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)
    AND NOT EXISTS(SELECT 1 FROM json_each(p.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind') NOT IN ('FEED_FRUIT','CREDENTIAL')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_type(sr.value,'$.credentialKey')<>'text')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er
          WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND trim(json_extract(er.value,'$.credentialKey'))=json_extract(sr.value,'$.credentialKey')))
    )
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM json_each(p.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_extract(sr.value,'$.credentialKey')=trim(json_extract(er.value,'$.credentialKey'))
    ))
    AND p.stage_feed_count>=e.fruit_required
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM pinoria_competency_credentials cc JOIN pinoria_companions c ON c.student_profile_id=cc.student_profile_id
      WHERE c.id=p.companion_id AND cc.credential_key=trim(json_extract(er.value,'$.credentialKey'))
    ))
);
DROP TABLE pinoria_companion_readiness_0080_guard;

DROP TRIGGER IF EXISTS pinoria_companion_ready_snapshot_guard;
DROP TRIGGER IF EXISTS pinoria_companion_ready_snapshot_insert_guard;

CREATE TRIGGER pinoria_companion_ready_snapshot_guard BEFORE UPDATE ON pinoria_companion_progression
WHEN NEW.state='READY_FOR_RITUAL' AND NOT EXISTS (
  SELECT 1 FROM pinoria_companion_effective_readiness_rules e
  WHERE e.companion_id=NEW.companion_id
    AND e.from_level=NEW.materialization_level AND e.to_level=NEW.materialization_level+1
    AND e.rule_key=NEW.readiness_rule_key
    AND NEW.readiness_rule_snapshot_json IS NOT NULL
    AND json_valid(NEW.readiness_rule_snapshot_json)=1
    AND json_type(NEW.readiness_rule_snapshot_json,'$')='object'
    AND json_type(NEW.readiness_rule_snapshot_json,'$.schemaVersion')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.schemaVersion')=1
    AND json_type(NEW.readiness_rule_snapshot_json,'$.fromLevel')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.fromLevel')=NEW.materialization_level
    AND json_type(NEW.readiness_rule_snapshot_json,'$.toLevel')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.toLevel')=NEW.materialization_level+1
    AND json_type(NEW.readiness_rule_snapshot_json,'$.requirements')='array'
    AND json_array_length(NEW.readiness_rule_snapshot_json,'$.requirements')=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)+e.credential_count
    AND (SELECT COUNT(*) FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='FEED_FRUIT' AND json_type(sr.value,'$.amount')='integer' AND json_extract(sr.value,'$.amount')=e.fruit_required)=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)
    AND NOT EXISTS(SELECT 1 FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind') NOT IN ('FEED_FRUIT','CREDENTIAL')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_type(sr.value,'$.credentialKey')<>'text')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er
          WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND trim(json_extract(er.value,'$.credentialKey'))=json_extract(sr.value,'$.credentialKey')))
    )
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_extract(sr.value,'$.credentialKey')=trim(json_extract(er.value,'$.credentialKey'))
    ))
    AND NEW.stage_feed_count>=e.fruit_required
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM pinoria_competency_credentials cc JOIN pinoria_companions c ON c.student_profile_id=cc.student_profile_id
      WHERE c.id=NEW.companion_id AND cc.credential_key=trim(json_extract(er.value,'$.credentialKey'))
    ))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_READINESS_EVIDENCE_INVALID'); END;

CREATE TRIGGER pinoria_companion_ready_snapshot_insert_guard BEFORE INSERT ON pinoria_companion_progression
WHEN NEW.state='READY_FOR_RITUAL' AND NOT EXISTS (
  SELECT 1 FROM pinoria_companion_effective_readiness_rules e
  WHERE e.companion_id=NEW.companion_id
    AND e.from_level=NEW.materialization_level AND e.to_level=NEW.materialization_level+1
    AND e.rule_key=NEW.readiness_rule_key
    AND NEW.readiness_rule_snapshot_json IS NOT NULL
    AND json_valid(NEW.readiness_rule_snapshot_json)=1
    AND json_type(NEW.readiness_rule_snapshot_json,'$')='object'
    AND json_type(NEW.readiness_rule_snapshot_json,'$.schemaVersion')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.schemaVersion')=1
    AND json_type(NEW.readiness_rule_snapshot_json,'$.fromLevel')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.fromLevel')=NEW.materialization_level
    AND json_type(NEW.readiness_rule_snapshot_json,'$.toLevel')='integer' AND json_extract(NEW.readiness_rule_snapshot_json,'$.toLevel')=NEW.materialization_level+1
    AND json_type(NEW.readiness_rule_snapshot_json,'$.requirements')='array'
    AND json_array_length(NEW.readiness_rule_snapshot_json,'$.requirements')=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)+e.credential_count
    AND (SELECT COUNT(*) FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='FEED_FRUIT' AND json_type(sr.value,'$.amount')='integer' AND json_extract(sr.value,'$.amount')=e.fruit_required)=(CASE WHEN e.fruit_required>0 THEN 1 ELSE 0 END)
    AND NOT EXISTS(SELECT 1 FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind') NOT IN ('FEED_FRUIT','CREDENTIAL')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_type(sr.value,'$.credentialKey')<>'text')
        OR (json_extract(sr.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er
          WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND trim(json_extract(er.value,'$.credentialKey'))=json_extract(sr.value,'$.credentialKey')))
    )
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM json_each(NEW.readiness_rule_snapshot_json,'$.requirements') sr
      WHERE json_extract(sr.value,'$.kind')='CREDENTIAL' AND json_extract(sr.value,'$.credentialKey')=trim(json_extract(er.value,'$.credentialKey'))
    ))
    AND NEW.stage_feed_count>=e.fruit_required
    AND NOT EXISTS(SELECT 1 FROM json_each(e.requirements_json) er WHERE json_extract(er.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM pinoria_competency_credentials cc JOIN pinoria_companions c ON c.student_profile_id=cc.student_profile_id
      WHERE c.id=NEW.companion_id AND cc.credential_key=trim(json_extract(er.value,'$.credentialKey'))
    ))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_READINESS_EVIDENCE_INVALID'); END;
