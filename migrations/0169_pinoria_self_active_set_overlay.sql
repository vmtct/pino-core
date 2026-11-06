-- PAP-1484 / Epic PAP-1097 (PNR-WARD); MIG-0169 PAP-1499.
-- Starter batch composition is local-only; no Starter transport is enabled.
-- Separate selection/CAS: never a ninth slot or another Item owner.
PRAGMA foreign_keys = ON;

-- Canonical ordered snapshot, including acquisition and render provenance.
-- An incomplete/revoked/unpublished composition produces NO eligible row.
CREATE VIEW pinoria_self_eligible_set_snapshots AS
SELECT self_id,set_item_id,membership_revision,json_group_array(json(member_json)) members_json
FROM (
 SELECT o.self_id,s.id set_item_id,s.published_membership_revision membership_revision,m.ordinal,
  (SELECT count(*) FROM pinoria_item_set_members all_members WHERE all_members.set_item_id=s.id
   AND all_members.set_revision=s.published_membership_revision) member_count,
  json_object('itemId',i.id,'slot',i.slot,'itemRevision',i.revision,
   'ownershipRevision',o.revision,'provenance',o.provenance,
   'displayName',i.display_name,'assetKey',i.asset_key,'assetMimeType',i.asset_mime_type,
   'assetSha256',i.asset_sha256,'positionX',i.position_x,'positionY',i.position_y,
   'scale',i.scale,'rotationDegrees',i.rotation_degrees) member_json
 FROM pinoria_items s
 JOIN pinoria_item_set_members m ON m.set_item_id=s.id AND m.set_revision=s.published_membership_revision
 JOIN pinoria_items i ON i.id=m.member_item_id
 JOIN pinoria_self_item_ownership o ON o.item_id=i.id AND o.status='ACTIVE'
 JOIN pinoria_selfs ps ON ps.id=o.self_id AND ps.status='ACTIVE'
 WHERE s.item_type='SET' AND s.status='PUBLISHED'
  AND i.item_type IN ('WEARABLE','ACCESSORY') AND i.status='PUBLISHED'
  AND i.slot IS NOT NULL AND i.asset_key IS NOT NULL
  AND i.asset_mime_type IN ('image/png','image/webp') AND i.asset_sha256 IS NOT NULL
 ORDER BY o.self_id,s.id,m.ordinal
)
GROUP BY self_id,set_item_id,membership_revision
HAVING count(*)=max(member_count);

CREATE TABLE pinoria_self_set_command_receipts (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
 command_scope TEXT NOT NULL CHECK(command_scope IN ('APPLY_SET','CLEAR_SET','STARTER_SET')),
 idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
 request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
 expected_version INTEGER NOT NULL CHECK(expected_version>=0),
 expected_self_version INTEGER NOT NULL CHECK(expected_self_version>0),
 set_item_id TEXT REFERENCES pinoria_items(id) ON DELETE RESTRICT,
 membership_revision INTEGER,
 members_json TEXT NOT NULL CHECK(json_valid(members_json) AND json_type(members_json)='array'),
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
 request_id TEXT NOT NULL CHECK(length(trim(request_id))>0),
 audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
 FOREIGN KEY(set_item_id,membership_revision) REFERENCES pinoria_item_revisions(item_id,revision) ON DELETE RESTRICT,
 CHECK((command_scope IN ('APPLY_SET','STARTER_SET') AND set_item_id IS NOT NULL AND membership_revision IS NOT NULL AND membership_revision>0)
  OR (command_scope='CLEAR_SET' AND set_item_id IS NULL AND membership_revision IS NULL AND members_json='[]')),
 UNIQUE(command_scope,idempotency_key_hash),
 UNIQUE(self_id,expected_version)
);

CREATE TABLE pinoria_self_active_sets (
 self_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL DEFAULT 0 CHECK(version>=0),
 set_item_id TEXT REFERENCES pinoria_items(id) ON DELETE RESTRICT,
 membership_revision INTEGER,
 members_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(members_json) AND json_type(members_json)='array'),
 last_receipt_id TEXT UNIQUE REFERENCES pinoria_self_set_command_receipts(id) ON DELETE RESTRICT,
 updated_at TEXT NOT NULL,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 FOREIGN KEY(set_item_id,membership_revision) REFERENCES pinoria_item_revisions(item_id,revision) ON DELETE RESTRICT,
 CHECK((set_item_id IS NULL AND membership_revision IS NULL AND members_json='[]')
  OR (set_item_id IS NOT NULL AND membership_revision IS NOT NULL AND membership_revision>0 AND json_array_length(members_json) BETWEEN 1 AND 8))
);

