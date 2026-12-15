-- PAP-2768 / PAP-650. MIG-0222 candidate; predecessor 0221_workforce_staff_current_bank_profile.sql.
-- Forward-only additive Gift jobs, no permission grant or data backfill.
PRAGMA foreign_keys=ON;

CREATE TABLE pinoria_student_house_gift_jobs (
 visit_id TEXT PRIMARY KEY NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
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
CREATE INDEX idx_pinoria_student_house_gift_pending ON pinoria_student_house_gift_jobs(state,accepted_at,visit_id);
CREATE VIEW pinoria_student_house_gift_subjects AS
 SELECT v.id visit_id,v.center_id,v.version visit_version,p.id self_id,p.version self_version
 FROM student_visits v JOIN centers c ON c.id=v.center_id AND c.status='active'
 JOIN student_profile_identity_view sp ON sp.id=v.student_profile_id AND sp.status='ACTIVE'
 JOIN person_student_profile_links l ON l.student_profile_id=v.student_profile_id
 JOIN pinoria_selfs p ON p.person_id=l.person_id AND p.status='ACTIVE'
 WHERE v.checked_out_at IS NULL
 AND EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=v.student_profile_id AND a.center_id=v.center_id);
-- Same canonical candidate order and filter as PAP-2041; renderability is
-- independently verified by the trusted R2 supplier before passing offer stamps.
CREATE VIEW pinoria_student_house_gift_candidates AS
 SELECT s.id self_id,i.id item_id,i.revision,i.slot,i.asset_sha256,i.display_name
 FROM pinoria_selfs s CROSS JOIN pinoria_items i WHERE s.status='ACTIVE' AND i.status='PUBLISHED'
 AND i.check_in_item=1 AND i.item_type IN ('WEARABLE','ACCESSORY')
 AND length(trim(i.display_name))>0 AND length(trim(i.asset_key))>0
 AND i.asset_mime_type IN ('image/png','image/webp') AND i.asset_byte_size BETWEEN 1 AND 10485760
 AND length(i.asset_sha256)=64 AND i.asset_sha256 NOT GLOB '*[^0-9a-f]*'
 AND NOT EXISTS(SELECT 1 FROM pinoria_self_item_ownership o WHERE o.self_id=s.id AND o.item_id=i.id AND (o.status IS NULL OR o.status<>'REVOKED'));
-- Deliberately exact CENTER assignments only, not BO Manual or GLOBAL fallback.
CREATE VIEW pinoria_student_house_gift_authority AS
 SELECT u.id actor_user_id,u.staff_member_id,a.scope_id center_id
 FROM access_users u JOIN workforce_staff_members w ON w.id=u.staff_member_id AND w.status='active'
 JOIN access_role_assignments a ON a.user_id=u.id AND a.status='active' AND a.scope_type='CENTER'
 JOIN access_roles r ON r.id=a.role_id AND r.status='active'
 JOIN access_role_permissions rp ON rp.role_id=r.id
 JOIN access_permissions p ON p.id=rp.permission_id
 WHERE u.status='active' AND julianday(a.effective_from)<=julianday('now')
 AND (a.effective_until IS NULL OR julianday(a.effective_until)>julianday('now'))
 AND p.permission_key IN ('pinoria.student_house.gift.resolve','pinoria.tv.dressing.view','pinoria.tv.published.view')
 GROUP BY u.id,u.staff_member_id,a.scope_id HAVING count(DISTINCT p.permission_key)=3;

CREATE TRIGGER pinoria_student_house_gift_admit BEFORE INSERT ON pinoria_student_house_gift_jobs
 WHEN NEW.state NOT IN ('PENDING','SKIPPED')
 OR NOT EXISTS(SELECT 1 FROM pinoria_student_house_gift_subjects s WHERE s.visit_id=NEW.visit_id AND s.center_id=NEW.center_id AND s.self_id=NEW.self_id AND s.visit_version=NEW.visit_version)
 OR (SELECT count(*) FROM pinoria_student_house_gift_subjects s WHERE s.visit_id=NEW.visit_id)<>1
 OR NOT EXISTS(SELECT 1 FROM pinoria_student_house_gift_authority a WHERE a.actor_user_id=NEW.actor_user_id AND a.staff_member_id=NEW.staff_member_id AND a.center_id=NEW.center_id)
 OR NEW.candidate_manifest<>(SELECT json_group_array(json_object('itemId',item_id,'revision',revision,'slot',slot,'sha',asset_sha256)) FROM (SELECT * FROM pinoria_student_house_gift_candidates WHERE self_id=NEW.self_id ORDER BY display_name,item_id LIMIT 3))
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
