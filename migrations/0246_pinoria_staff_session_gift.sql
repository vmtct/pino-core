-- PAP-3003: one immutable job per canonical source UUID.
-- Admission and settlement require a unique live subject. A collision fails closed.
CREATE TABLE pap3003_saved_jobs AS SELECT * FROM pinoria_student_house_gift_jobs;
DROP TABLE pinoria_student_house_gift_jobs;
CREATE TABLE pinoria_student_house_gift_jobs (
 visit_id TEXT PRIMARY KEY NOT NULL,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 visit_version INTEGER NOT NULL CHECK(visit_version>0),
 policy_ref TEXT NOT NULL CHECK(length(trim(policy_ref)) BETWEEN 1 AND 256),
 command_key_hash TEXT NOT NULL UNIQUE CHECK(length(command_key_hash)=64 AND command_key_hash NOT GLOB '*[^0-9a-f]*'),
 request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND request_fingerprint NOT GLOB '*[^0-9a-f]*'),
 grant_key_hash TEXT NOT NULL UNIQUE CHECK(length(grant_key_hash)=64),
 wearing_key_hash TEXT NOT NULL UNIQUE CHECK(length(wearing_key_hash)=64),
 candidate_manifest TEXT NOT NULL CHECK(json_valid(candidate_manifest) AND json_type(candidate_manifest)='array' AND json_array_length(candidate_manifest)<=3),
 offer_manifest TEXT NOT NULL CHECK(json_valid(offer_manifest) AND json_type(offer_manifest)='array' AND json_array_length(offer_manifest)<=3),
 action TEXT NOT NULL CHECK(action IN ('SELECT','SKIP')),
 item_id TEXT REFERENCES pinoria_items(id) ON DELETE RESTRICT,
 item_revision INTEGER,
 state TEXT NOT NULL CHECK(state IN ('PENDING','SKIPPED','COMMITTED','FAILED')),
 request_id TEXT NOT NULL CHECK(length(trim(request_id))>0),
 accepted_at TEXT NOT NULL,
 settled_at TEXT,
 expected_self_version INTEGER,
 expected_loadout_version INTEGER,
 admission_audit_id TEXT NOT NULL REFERENCES audit_events(id) ON DELETE RESTRICT,
 settlement_audit_id TEXT REFERENCES audit_events(id) ON DELETE RESTRICT,
 failure_code TEXT CHECK(failure_code IN ('CLOSED','STALE','AUTHORITY_LOST','MEDIA_UNAVAILABLE','NOT_READY')),
 CHECK((action='SELECT' AND item_id IS NOT NULL AND item_revision IS NOT NULL AND item_revision>0 AND state IN ('PENDING','COMMITTED','FAILED'))
 OR (action='SKIP' AND item_id IS NULL AND item_revision IS NULL AND state='SKIPPED')),
 CHECK((state='PENDING' AND settled_at IS NULL AND settlement_audit_id IS NULL) OR (state='SKIPPED' AND settled_at IS NOT NULL AND settlement_audit_id IS NULL)
 OR (state IN ('COMMITTED','FAILED') AND settled_at IS NOT NULL AND settlement_audit_id IS NOT NULL)),
 CHECK((state='COMMITTED' AND expected_self_version IS NOT NULL AND expected_self_version>0 AND expected_loadout_version IS NOT NULL AND expected_loadout_version>=0)
 OR (state<>'COMMITTED' AND expected_self_version IS NULL AND expected_loadout_version IS NULL)),
 CHECK((state='FAILED' AND failure_code IS NOT NULL) OR (state<>'FAILED' AND failure_code IS NULL))
);

INSERT INTO pinoria_student_house_gift_jobs SELECT * FROM pap3003_saved_jobs;
DROP TABLE pap3003_saved_jobs;
DROP VIEW pinoria_student_house_gift_subjects;
CREATE INDEX idx_pinoria_student_house_gift_pending ON pinoria_student_house_gift_jobs(state,accepted_at,visit_id);
CREATE VIEW pinoria_student_house_gift_subjects AS
 SELECT v.id visit_id,v.center_id,v.version visit_version,p.id self_id,p.version self_version
 FROM student_visits v JOIN centers c ON c.id=v.center_id AND c.status='active'
 JOIN student_profile_identity_view sp ON sp.id=v.student_profile_id AND sp.status='ACTIVE'
 JOIN person_student_profile_links l ON l.student_profile_id=v.student_profile_id
 JOIN pinoria_selfs p ON p.person_id=l.person_id AND p.status='ACTIVE'
 WHERE v.checked_out_at IS NULL AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_sessions t WHERE t.id=v.id)
 AND EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=v.student_profile_id AND a.center_id=v.center_id)
 UNION ALL
 SELECT t.id,t.center_id,1,p.id,p.version
 FROM workforce_timekeeping_sessions t
 JOIN centers c ON c.id=t.center_id AND c.status='active'
 JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active'
 JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id
 JOIN pinoria_selfs p ON p.person_id=l.person_id AND p.status='ACTIVE'
 WHERE t.status='OPEN' AND t.check_out_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM student_visits v WHERE v.id=t.id);