CREATE TABLE pinoria_self_set_events (
 receipt_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_self_set_command_receipts(id) ON DELETE RESTRICT,
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(version>0),
 before_set_item_id TEXT REFERENCES pinoria_items(id) ON DELETE RESTRICT,
 before_membership_revision INTEGER,
 before_members_json TEXT NOT NULL CHECK(json_valid(before_members_json)),
 UNIQUE(self_id,version)
);

CREATE TRIGGER pinoria_self_active_set_insert_guard BEFORE INSERT ON pinoria_self_active_sets
WHEN NEW.version<>0 OR NEW.set_item_id IS NOT NULL OR NEW.last_receipt_id IS NOT NULL
 OR NOT EXISTS(SELECT 1 FROM pinoria_selfs WHERE id=NEW.self_id AND status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_INITIAL_STATE'); END;

CREATE TRIGGER pinoria_self_set_receipt_guard BEFORE INSERT ON pinoria_self_set_command_receipts BEGIN
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_VERSION_CONFLICT') WHERE NOT EXISTS(
  SELECT 1 FROM pinoria_self_active_sets a JOIN pinoria_selfs s ON s.id=a.self_id
  WHERE a.self_id=NEW.self_id AND a.version=NEW.expected_version
   AND s.status='ACTIVE' AND s.version=NEW.expected_self_version);
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_AUDIT_REQUIRED') WHERE NOT EXISTS(
  SELECT 1 FROM audit_events e WHERE e.id=NEW.audit_event_id
   AND e.actor_type='user' AND e.actor_id=NEW.actor_user_id AND e.subject_type='pinoria_self'
   AND e.subject_id=NEW.self_id AND e.request_id=NEW.request_id
   AND e.action='PINORIA_SELF_'||NEW.command_scope AND e.outcome='succeeded');
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_INELIGIBLE') WHERE NEW.command_scope IN ('APPLY_SET','STARTER_SET') AND NOT EXISTS(
  SELECT 1 FROM pinoria_self_eligible_set_snapshots e WHERE e.self_id=NEW.self_id
   AND e.set_item_id=NEW.set_item_id AND e.membership_revision=NEW.membership_revision
   AND e.members_json=NEW.members_json);
END;

CREATE TRIGGER pinoria_self_active_set_update_guard BEFORE UPDATE ON pinoria_self_active_sets BEGIN
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_VERSION_CONFLICT') WHERE NEW.self_id<>OLD.self_id
  OR NEW.version<>OLD.version+1 OR NOT EXISTS(
   SELECT 1 FROM pinoria_self_set_command_receipts r JOIN pinoria_selfs s ON s.id=r.self_id
   WHERE r.id=NEW.last_receipt_id AND r.self_id=OLD.self_id AND r.expected_version=OLD.version
    AND s.status='ACTIVE' AND ((r.command_scope='STARTER_SET' AND s.version=r.expected_self_version+1)
      OR (r.command_scope<>'STARTER_SET' AND s.version=r.expected_self_version))
    AND (r.command_scope<>'STARTER_SET' OR EXISTS(SELECT 1 FROM pinoria_self_starter_claims c WHERE c.receipt_id=r.id AND c.self_id=r.self_id))
    AND r.set_item_id IS NEW.set_item_id AND r.membership_revision IS NEW.membership_revision
    AND r.members_json=NEW.members_json AND r.actor_user_id=NEW.updated_by_user_id
    AND r.created_at=NEW.updated_at);
 -- Recheck eligibility at state write, never trust an earlier application SELECT.
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_INELIGIBLE') WHERE NEW.set_item_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM pinoria_self_eligible_set_snapshots e WHERE e.self_id=NEW.self_id
   AND e.set_item_id=NEW.set_item_id AND e.membership_revision=NEW.membership_revision
   AND e.members_json=NEW.members_json);
END;

-- State, immutable history and preinserted audit share the caller's D1 batch.
CREATE TRIGGER pinoria_self_active_set_event AFTER UPDATE ON pinoria_self_active_sets BEGIN
 INSERT INTO pinoria_self_set_events(receipt_id,self_id,version,before_set_item_id,before_membership_revision,before_members_json)
 VALUES(NEW.last_receipt_id,NEW.self_id,NEW.version,OLD.set_item_id,OLD.membership_revision,OLD.members_json);