-- Explicit audience only. Untagged items are unavailable to learners.
CREATE TABLE pinoria_gift_audience(
 item_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_items(id) ON DELETE CASCADE,
 audience TEXT NOT NULL CHECK(audience IN ('ALL','MALE','FEMALE'))
);
INSERT INTO pinoria_gift_audience(item_id,audience)
 SELECT id,'ALL' FROM pinoria_items WHERE item_key IN (
 'pnr-ward-v002-music-headband',
 'pnr-ward-v002-angel-wings',
 'pnr-ward-v001-hologram-wings',
 'pnr-ward-v001-face-04',
 'pnr-ward-v002-pinecone-knit-hat',
 'pnr-ward-v002-little-wizard-hat',
 'pnr-ward-v001-birthday-hat',
 'pnr-ward-v002-cat-ear-hat',
 'pnr-ward-v002-rabbit-ear-hat',
 'pnr-ward-v002-explorer-hat',
 'pnr-ward-v001-face-01',
 'pnr-ward-v001-face-02',
 'pnr-ward-v001-conical-hat',
 'pnr-ward-v002-flower-crown');
INSERT INTO pinoria_gift_audience(item_id,audience)
 SELECT id,'MALE' FROM pinoria_items WHERE item_key='pnr-ward-v001-painting-outfit-02';
INSERT INTO pinoria_gift_audience(item_id,audience)
 SELECT id,'FEMALE' FROM pinoria_items WHERE item_key IN ('pnr-ward-v001-painting-outfit-01','starter-v001-basic-nu');
CREATE VIEW pinoria_gift_eligible_items AS
 SELECT s.visit_id,s.self_id,i.id item_id
 FROM pinoria_student_house_gift_subjects s
 JOIN pinoria_selfs ps ON ps.id=s.self_id
 LEFT JOIN persons p ON p.id=ps.person_id
 CROSS JOIN pinoria_items i
 LEFT JOIN pinoria_gift_audience g ON g.item_id=i.id
 WHERE i.check_in_item=1 AND (g.audience='ALL' OR g.audience=p.gender
 OR EXISTS(SELECT 1 FROM workforce_timekeeping_sessions t WHERE t.id=s.visit_id AND t.status='OPEN'));
CREATE TRIGGER pinoria_student_house_gift_admit BEFORE INSERT ON pinoria_student_house_gift_jobs
 WHEN NEW.state NOT IN ('PENDING','SKIPPED')
 OR NOT EXISTS(SELECT 1 FROM pinoria_student_house_gift_subjects s WHERE s.visit_id=NEW.visit_id AND s.center_id=NEW.center_id AND s.self_id=NEW.self_id AND s.visit_version=NEW.visit_version)
 OR (SELECT count(*) FROM pinoria_student_house_gift_subjects s WHERE s.visit_id=NEW.visit_id)<>1
 OR NOT EXISTS(SELECT 1 FROM pinoria_student_house_gift_authority a WHERE a.actor_user_id=NEW.actor_user_id AND a.staff_member_id=NEW.staff_member_id AND a.center_id=NEW.center_id)
 OR NEW.candidate_manifest<>(SELECT json_group_array(json_object('itemId',item_id,'revision',revision,'slot',slot,'sha',asset_sha256)) FROM (SELECT * FROM pinoria_student_house_gift_candidates WHERE self_id=NEW.self_id AND item_id IN (SELECT item_id FROM pinoria_gift_eligible_items WHERE visit_id=NEW.visit_id) ORDER BY ((((instr('0123456789abcdef',substr(lower(item_id),-1,1))-1)*1+(instr('0123456789abcdef',substr(lower(item_id),-2,1))-1)*16+(instr('0123456789abcdef',substr(lower(item_id),-3,1))-1)*256+(instr('0123456789abcdef',substr(lower(item_id),-4,1))-1)*4096+(instr('0123456789abcdef',substr(lower(item_id),-5,1))-1)*65536+(instr('0123456789abcdef',substr(lower(item_id),-6,1))-1)*1048576+(instr('0123456789abcdef',substr(lower(item_id),-7,1))-1)*16777216)+1)*((((instr('0123456789abcdef',substr(lower(NEW.visit_id),-1,1))-1)*1+(instr('0123456789abcdef',substr(lower(NEW.visit_id),-2,1))-1)*16+(instr('0123456789abcdef',substr(lower(NEW.visit_id),-3,1))-1)*256+(instr('0123456789abcdef',substr(lower(NEW.visit_id),-4,1))-1)*4096+(instr('0123456789abcdef',substr(lower(NEW.visit_id),-5,1))-1)*65536+(instr('0123456789abcdef',substr(lower(NEW.visit_id),-6,1))-1)*1048576+(instr('0123456789abcdef',substr(lower(NEW.visit_id),-7,1))-1)*16777216)*1000003)%2147483646+1))%2147483647,item_id LIMIT 3))
 OR EXISTS(SELECT 1 FROM json_each(NEW.offer_manifest) j WHERE NOT EXISTS(SELECT 1 FROM json_each(NEW.candidate_manifest) c WHERE c.value=j.value))
 OR json_array_length(NEW.offer_manifest)<>(SELECT count(DISTINCT json_extract(value,'$.itemId')) FROM json_each(NEW.offer_manifest))
 OR (NEW.action='SELECT' AND NOT EXISTS(SELECT 1 FROM json_each(NEW.offer_manifest) j WHERE json_extract(j.value,'$.itemId')=NEW.item_id AND json_extract(j.value,'$.revision')=NEW.item_revision))
 OR NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.id=NEW.admission_audit_id AND a.actor_id=NEW.actor_user_id AND a.subject_id=NEW.visit_id AND a.action=CASE NEW.action WHEN 'SELECT' THEN 'PINORIA_STUDENT_HOUSE_GIFT_ACCEPTED' ELSE 'PINORIA_STUDENT_HOUSE_GIFT_SKIPPED' END AND a.outcome='succeeded')
 BEGIN SELECT RAISE(ABORT,'PINORIA_GIFT_ADMISSION_STALE_OR_DENIED'); END;

CREATE TRIGGER pinoria_student_house_gift_immutable BEFORE UPDATE ON pinoria_student_house_gift_jobs
 WHEN NEW.visit_id<>OLD.visit_id OR NEW.center_id<>OLD.center_id OR NEW.self_id<>OLD.self_id OR NEW.actor_user_id<>OLD.actor_user_id OR NEW.staff_member_id<>OLD.staff_member_id
 OR NEW.visit_version<>OLD.visit_version OR NEW.policy_ref<>OLD.policy_ref OR NEW.command_key_hash<>OLD.command_key_hash OR NEW.request_fingerprint<>OLD.request_fingerprint
 OR NEW.grant_key_hash<>OLD.grant_key_hash OR NEW.wearing_key_hash<>OLD.wearing_key_hash OR NEW.candidate_manifest<>OLD.candidate_manifest OR NEW.offer_manifest<>OLD.offer_manifest
 OR NEW.action<>OLD.action OR NEW.item_id IS NOT OLD.item_id OR NEW.item_revision IS NOT OLD.item_revision OR NEW.request_id<>OLD.request_id
 OR NEW.admission_audit_id<>OLD.admission_audit_id OR NEW.accepted_at<>OLD.accepted_at OR OLD.state<>'PENDING' OR NEW.state NOT IN ('COMMITTED','FAILED')
 BEGIN SELECT RAISE(ABORT,'PINORIA_GIFT_JOB_TRANSITION'); END;