END;
CREATE TRIGGER pinoria_self_set_event_guard BEFORE INSERT ON pinoria_self_set_events
WHEN NOT EXISTS(SELECT 1 FROM pinoria_self_active_sets a WHERE a.self_id=NEW.self_id
 AND a.version=NEW.version AND a.last_receipt_id=NEW.receipt_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_EVENT_STALE'); END;

-- Existing S4 revoke must fail closed until its writer batches ClearSet first.
-- Clearing by snapshotted membership also works after SET unpublish/republish.
CREATE TRIGGER pinoria_self_set_member_revoke_guard BEFORE UPDATE OF status ON pinoria_self_item_ownership
WHEN OLD.status='ACTIVE' AND NEW.status='REVOKED' AND EXISTS(
 SELECT 1 FROM pinoria_self_active_sets a,json_each(a.members_json) m
 WHERE a.self_id=OLD.self_id AND json_extract(m.value,'$.itemId')=OLD.item_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_MEMBER_REVOKE_REQUIRES_ATOMIC_CLEAR'); END;

CREATE TRIGGER pinoria_self_active_set_no_delete BEFORE DELETE ON pinoria_self_active_sets
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_STATE_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_set_receipt_no_update BEFORE UPDATE ON pinoria_self_set_command_receipts
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_set_receipt_no_delete BEFORE DELETE ON pinoria_self_set_command_receipts
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_set_event_no_update BEFORE UPDATE ON pinoria_self_set_events
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_set_event_no_delete BEFORE DELETE ON pinoria_self_set_events
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_EVENT_IMMUTABLE'); END;

-- PAP-1484 Starter composition. This migration is still unapplied; no S4/S5
-- migration or existing state is rewritten. Freeze catalog facts in SQL before
-- planning grants and compare these exact bytes again inside the batch.
CREATE VIEW pinoria_starter_set_catalog_snapshots AS
SELECT set_item_id,membership_revision,json_group_array(json(member_json)) catalog_json
FROM (
 SELECT s.id set_item_id,s.published_membership_revision membership_revision,m.ordinal,
  (SELECT count(*) FROM pinoria_item_set_members all_members WHERE all_members.set_item_id=s.id
   AND all_members.set_revision=s.published_membership_revision) member_count,
  i.slot,
  json_object('itemId',i.id,'itemRevision',i.revision,'slot',i.slot,
   'displayName',i.display_name,'assetKey',i.asset_key,'assetMimeType',i.asset_mime_type,
   'assetSha256',i.asset_sha256,'positionX',i.position_x,'positionY',i.position_y,
   'scale',i.scale,'rotationDegrees',i.rotation_degrees) member_json
 FROM pinoria_items s
 JOIN pinoria_item_set_members m ON m.set_item_id=s.id AND m.set_revision=s.published_membership_revision
 JOIN pinoria_items i ON i.id=m.member_item_id
 WHERE s.item_type='SET' AND s.status='PUBLISHED' AND s.starter_eligible=1
  AND i.item_type IN ('WEARABLE','ACCESSORY') AND i.status='PUBLISHED'
  AND i.slot IS NOT NULL AND i.asset_key IS NOT NULL
  AND i.asset_mime_type IN ('image/png','image/webp') AND i.asset_sha256 IS NOT NULL
 ORDER BY s.id,m.ordinal
)
GROUP BY set_item_id,membership_revision
HAVING count(*)=max(member_count) AND count(*) BETWEEN 1 AND 8
 AND count(DISTINCT slot)=count(*)
 AND sum(slot='HAIR')=1 AND sum(slot='FACE')=1 AND sum(slot='OUTFIT')=1;

CREATE TABLE pinoria_self_starter_claims (
 self_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
 receipt_id TEXT NOT NULL UNIQUE REFERENCES pinoria_self_set_command_receipts(id) ON DELETE RESTRICT,
 catalog_json TEXT NOT NULL CHECK(json_valid(catalog_json) AND json_type(catalog_json)='array'),
 grants_json TEXT NOT NULL CHECK(json_valid(grants_json) AND json_type(grants_json)='array' AND json_array_length(grants_json) BETWEEN 0 AND 8)
);
CREATE TRIGGER pinoria_self_starter_claim_guard BEFORE INSERT ON pinoria_self_starter_claims BEGIN
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_STARTER_CONFLICT') WHERE NOT EXISTS(
  SELECT 1 FROM pinoria_self_set_command_receipts r
  JOIN pinoria_selfs s ON s.id=r.self_id
  JOIN pinoria_self_active_sets a ON a.self_id=s.id
  JOIN pinoria_starter_set_catalog_snapshots c ON c.set_item_id=r.set_item_id
   AND c.membership_revision=r.membership_revision AND c.catalog_json=NEW.catalog_json
  JOIN pinoria_self_eligible_set_snapshots e ON e.self_id=s.id AND e.set_item_id=r.set_item_id
   AND e.membership_revision=r.membership_revision AND e.members_json=r.members_json
  WHERE r.id=NEW.receipt_id AND r.self_id=NEW.self_id AND r.command_scope='STARTER_SET'
   AND r.center_id IS NOT NULL AND s.status='ACTIVE' AND s.version=r.expected_self_version
   AND a.version=r.expected_version);
 -- Each missing-member write must have canonical immutable S4 evidence and a
 -- distinct matching audit and no redundant grant for already ACTIVE owners.
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_STARTER_EVIDENCE_REQUIRED') WHERE EXISTS(
  SELECT 1 FROM json_each(NEW.grants_json) g WHERE NOT EXISTS(
   SELECT 1 FROM pinoria_self_set_command_receipts sr
   JOIN pinoria_self_item_command_receipts r ON r.id=json_extract(g.value,'$.receiptId')
   JOIN pinoria_self_item_ownership o ON o.self_id=sr.self_id AND o.item_id=json_extract(g.value,'$.itemId')
   JOIN pinoria_self_item_ownership_events e ON e.id=json_extract(g.value,'$.eventId')
   JOIN audit_events a ON a.id=json_extract(g.value,'$.auditId')
   WHERE sr.id=NEW.receipt_id AND r.self_id=sr.self_id AND r.command_scope='GRANT'
    AND r.actor_user_id=sr.actor_user_id AND r.request_id=sr.request_id
    AND r.idempotency_key_hash=json_extract(g.value,'$.keyHash')
    AND r.request_fingerprint=json_extract(g.value,'$.fingerprint') AND r.created_at=sr.created_at
    AND o.status='ACTIVE' AND o.provenance='STARTER_SET' AND o.revision=json_extract(g.value,'$.revision')
    AND o.last_actor_user_id=sr.actor_user_id AND o.last_reason=sr.reason AND o.updated_at=sr.created_at
    AND json_extract(r.result_json,'$.selfId')=o.self_id AND json_extract(r.result_json,'$.itemId')=o.item_id
    AND json_extract(r.result_json,'$.status')='ACTIVE' AND json_extract(r.result_json,'$.revision')=o.revision
    AND json_extract(r.result_json,'$.selfVersion')=sr.expected_self_version+1
    AND e.self_id=o.self_id AND e.item_id=o.item_id AND e.revision=o.revision
    AND e.action='GRANT' AND e.provenance='STARTER_SET' AND e.actor_user_id=sr.actor_user_id
    AND e.request_id=sr.request_id AND e.reason=sr.reason
    AND e.created_at=sr.created_at
    AND a.actor_type='user' AND a.actor_id=sr.actor_user_id AND a.subject_type='pinoria_self'
    AND a.subject_id=sr.self_id AND a.action='PINORIA_SELF_ITEM_GRANT' AND a.outcome='succeeded'
    AND a.request_id=sr.request_id AND json_extract(a.payload_json,'$.itemId')=o.item_id
    AND a.occurred_at=sr.created_at
    AND json_extract(a.payload_json,'$.revision')=o.revision
    AND json_extract(a.payload_json,'$.provenance')='STARTER_SET'
    AND EXISTS(SELECT 1 FROM json_each(sr.members_json) m WHERE json_extract(m.value,'$.itemId')=o.item_id)
  ));
END;
-- Claim admission validates the old Self CAS and advances it exactly once.
-- The Set update guard requires this claim and the resulting Self version.
CREATE TRIGGER pinoria_self_starter_claim_cas AFTER INSERT ON pinoria_self_starter_claims BEGIN
 UPDATE pinoria_selfs SET version=version+1,
  updated_at=(SELECT created_at FROM pinoria_self_set_command_receipts WHERE id=NEW.receipt_id)
 WHERE id=NEW.self_id AND status='ACTIVE'
  AND version=(SELECT expected_self_version FROM pinoria_self_set_command_receipts WHERE id=NEW.receipt_id);
END;
CREATE TRIGGER pinoria_self_starter_claim_no_update BEFORE UPDATE ON pinoria_self_starter_claims
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_STARTER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_starter_claim_no_delete BEFORE DELETE ON pinoria_self_starter_claims
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_STARTER_IMMUTABLE'); END;