CREATE TRIGGER pinoria_student_house_gift_final BEFORE UPDATE ON pinoria_student_house_gift_jobs WHEN NEW.state='COMMITTED' AND (
 NOT EXISTS(SELECT 1 FROM pinoria_student_house_gift_subjects s WHERE s.visit_id=NEW.visit_id AND s.center_id=NEW.center_id AND s.self_id=NEW.self_id AND s.visit_version=NEW.visit_version AND s.self_version=NEW.expected_self_version+1)
 OR NOT EXISTS(SELECT 1 FROM pinoria_student_house_gift_authority a WHERE a.actor_user_id=NEW.actor_user_id AND a.staff_member_id=NEW.staff_member_id AND a.center_id=NEW.center_id)
 OR NOT EXISTS(SELECT 1 FROM pinoria_items i WHERE i.id=NEW.item_id AND i.revision=NEW.item_revision AND i.check_in_item=1 AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY'))
 OR NOT EXISTS(SELECT 1 FROM pinoria_self_item_command_receipts r JOIN pinoria_self_item_ownership o ON o.self_id=r.self_id AND o.item_id=NEW.item_id AND o.status='ACTIVE'
 JOIN pinoria_self_item_ownership_events e ON e.self_id=o.self_id AND e.item_id=o.item_id AND e.revision=o.revision AND e.action='GRANT' AND e.provenance='SYSTEM' AND e.actor_user_id=NEW.actor_user_id
 WHERE r.self_id=NEW.self_id AND r.actor_user_id=NEW.actor_user_id AND r.command_scope='GRANT' AND r.idempotency_key_hash=NEW.grant_key_hash AND r.request_fingerprint=NEW.request_fingerprint
 AND json_extract(r.result_json,'$.itemId')=NEW.item_id AND json_extract(r.result_json,'$.revision')=o.revision AND json_extract(r.result_json,'$.selfVersion')=NEW.expected_self_version+1)
 OR NOT EXISTS(SELECT 1 FROM pinoria_self_loadout_command_receipts r JOIN pinoria_self_loadouts l ON l.self_id=r.self_id AND l.version=NEW.expected_loadout_version+1 AND l.last_command_key_hash=r.idempotency_key_hash
 JOIN pinoria_self_loadout_slots s ON s.self_id=l.self_id AND s.item_id=NEW.item_id AND s.loadout_version=l.version AND s.item_revision=NEW.item_revision
 JOIN pinoria_self_loadout_events e ON e.self_id=l.self_id AND e.version=l.version AND e.actor_user_id=NEW.actor_user_id AND e.action='SAVE_SLOTS'
 WHERE r.self_id=NEW.self_id AND r.actor_user_id=NEW.actor_user_id AND r.command_scope='SAVE_SLOTS' AND r.idempotency_key_hash=NEW.wearing_key_hash AND r.request_fingerprint=NEW.request_fingerprint AND r.expected_version=NEW.expected_loadout_version)
 OR NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.id=NEW.settlement_audit_id AND a.action='PINORIA_SELF_ITEM_GRANT' AND a.subject_id=NEW.self_id AND a.actor_id=NEW.actor_user_id AND a.outcome='succeeded' AND json_extract(a.payload_json,'$.visitId')=NEW.visit_id AND json_extract(a.payload_json,'$.itemId')=NEW.item_id)
) BEGIN SELECT RAISE(ABORT,'PINORIA_GIFT_FINAL_RECEIPT_MISSING'); END;
CREATE TRIGGER pinoria_student_house_gift_failed BEFORE UPDATE ON pinoria_student_house_gift_jobs WHEN NEW.state='FAILED' AND NOT EXISTS(
 SELECT 1 FROM audit_events a WHERE a.id=NEW.settlement_audit_id AND a.action='PINORIA_STUDENT_HOUSE_GIFT_FAILED' AND a.subject_id=NEW.visit_id AND json_extract(a.payload_json,'$.failureCode')=NEW.failure_code
) BEGIN SELECT RAISE(ABORT,'PINORIA_GIFT_FAILURE_RECEIPT_MISSING'); END;
CREATE TRIGGER pinoria_student_house_gift_no_delete BEFORE DELETE ON pinoria_student_house_gift_jobs BEGIN SELECT RAISE(ABORT,'PINORIA_GIFT_JOB_IMMUTABLE'); END;

CREATE TRIGGER pinoria_gift_keep_visit BEFORE DELETE ON student_visits
 WHEN EXISTS(SELECT 1 FROM pinoria_student_house_gift_jobs WHERE visit_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'PINORIA_GIFT_SOURCE_IN_USE'); END;
CREATE TRIGGER pinoria_gift_keep_session BEFORE DELETE ON workforce_timekeeping_sessions
 WHEN EXISTS(SELECT 1 FROM pinoria_student_house_gift_jobs WHERE visit_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'PINORIA_GIFT_SOURCE_IN_USE'); END;

-- PIS sync is a single atomic command. Replays skip the AFTER trigger.
CREATE TABLE pinoria_gift_sync(
 command_id TEXT PRIMARY KEY NOT NULL, fingerprint TEXT NOT NULL,
 actor_id TEXT NOT NULL REFERENCES access_users(id), items TEXT NOT NULL CHECK(json_valid(items)),
 created_at TEXT NOT NULL
);
CREATE TRIGGER pinoria_apply_gift_sync AFTER INSERT ON pinoria_gift_sync
BEGIN
 SELECT RAISE(ABORT,'GIFT_SYNC_STALE') WHERE EXISTS(
   SELECT 1 FROM json_each(NEW.items) j
   LEFT JOIN pinoria_items i ON i.id=json_extract(j.value,'$.id')
   LEFT JOIN pinoria_gift_audience g ON g.item_id=i.id
   WHERE i.id IS NULL OR i.item_key<>json_extract(j.value,'$.key')
     OR i.revision<>json_extract(j.value,'$.revision')
     OR g.audience IS NOT json_extract(j.value,'$.previous')
 );
 DELETE FROM pinoria_gift_audience WHERE item_id IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.items));
 INSERT INTO pinoria_gift_audience(item_id,audience)
 SELECT json_extract(value,'$.id'),json_extract(value,'$.audience') FROM json_each(NEW.items)
 WHERE json_extract(value,'$.audience') IS NOT NULL;
END;
