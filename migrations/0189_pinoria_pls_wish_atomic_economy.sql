-- PAP-2102 / PAP-2029 / PNR-WISH. MIG-0189 atomic package; protected Staging CD only after exact admission.
-- All six components belong in one atomic migration; no runtime reader may ship separately.

-- PAP-2029 / PNR-WISH. Non-deployable candidate; final settlement guards required.

-- Exact forward definitions through 0186, including 0181 personal slots.

DROP TRIGGER pinoria_self_item_owner_insert_guard;

DROP TRIGGER pinoria_self_item_owner_update_guard;

DROP TRIGGER pinoria_self_item_owner_no_delete;

DROP TRIGGER pinoria_self_item_event_state_guard;

DROP TRIGGER pinoria_self_item_event_no_update;

DROP TRIGGER pinoria_self_item_event_no_delete;

DROP TRIGGER pinoria_self_item_revoke_equipped_guard;

DROP TRIGGER pinoria_self_loadout_slots_insert_guard;

DROP TRIGGER pinoria_self_set_receipt_guard;

DROP TRIGGER pinoria_self_set_member_revoke_guard;

DROP TRIGGER pinoria_self_active_set_update_guard;

DROP TRIGGER pinoria_self_starter_claim_guard;

DROP VIEW pinoria_self_eligible_set_snapshots;

CREATE TABLE pinoria_self_item_ownership_wish_new (
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  item_id TEXT NOT NULL REFERENCES pinoria_items(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),
  revision INTEGER NOT NULL CHECK(revision>0),
  provenance TEXT NOT NULL CHECK(provenance IN ('BO_MANUAL','STARTER_SET','SYSTEM','WISH_DRAW')),
  last_actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  last_reason TEXT NOT NULL CHECK(length(trim(last_reason)) BETWEEN 1 AND 1000),
  first_granted_at TEXT NOT NULL,
  revoked_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(self_id,item_id),
  CHECK((status='ACTIVE' AND revoked_at IS NULL) OR (status='REVOKED' AND revoked_at IS NOT NULL))
);

INSERT INTO pinoria_self_item_ownership_wish_new SELECT * FROM pinoria_self_item_ownership;

CREATE TABLE pinoria_self_item_ownership_events_wish_new (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  self_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),
  action TEXT NOT NULL CHECK(action IN ('GRANT','REVOKE')),
  provenance TEXT NOT NULL CHECK(provenance IN ('BO_MANUAL','STARTER_SET','SYSTEM','WISH_DRAW')),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  request_id TEXT NOT NULL CHECK(length(trim(request_id))>0),
  created_at TEXT NOT NULL,
  FOREIGN KEY(self_id,item_id) REFERENCES pinoria_self_item_ownership_wish_new(self_id,item_id) ON DELETE RESTRICT,
  UNIQUE(self_id,item_id,revision)
);

INSERT INTO pinoria_self_item_ownership_events_wish_new SELECT * FROM pinoria_self_item_ownership_events;

DROP TABLE pinoria_self_item_ownership_events;

DROP TABLE pinoria_self_item_ownership;

ALTER TABLE pinoria_self_item_ownership_wish_new RENAME TO pinoria_self_item_ownership;

ALTER TABLE pinoria_self_item_ownership_events_wish_new RENAME TO pinoria_self_item_ownership_events;

CREATE INDEX idx_pinoria_self_item_ownership_active ON pinoria_self_item_ownership(self_id,status,item_id);

CREATE INDEX idx_pinoria_self_item_events_self ON pinoria_self_item_ownership_events(self_id,created_at DESC);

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

CREATE TRIGGER pinoria_self_item_owner_insert_guard BEFORE INSERT ON pinoria_self_item_ownership
WHEN NEW.status<>'ACTIVE' OR NEW.revision<>1 OR NOT EXISTS (
  SELECT 1 FROM pinoria_selfs s WHERE s.id=NEW.self_id AND s.status='ACTIVE'
) OR NOT EXISTS (
  SELECT 1 FROM pinoria_items i WHERE i.id=NEW.item_id
    AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_INELIGIBLE_GRANT'); END;

CREATE TRIGGER pinoria_self_item_owner_update_guard BEFORE UPDATE ON pinoria_self_item_ownership
WHEN NEW.self_id<>OLD.self_id OR NEW.item_id<>OLD.item_id
 OR NEW.first_granted_at<>OLD.first_granted_at OR NEW.revision<>OLD.revision+1
 OR NEW.status=OLD.status
 OR (NEW.status='ACTIVE' AND NOT EXISTS (
   SELECT 1 FROM pinoria_selfs s JOIN pinoria_items i
    ON i.id=NEW.item_id WHERE s.id=NEW.self_id AND s.status='ACTIVE'
    AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')
 ))
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_INVALID_TRANSITION'); END;

CREATE TRIGGER pinoria_self_item_owner_no_delete BEFORE DELETE ON pinoria_self_item_ownership
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_OWNERSHIP_IMMUTABLE'); END;

CREATE TRIGGER pinoria_self_item_event_state_guard BEFORE INSERT ON pinoria_self_item_ownership_events
WHEN NOT EXISTS (
 SELECT 1 FROM pinoria_self_item_ownership o
 WHERE o.self_id=NEW.self_id AND o.item_id=NEW.item_id
 AND o.revision=NEW.revision
 AND o.status=CASE NEW.action WHEN 'GRANT' THEN 'ACTIVE' ELSE 'REVOKED' END
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_EVENT_STALE'); END;

CREATE TRIGGER pinoria_self_item_event_no_update BEFORE UPDATE ON pinoria_self_item_ownership_events
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_EVENT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_self_item_event_no_delete BEFORE DELETE ON pinoria_self_item_ownership_events
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_EVENT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_self_item_revoke_equipped_guard
BEFORE UPDATE OF status ON pinoria_self_item_ownership
WHEN OLD.status='ACTIVE' AND NEW.status='REVOKED'
  AND EXISTS(SELECT 1 FROM pinoria_self_loadout_slots s WHERE s.self_id=OLD.self_id AND s.item_id=OLD.item_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_EQUIPPED_REVOKE_REQUIRES_ATOMIC_UNEQUIP'); END;

CREATE TRIGGER pinoria_self_loadout_slots_insert_guard
BEFORE INSERT ON pinoria_self_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_self_loadouts l
  JOIN pinoria_self_loadout_command_receipts r ON r.self_id=l.self_id AND r.command_scope='SAVE_SLOTS'
    AND r.idempotency_key_hash=l.last_command_key_hash
  WHERE l.self_id=NEW.self_id AND l.version=NEW.loadout_version
)
OR NOT EXISTS(
  SELECT 1 FROM pinoria_self_item_ownership o
  WHERE o.self_id=NEW.self_id AND o.item_id=NEW.item_id AND o.status='ACTIVE'
)
OR NOT EXISTS(
  SELECT 1 FROM pinoria_items i
  WHERE i.id=NEW.item_id AND i.slot=NEW.slot
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_SLOT_GUARD'); END;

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

CREATE TRIGGER pinoria_self_set_member_revoke_guard BEFORE UPDATE OF status ON pinoria_self_item_ownership
WHEN OLD.status='ACTIVE' AND NEW.status='REVOKED' AND EXISTS(
 SELECT 1 FROM pinoria_self_active_sets a,json_each(a.members_json) m
 WHERE a.self_id=OLD.self_id AND json_extract(m.value,'$.itemId')=OLD.item_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_SET_MEMBER_REVOKE_REQUIRES_ATOMIC_CLEAR'); END;

CREATE TRIGGER pinoria_self_active_set_update_guard BEFORE UPDATE ON pinoria_self_active_sets BEGIN
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_VERSION_CONFLICT') WHERE NEW.self_id<>OLD.self_id
  OR NEW.version<>OLD.version+1 OR NOT EXISTS(
   SELECT 1 FROM pinoria_self_set_command_receipts r JOIN pinoria_selfs s ON s.id=r.self_id
   WHERE r.id=NEW.last_receipt_id AND r.self_id=OLD.self_id AND r.expected_version=OLD.version
    AND s.status='ACTIVE' AND ((r.command_scope='STARTER_SET' AND s.version=r.expected_self_version+1)
      OR (r.command_scope<>'STARTER_SET' AND s.version=r.expected_self_version))
    AND (r.command_scope<>'STARTER_SET' OR EXISTS(SELECT 1 FROM pinoria_self_starter_claims c WHERE c.receipt_id=r.id AND c.self_id=r.self_id))
    AND ((
     COALESCE(json_extract(r.result_json,'$.equipMode'),'LEGACY_OVERLAY')='LEGACY_OVERLAY'
     AND r.set_item_id IS NEW.set_item_id AND r.membership_revision IS NEW.membership_revision AND r.members_json=NEW.members_json
    ) OR (
     r.command_scope='STARTER_SET' AND json_extract(r.result_json,'$.equipMode')='PERSONAL_SLOTS'
     AND NEW.set_item_id IS NULL AND NEW.membership_revision IS NULL AND NEW.members_json='[]'
     AND json_extract(r.result_json,'$.starterSetItemId')=r.set_item_id
     AND json_extract(r.result_json,'$.starterMembershipRevision')=r.membership_revision
     AND EXISTS(SELECT 1 FROM pinoria_self_loadouts l
       JOIN pinoria_self_loadout_command_receipts lr ON lr.self_id=l.self_id AND lr.idempotency_key_hash=l.last_command_key_hash
       JOIN pinoria_self_loadout_events le ON le.self_id=l.self_id AND le.version=l.version AND le.action='SAVE_SLOTS'
       WHERE l.self_id=r.self_id AND l.version=json_extract(r.result_json,'$.loadoutVersion')
        AND lr.command_scope='SAVE_SLOTS' AND lr.idempotency_key_hash=json_extract(r.result_json,'$.loadoutKeyHash')
        AND lr.expected_version+1=l.version AND lr.actor_user_id=r.actor_user_id AND lr.request_id=r.request_id AND lr.created_at=r.created_at
        AND le.actor_user_id=r.actor_user_id AND le.request_id=r.request_id AND le.created_at=r.created_at
        AND json_extract(lr.result_json,'$.ready')=1)
     AND NOT EXISTS(SELECT 1 FROM pinoria_self_starter_claims c,json_each(c.catalog_json) m
       WHERE c.receipt_id=r.id AND NOT EXISTS(SELECT 1 FROM pinoria_self_loadout_slots l
        WHERE l.self_id=r.self_id AND l.slot=json_extract(m.value,'$.slot') AND l.item_id=json_extract(m.value,'$.itemId')
         AND l.loadout_version=json_extract(r.result_json,'$.loadoutVersion')
         AND l.item_revision=json_extract(m.value,'$.itemRevision') AND l.asset_key_snapshot=json_extract(m.value,'$.assetKey')
         AND l.asset_sha256_snapshot=json_extract(m.value,'$.assetSha256') AND l.asset_mime_type_snapshot=json_extract(m.value,'$.assetMimeType')
         AND l.display_name_snapshot=json_extract(m.value,'$.displayName')
         AND l.position_x_snapshot=json_extract(m.value,'$.positionX') AND l.position_y_snapshot=json_extract(m.value,'$.positionY')
         AND l.scale_snapshot=json_extract(m.value,'$.scale') AND l.rotation_degrees_snapshot IS json_extract(m.value,'$.rotationDegrees')))
    )) AND r.actor_user_id=NEW.updated_by_user_id
    AND r.created_at=NEW.updated_at);
 -- Recheck eligibility at state write, never trust an earlier application SELECT.
 SELECT RAISE(ABORT,'PINORIA_SELF_SET_INELIGIBLE') WHERE NEW.set_item_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM pinoria_self_eligible_set_snapshots e WHERE e.self_id=NEW.self_id
   AND e.set_item_id=NEW.set_item_id AND e.membership_revision=NEW.membership_revision
   AND e.members_json=NEW.members_json);
END;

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
   WHERE (sr.id=NEW.receipt_id AND r.self_id=sr.self_id AND r.command_scope='GRANT'
    AND r.actor_user_id=sr.actor_user_id AND r.request_id=sr.request_id
    AND r.idempotency_key_hash=json_extract(g.value,'$.keyHash')
    AND r.request_fingerprint=json_extract(g.value,'$.fingerprint') AND r.created_at=sr.created_at)
    AND (o.status='ACTIVE' AND o.provenance='STARTER_SET' AND o.revision=json_extract(g.value,'$.revision')
    AND o.last_actor_user_id=sr.actor_user_id AND o.last_reason=sr.reason AND o.updated_at=sr.created_at
    AND json_extract(r.result_json,'$.selfId')=o.self_id AND json_extract(r.result_json,'$.itemId')=o.item_id
    AND json_extract(r.result_json,'$.status')='ACTIVE' AND json_extract(r.result_json,'$.revision')=o.revision
    AND json_extract(r.result_json,'$.selfVersion')=sr.expected_self_version+1)
    AND (e.self_id=o.self_id AND e.item_id=o.item_id AND e.revision=o.revision
    AND e.action='GRANT' AND e.provenance='STARTER_SET' AND e.actor_user_id=sr.actor_user_id
    AND e.request_id=sr.request_id AND e.reason=sr.reason
    AND e.created_at=sr.created_at)
    AND (a.actor_type='user' AND a.actor_id=sr.actor_user_id AND a.subject_type='pinoria_self'
    AND a.subject_id=sr.self_id AND a.action='PINORIA_SELF_ITEM_GRANT' AND a.outcome='succeeded'
    AND a.request_id=sr.request_id AND json_extract(a.payload_json,'$.itemId')=o.item_id
    AND a.occurred_at=sr.created_at
    AND json_extract(a.payload_json,'$.revision')=o.revision
    AND json_extract(a.payload_json,'$.provenance')='STARTER_SET')
    AND EXISTS(SELECT 1 FROM json_each(sr.members_json) m WHERE json_extract(m.value,'$.itemId')=o.item_id)
  ));
END;

-- PAP-2029 / PNR-WISH. Candidate migration component; do not deploy alone.
-- The final settlement batch must bind these facts to policy, pity, outcome and ownership CAS.
CREATE TABLE pinoria_wish_pls_debits (
  id TEXT PRIMARY KEY NOT NULL,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  unit_cost INTEGER NOT NULL CHECK(typeof(unit_cost)='integer' AND unit_cost BETWEEN 1 AND 1000000),
  draw_count INTEGER NOT NULL CHECK(typeof(draw_count)='integer' AND draw_count BETWEEN 1 AND 10),
  request_key_hash TEXT NOT NULL UNIQUE CHECK(length(request_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_pinoria_wish_pls_debits_student ON pinoria_wish_pls_debits(student_profile_id);
-- Exact full refund only. The final reversal batch must guard dependent ownership/pity.
CREATE TABLE pinoria_wish_pls_refunds (
  debit_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_wish_pls_debits(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(trim(reason))>0),
  request_key_hash TEXT NOT NULL UNIQUE CHECK(length(request_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  created_at TEXT NOT NULL
);
CREATE VIEW pinoria_pls_balances AS
SELECT s.id AS student_profile_id,
  COALESCE((SELECT SUM(CAST(json_extract(cr.result_json,'$.amount') AS INTEGER))
    FROM command_receipts cr WHERE cr.command_scope='pinoria.pls.toppi_practice.v1' AND cr.subject_id=s.id),0)
  - COALESCE((SELECT SUM(p.price_pls) FROM pinoria_shop_purchases p WHERE p.student_profile_id=s.id),0)
  - COALESCE((SELECT SUM(d.unit_cost*d.draw_count) FROM pinoria_wish_pls_debits d
    WHERE d.student_profile_id=s.id AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_refunds r WHERE r.debit_id=d.id)),0)
  AS balance
FROM student_profiles s;
DROP TRIGGER pinoria_shop_purchase_balance;
CREATE TRIGGER pinoria_shop_purchase_balance BEFORE INSERT ON pinoria_shop_purchases
WHEN NEW.price_pls > COALESCE((SELECT balance FROM pinoria_pls_balances WHERE student_profile_id=NEW.student_profile_id),0)
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_INSUFFICIENT_PLS'); END;
CREATE TRIGGER pinoria_wish_pls_debit_guard BEFORE INSERT ON pinoria_wish_pls_debits
WHEN NOT EXISTS(SELECT 1 FROM student_profiles WHERE id=NEW.student_profile_id AND status='ACTIVE')
  OR NEW.unit_cost*NEW.draw_count > COALESCE((SELECT balance FROM pinoria_pls_balances WHERE student_profile_id=NEW.student_profile_id),0)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_INSUFFICIENT_PLS'); END;
CREATE TRIGGER pinoria_wish_pls_refund_guard BEFORE INSERT ON pinoria_wish_pls_refunds
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_debits WHERE id=NEW.debit_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_DEBIT_NOT_FOUND'); END;
CREATE TRIGGER pinoria_wish_pls_debit_no_update BEFORE UPDATE ON pinoria_wish_pls_debits
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_DEBIT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_pls_debit_no_delete BEFORE DELETE ON pinoria_wish_pls_debits
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_DEBIT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_pls_refund_no_update BEFORE UPDATE ON pinoria_wish_pls_refunds
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_REFUND_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_pls_refund_no_delete BEFORE DELETE ON pinoria_wish_pls_refunds
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_REFUND_IMMUTABLE'); END;

-- PAP-2029 / PNR-WISH. Static candidate, NOT independently deployable.
-- Requires balance candidate first. Published snapshots only: draft/publication
-- service, canonical Item rarity (PAP-2087), outcome/grant/ACL fences still required.
CREATE TABLE pinoria_pls_wish_policy_revisions (
 id TEXT PRIMARY KEY NOT NULL,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 sequence INTEGER NOT NULL CHECK(typeof(sequence)='integer' AND sequence>0),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 unit_cost INTEGER NOT NULL CHECK(typeof(unit_cost)='integer' AND unit_cost BETWEEN 1 AND 1000000),
 definition_json TEXT NOT NULL CHECK(json_valid(definition_json) AND json_type(definition_json)='object'),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 UNIQUE(center_id,sequence), UNIQUE(center_id,id)
);
CREATE TABLE pinoria_pls_wish_active_policy (
 center_id TEXT PRIMARY KEY NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 revision_id TEXT NOT NULL REFERENCES pinoria_pls_wish_policy_revisions(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 FOREIGN KEY(center_id,revision_id) REFERENCES pinoria_pls_wish_policy_revisions(center_id,id)
);
CREATE TRIGGER pinoria_pls_wish_policy_initial BEFORE INSERT ON pinoria_pls_wish_active_policy
 WHEN NEW.version<>1 OR NEW.active<>1 OR NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_policy_revisions r WHERE r.center_id=NEW.center_id AND r.id=NEW.revision_id
 AND r.sequence=(SELECT max(sequence) FROM pinoria_pls_wish_policy_revisions WHERE center_id=NEW.center_id))
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_STALE'); END;
CREATE TRIGGER pinoria_pls_wish_policy_cas BEFORE UPDATE ON pinoria_pls_wish_active_policy
 WHEN NEW.center_id<>OLD.center_id OR NEW.version<>OLD.version+1 OR NOT (
 (OLD.active=1 AND NEW.active=0 AND NEW.revision_id=OLD.revision_id)
 OR (NEW.active=1 AND NEW.revision_id<>OLD.revision_id AND EXISTS(SELECT 1 FROM pinoria_pls_wish_policy_revisions r WHERE r.center_id=NEW.center_id AND r.id=NEW.revision_id
 AND r.sequence=(SELECT max(sequence) FROM pinoria_pls_wish_policy_revisions WHERE center_id=NEW.center_id))
 AND EXISTS(SELECT 1 FROM pinoria_pls_wish_policy_revisions n JOIN pinoria_pls_wish_policy_revisions o ON o.id=OLD.revision_id
 WHERE n.id=NEW.revision_id AND n.sequence>o.sequence)))
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_STALE'); END;
CREATE TRIGGER pinoria_pls_wish_policy_pointer_no_delete BEFORE DELETE ON pinoria_pls_wish_active_policy
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_policy_no_update BEFORE UPDATE ON pinoria_pls_wish_policy_revisions
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_policy_no_delete BEFORE DELETE ON pinoria_pls_wish_policy_revisions
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_IMMUTABLE'); END;

CREATE TABLE pinoria_pls_wish_banner_revisions (
 id TEXT PRIMARY KEY NOT NULL,
 banner_id TEXT NOT NULL CHECK(length(trim(banner_id))>0),
 center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
 family_id TEXT NOT NULL CHECK(length(trim(family_id))>0),
 sequence INTEGER NOT NULL CHECK(typeof(sequence)='integer' AND sequence>0),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 starts_at TEXT NOT NULL,
 ends_at TEXT NOT NULL CHECK(ends_at>starts_at),
 pool_json TEXT NOT NULL CHECK(json_valid(pool_json) AND json_type(pool_json)='array' AND json_array_length(pool_json)>0),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 UNIQUE(banner_id,sequence), UNIQUE(banner_id,id)
);
CREATE TABLE pinoria_pls_wish_active_banner (
 banner_id TEXT PRIMARY KEY NOT NULL,
 revision_id TEXT NOT NULL REFERENCES pinoria_pls_wish_banner_revisions(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 FOREIGN KEY(banner_id,revision_id) REFERENCES pinoria_pls_wish_banner_revisions(banner_id,id)
);
CREATE TRIGGER pinoria_pls_wish_banner_initial BEFORE INSERT ON pinoria_pls_wish_active_banner
 WHEN NEW.version<>1 OR NEW.active<>1 OR NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_banner_revisions r WHERE r.banner_id=NEW.banner_id AND r.id=NEW.revision_id
 AND r.sequence=(SELECT max(sequence) FROM pinoria_pls_wish_banner_revisions WHERE banner_id=NEW.banner_id)
 AND NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_banner_revisions f WHERE f.banner_id=r.banner_id AND f.family_id<>r.family_id))
 BEGIN SELECT RAISE(ABORT,'WISH_BANNER_STALE'); END;
CREATE TRIGGER pinoria_pls_wish_banner_cas BEFORE UPDATE ON pinoria_pls_wish_active_banner
 WHEN NEW.banner_id<>OLD.banner_id OR NEW.version<>OLD.version+1 OR NOT (
 (OLD.active=1 AND NEW.active=0 AND NEW.revision_id=OLD.revision_id)
 OR (NEW.active=1 AND NEW.revision_id<>OLD.revision_id AND EXISTS(SELECT 1 FROM pinoria_pls_wish_banner_revisions r WHERE r.banner_id=NEW.banner_id AND r.id=NEW.revision_id
 AND r.sequence=(SELECT max(sequence) FROM pinoria_pls_wish_banner_revisions WHERE banner_id=NEW.banner_id)
 AND NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_banner_revisions f WHERE f.banner_id=r.banner_id AND f.family_id<>r.family_id))
 AND EXISTS(SELECT 1 FROM pinoria_pls_wish_banner_revisions n JOIN pinoria_pls_wish_banner_revisions o ON o.id=OLD.revision_id
 WHERE n.id=NEW.revision_id AND n.sequence>o.sequence)))
 BEGIN SELECT RAISE(ABORT,'WISH_BANNER_STALE'); END;
CREATE TRIGGER pinoria_pls_wish_banner_pointer_no_delete BEFORE DELETE ON pinoria_pls_wish_active_banner
 BEGIN SELECT RAISE(ABORT,'WISH_BANNER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_banner_no_update BEFORE UPDATE ON pinoria_pls_wish_banner_revisions
 BEGIN SELECT RAISE(ABORT,'WISH_BANNER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_banner_no_delete BEFORE DELETE ON pinoria_pls_wish_banner_revisions
 BEGIN SELECT RAISE(ABORT,'WISH_BANNER_IMMUTABLE'); END;

-- Monotonic transitions, not a mutable pity reset. Current head is the last revision.
CREATE TABLE pinoria_pls_wish_pity_transitions (
 student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 family_id TEXT NOT NULL CHECK(length(trim(family_id))>0),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>0),
 debit_id TEXT NOT NULL REFERENCES pinoria_wish_pls_debits(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('DRAW','REVERSE')),
 before4 INTEGER NOT NULL CHECK(typeof(before4)='integer' AND before4>=0),
 before5 INTEGER NOT NULL CHECK(typeof(before5)='integer' AND before5>=before4),
 before_featured INTEGER NOT NULL CHECK(before_featured IN (0,1)),
 after4 INTEGER NOT NULL CHECK(typeof(after4)='integer' AND after4>=0),
 after5 INTEGER NOT NULL CHECK(typeof(after5)='integer' AND after5>=after4),
 after_featured INTEGER NOT NULL CHECK(after_featured IN (0,1)),
 PRIMARY KEY(student_profile_id,center_id,family_id,revision),
 UNIQUE(debit_id,action)
);
CREATE TRIGGER pinoria_pls_wish_pity_cas BEFORE INSERT ON pinoria_pls_wish_pity_transitions BEGIN
 SELECT RAISE(ABORT,'WISH_PITY_DEBIT_SCOPE') WHERE NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_debits d
 WHERE d.id=NEW.debit_id AND d.student_profile_id=NEW.student_profile_id);
 SELECT RAISE(ABORT,'WISH_PITY_STALE') WHERE NEW.revision<>COALESCE((
 SELECT max(p.revision) FROM pinoria_pls_wish_pity_transitions p
 WHERE p.student_profile_id=NEW.student_profile_id AND p.center_id=NEW.center_id AND p.family_id=NEW.family_id),0)+1;
 SELECT RAISE(ABORT,'WISH_PITY_STALE') WHERE NEW.revision=1 AND
 (NEW.before4<>0 OR NEW.before5<>0 OR NEW.before_featured<>0 OR NEW.action<>'DRAW');
 SELECT RAISE(ABORT,'WISH_PITY_STALE') WHERE NEW.revision>1 AND NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_pity_transitions p WHERE p.student_profile_id=NEW.student_profile_id
 AND p.center_id=NEW.center_id AND p.family_id=NEW.family_id AND p.revision=NEW.revision-1
 AND p.after4=NEW.before4 AND p.after5=NEW.before5 AND p.after_featured=NEW.before_featured);
 SELECT RAISE(ABORT,'WISH_PITY_REFUNDED') WHERE NEW.action='DRAW' AND EXISTS(
 SELECT 1 FROM pinoria_wish_pls_refunds r WHERE r.debit_id=NEW.debit_id);
 SELECT RAISE(ABORT,'WISH_PITY_REVERSAL_DEPENDENCY') WHERE NEW.action='REVERSE' AND NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_pity_transitions p JOIN pinoria_wish_pls_refunds r ON r.debit_id=p.debit_id
 WHERE p.student_profile_id=NEW.student_profile_id AND p.center_id=NEW.center_id AND p.family_id=NEW.family_id
 AND p.revision=NEW.revision-1 AND p.debit_id=NEW.debit_id AND p.action='DRAW'
 AND p.before4=NEW.after4 AND p.before5=NEW.after5 AND p.before_featured=NEW.after_featured);
END;
CREATE TRIGGER pinoria_pls_wish_pity_no_update BEFORE UPDATE ON pinoria_pls_wish_pity_transitions
 BEGIN SELECT RAISE(ABORT,'WISH_PITY_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_pity_no_delete BEFORE DELETE ON pinoria_pls_wish_pity_transitions
 BEGIN SELECT RAISE(ABORT,'WISH_PITY_IMMUTABLE'); END;

-- PAP-2029 / PNR-WISH. Draft ledger candidate; depends on version/pity schema.
-- Drafts do not participate in the live economy. Version 0 means no previous draft/published pointer.
CREATE TABLE pinoria_pls_wish_policy_drafts (
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 base_pointer_version INTEGER NOT NULL CHECK(typeof(base_pointer_version)='integer' AND base_pointer_version>=0),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 unit_cost INTEGER NOT NULL CHECK(typeof(unit_cost)='integer' AND unit_cost BETWEEN 1 AND 1000000),
 definition_json TEXT NOT NULL CHECK(json_valid(definition_json) AND json_type(definition_json)='object'),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 PRIMARY KEY(center_id,version)
);
CREATE TRIGGER pinoria_pls_wish_policy_draft_cas BEFORE INSERT ON pinoria_pls_wish_policy_drafts BEGIN
 SELECT RAISE(ABORT,'WISH_POLICY_DRAFT_STALE') WHERE NEW.version<>1+COALESCE(
 (SELECT max(version) FROM pinoria_pls_wish_policy_drafts WHERE center_id=NEW.center_id),0);
 SELECT RAISE(ABORT,'WISH_POLICY_DRAFT_BASE_STALE') WHERE NEW.base_pointer_version<>COALESCE(
 (SELECT version FROM pinoria_pls_wish_active_policy WHERE center_id=NEW.center_id),0);
 SELECT RAISE(ABORT,'WISH_POLICY_CENTER_INACTIVE') WHERE NOT EXISTS(
 SELECT 1 FROM centers WHERE id=NEW.center_id AND status='active');
END;
CREATE TRIGGER pinoria_pls_wish_policy_draft_no_update BEFORE UPDATE ON pinoria_pls_wish_policy_drafts
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_DRAFT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_policy_draft_no_delete BEFORE DELETE ON pinoria_pls_wish_policy_drafts
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_DRAFT_IMMUTABLE'); END;

CREATE TABLE pinoria_pls_wish_policy_publications (
 center_id TEXT NOT NULL,
 draft_version INTEGER NOT NULL,
 revision_id TEXT NOT NULL UNIQUE REFERENCES pinoria_pls_wish_policy_revisions(id) ON DELETE RESTRICT,
 expected_pointer_version INTEGER NOT NULL CHECK(expected_pointer_version>=0),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 PRIMARY KEY(center_id,draft_version),
 FOREIGN KEY(center_id,draft_version) REFERENCES pinoria_pls_wish_policy_drafts(center_id,version)
);
CREATE TRIGGER pinoria_pls_wish_policy_publication_assert BEFORE INSERT ON pinoria_pls_wish_policy_publications BEGIN
 SELECT RAISE(ABORT,'WISH_POLICY_PUBLICATION_INCOMPLETE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_policy_drafts d JOIN pinoria_pls_wish_policy_revisions r ON r.center_id=d.center_id
 JOIN pinoria_pls_wish_active_policy p ON p.center_id=d.center_id AND p.revision_id=r.id
 JOIN centers c ON c.id=d.center_id AND c.status='active'
 WHERE d.center_id=NEW.center_id AND d.version=NEW.draft_version
 AND d.version=(SELECT max(version) FROM pinoria_pls_wish_policy_drafts WHERE center_id=d.center_id)
 AND d.base_pointer_version=NEW.expected_pointer_version AND p.version=NEW.expected_pointer_version+1 AND p.active=1
 AND r.id=NEW.revision_id AND r.name=d.name AND r.unit_cost=d.unit_cost AND r.definition_json=d.definition_json
 AND r.actor_user_id=NEW.actor_user_id AND r.created_at=NEW.created_at);
END;
CREATE TRIGGER pinoria_pls_wish_policy_publication_no_update BEFORE UPDATE ON pinoria_pls_wish_policy_publications
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_PUBLICATION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_policy_publication_no_delete BEFORE DELETE ON pinoria_pls_wish_policy_publications
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_PUBLICATION_IMMUTABLE'); END;


CREATE TABLE pinoria_pls_wish_policy_retirements (
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 pointer_version INTEGER NOT NULL CHECK(pointer_version>1),
 revision_id TEXT NOT NULL REFERENCES pinoria_pls_wish_policy_revisions(id) ON DELETE RESTRICT,
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
 created_at TEXT NOT NULL,
 PRIMARY KEY(center_id,pointer_version)
);
CREATE TRIGGER pinoria_pls_wish_policy_retirement_assert BEFORE INSERT ON pinoria_pls_wish_policy_retirements BEGIN
 SELECT RAISE(ABORT,'WISH_POLICY_RETIREMENT_INCOMPLETE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_active_policy p WHERE p.center_id=NEW.center_id
 AND p.revision_id=NEW.revision_id AND p.version=NEW.pointer_version AND p.active=0);
END;
CREATE TRIGGER pinoria_pls_wish_policy_retirement_no_update BEFORE UPDATE ON pinoria_pls_wish_policy_retirements
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_RETIREMENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_policy_retirement_no_delete BEFORE DELETE ON pinoria_pls_wish_policy_retirements
 BEGIN SELECT RAISE(ABORT,'WISH_POLICY_RETIREMENT_IMMUTABLE'); END;

CREATE TABLE pinoria_pls_wish_banner_drafts (
 banner_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 base_pointer_version INTEGER NOT NULL CHECK(typeof(base_pointer_version)='integer' AND base_pointer_version>=0),
 center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
 family_id TEXT NOT NULL CHECK(length(trim(family_id))>0),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 starts_at TEXT NOT NULL,
 ends_at TEXT NOT NULL CHECK(ends_at>starts_at),
 pool_json TEXT NOT NULL CHECK(json_valid(pool_json) AND json_type(pool_json)='array' AND json_array_length(pool_json)>0),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 PRIMARY KEY(banner_id,version)
);
CREATE TRIGGER pinoria_pls_wish_banner_draft_cas BEFORE INSERT ON pinoria_pls_wish_banner_drafts BEGIN
 SELECT RAISE(ABORT,'WISH_BANNER_DRAFT_STALE') WHERE NEW.version<>1+COALESCE(
 (SELECT max(version) FROM pinoria_pls_wish_banner_drafts WHERE banner_id=NEW.banner_id),0);
 SELECT RAISE(ABORT,'WISH_BANNER_DRAFT_BASE_STALE') WHERE NEW.base_pointer_version<>COALESCE(
 (SELECT version FROM pinoria_pls_wish_active_banner WHERE banner_id=NEW.banner_id),0);
 SELECT RAISE(ABORT,'WISH_BANNER_FAMILY_IMMUTABLE') WHERE EXISTS(
 SELECT 1 FROM pinoria_pls_wish_banner_revisions WHERE banner_id=NEW.banner_id AND family_id<>NEW.family_id)
 OR EXISTS(SELECT 1 FROM pinoria_pls_wish_banner_drafts WHERE banner_id=NEW.banner_id AND family_id<>NEW.family_id);
 SELECT RAISE(ABORT,'WISH_BANNER_CENTER_INACTIVE') WHERE NEW.center_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM centers WHERE id=NEW.center_id AND status='active');
END;
CREATE TRIGGER pinoria_pls_wish_banner_draft_no_update BEFORE UPDATE ON pinoria_pls_wish_banner_drafts BEGIN SELECT RAISE(ABORT,'WISH_BANNER_DRAFT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_banner_draft_no_delete BEFORE DELETE ON pinoria_pls_wish_banner_drafts BEGIN SELECT RAISE(ABORT,'WISH_BANNER_DRAFT_IMMUTABLE'); END;
CREATE TABLE pinoria_pls_wish_banner_publications (
 banner_id TEXT NOT NULL, draft_version INTEGER NOT NULL,
 revision_id TEXT NOT NULL UNIQUE REFERENCES pinoria_pls_wish_banner_revisions(id) ON DELETE RESTRICT,
 expected_pointer_version INTEGER NOT NULL CHECK(expected_pointer_version>=0),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 PRIMARY KEY(banner_id,draft_version),
 FOREIGN KEY(banner_id,draft_version) REFERENCES pinoria_pls_wish_banner_drafts(banner_id,version)
);
CREATE TRIGGER pinoria_pls_wish_banner_publication_assert BEFORE INSERT ON pinoria_pls_wish_banner_publications BEGIN
 SELECT RAISE(ABORT,'WISH_BANNER_PUBLICATION_INCOMPLETE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_banner_drafts d JOIN pinoria_pls_wish_banner_revisions r ON r.banner_id=d.banner_id
 JOIN pinoria_pls_wish_active_banner p ON p.banner_id=d.banner_id AND p.revision_id=r.id
 WHERE d.banner_id=NEW.banner_id AND d.version=NEW.draft_version
 AND d.version=(SELECT max(version) FROM pinoria_pls_wish_banner_drafts WHERE banner_id=d.banner_id)
 AND d.base_pointer_version=NEW.expected_pointer_version AND p.version=NEW.expected_pointer_version+1 AND p.active=1
 AND r.id=NEW.revision_id AND r.name=d.name AND r.family_id=d.family_id AND r.center_id IS d.center_id
 AND r.starts_at=d.starts_at AND r.ends_at=d.ends_at AND r.actor_user_id=NEW.actor_user_id AND r.created_at=NEW.created_at
 AND (r.center_id IS NULL OR EXISTS(SELECT 1 FROM centers c WHERE c.id=r.center_id AND c.status='active'))
 AND json_array_length(d.pool_json)=json_array_length(r.pool_json)
 AND NOT EXISTS(SELECT 1 FROM json_each(d.pool_json) x JOIN json_each(r.pool_json) y ON x.key=y.key
 WHERE json_extract(x.value,'$.itemId') IS NOT json_extract(y.value,'$.itemId')
 OR json_extract(x.value,'$.revision') IS NOT json_extract(y.value,'$.revision')
 OR json_extract(x.value,'$.weight') IS NOT json_extract(y.value,'$.weight')
 OR json_extract(x.value,'$.featured') IS NOT json_extract(y.value,'$.featured'))
 AND NOT EXISTS(SELECT 1 FROM json_each(r.pool_json) y WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_items i JOIN pinoria_item_revisions v ON v.item_id=i.id AND v.revision=i.revision
 WHERE i.id=json_extract(y.value,'$.itemId') AND i.revision=json_extract(y.value,'$.revision')
 AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY'))));
END;
CREATE TRIGGER pinoria_pls_wish_banner_publication_no_update BEFORE UPDATE ON pinoria_pls_wish_banner_publications BEGIN SELECT RAISE(ABORT,'WISH_BANNER_PUBLICATION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_banner_publication_no_delete BEFORE DELETE ON pinoria_pls_wish_banner_publications BEGIN SELECT RAISE(ABORT,'WISH_BANNER_PUBLICATION_IMMUTABLE'); END;
CREATE TABLE pinoria_pls_wish_banner_retirements (
 banner_id TEXT NOT NULL, pointer_version INTEGER NOT NULL CHECK(pointer_version>1),
 revision_id TEXT NOT NULL REFERENCES pinoria_pls_wish_banner_revisions(id) ON DELETE RESTRICT,
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000), created_at TEXT NOT NULL,
 PRIMARY KEY(banner_id,pointer_version)
);
CREATE TRIGGER pinoria_pls_wish_banner_retirement_assert BEFORE INSERT ON pinoria_pls_wish_banner_retirements BEGIN
 SELECT RAISE(ABORT,'WISH_BANNER_RETIREMENT_INCOMPLETE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_active_banner WHERE banner_id=NEW.banner_id
 AND revision_id=NEW.revision_id AND version=NEW.pointer_version AND active=0);
END;
CREATE TRIGGER pinoria_pls_wish_banner_retirement_no_update BEFORE UPDATE ON pinoria_pls_wish_banner_retirements BEGIN SELECT RAISE(ABORT,'WISH_BANNER_RETIREMENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_banner_retirement_no_delete BEFORE DELETE ON pinoria_pls_wish_banner_retirements BEGIN SELECT RAISE(ABORT,'WISH_BANNER_RETIREMENT_IMMUTABLE'); END;

-- PAP-2029 / PNR-WISH. Candidate final receipt guard, synthetic test only.
-- Canonical Item rarity and authenticated service still pending. Never deploy separately.
CREATE TABLE pinoria_pls_wish_settlements (
 debit_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_wish_pls_debits(id) ON DELETE RESTRICT,
 student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 family_id TEXT NOT NULL,
 policy_revision_id TEXT NOT NULL REFERENCES pinoria_pls_wish_policy_revisions(id) ON DELETE RESTRICT,
 banner_revision_id TEXT NOT NULL REFERENCES pinoria_pls_wish_banner_revisions(id) ON DELETE RESTRICT,
 expected_self_version INTEGER NOT NULL CHECK(expected_self_version>0),
 expected_pity_revision INTEGER NOT NULL CHECK(expected_pity_revision>=0),
 balance_before INTEGER NOT NULL CHECK(balance_before>=0),
 balance_after INTEGER NOT NULL CHECK(balance_after>=0 AND balance_after<=balance_before),
 created_at TEXT NOT NULL,
 visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
 FOREIGN KEY(center_id,policy_revision_id) REFERENCES pinoria_pls_wish_policy_revisions(center_id,id)
);
CREATE TRIGGER pinoria_pls_wish_settlement_admit BEFORE INSERT ON pinoria_pls_wish_settlements BEGIN
 SELECT RAISE(ABORT,'WISH_SETTLEMENT_SCOPE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_wish_pls_debits d JOIN student_profiles s ON s.id=d.student_profile_id AND s.status='ACTIVE'
 JOIN person_student_profile_links l ON l.student_profile_id=s.id JOIN pinoria_selfs a ON a.person_id=l.person_id
 JOIN student_center_affiliations c ON c.student_profile_id=s.id
 JOIN centers ce ON ce.id=c.center_id AND ce.status='active'
 WHERE d.id=NEW.debit_id AND s.id=NEW.student_profile_id AND a.id=NEW.self_id AND a.status='ACTIVE'
 AND a.version=NEW.expected_self_version AND c.center_id=NEW.center_id AND d.created_at=NEW.created_at);
 SELECT RAISE(ABORT,'WISH_SETTLEMENT_VISIT_STALE') WHERE NOT EXISTS(
 SELECT 1 FROM student_visits v WHERE v.id=NEW.visit_id AND v.student_profile_id=NEW.student_profile_id
 AND v.center_id=NEW.center_id AND v.checked_out_at IS NULL);
 SELECT RAISE(ABORT,'WISH_SETTLEMENT_CONFIG') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_active_policy p JOIN pinoria_pls_wish_policy_revisions pr ON pr.id=p.revision_id
 JOIN pinoria_pls_wish_active_banner b ON b.active=1 JOIN pinoria_pls_wish_banner_revisions br ON br.id=b.revision_id
 JOIN pinoria_wish_pls_debits d ON d.id=NEW.debit_id
 WHERE p.center_id=NEW.center_id AND p.active=1 AND p.revision_id=NEW.policy_revision_id
 AND d.unit_cost=pr.unit_cost AND br.id=NEW.banner_revision_id AND br.family_id=NEW.family_id
 AND (br.center_id IS NULL OR br.center_id=NEW.center_id)
 AND br.starts_at<=NEW.created_at AND br.ends_at>NEW.created_at);
 SELECT RAISE(ABORT,'WISH_SETTLEMENT_POOL_STALE') WHERE EXISTS(
 SELECT 1 FROM pinoria_pls_wish_banner_revisions b JOIN json_each(b.pool_json) p
 WHERE b.id=NEW.banner_revision_id AND NOT EXISTS(
 SELECT 1 FROM pinoria_items i JOIN pinoria_item_revisions r ON r.item_id=i.id AND r.revision=i.revision
 WHERE i.id=json_extract(p.value,'$.itemId') AND i.revision=json_extract(p.value,'$.revision')
 AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')));
 SELECT RAISE(ABORT,'WISH_SETTLEMENT_BALANCE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_wish_pls_debits d JOIN pinoria_pls_balances b ON b.student_profile_id=d.student_profile_id
 WHERE d.id=NEW.debit_id AND b.balance=NEW.balance_after AND NEW.balance_before=NEW.balance_after+d.unit_cost*d.draw_count);
 SELECT RAISE(ABORT,'WISH_SETTLEMENT_PITY_STALE') WHERE NEW.expected_pity_revision<>COALESCE((
 SELECT max(revision) FROM pinoria_pls_wish_pity_transitions WHERE student_profile_id=NEW.student_profile_id
 AND center_id=NEW.center_id AND family_id=NEW.family_id),0);
END;
CREATE TABLE pinoria_pls_wish_outcomes (
 debit_id TEXT NOT NULL REFERENCES pinoria_pls_wish_settlements(debit_id) ON DELETE RESTRICT,
 ordinal INTEGER NOT NULL CHECK(typeof(ordinal)='integer' AND ordinal BETWEEN 1 AND 10),
 item_id TEXT NOT NULL REFERENCES pinoria_items(id) ON DELETE RESTRICT,
 item_revision INTEGER NOT NULL CHECK(item_revision>0),
 rarity INTEGER NOT NULL CHECK(rarity IN (3,4,5)),
 duplicate INTEGER NOT NULL CHECK(duplicate IN (0,1)),
 grant_event_id TEXT UNIQUE REFERENCES pinoria_self_item_ownership_events(id) ON DELETE RESTRICT,
 before4 INTEGER NOT NULL CHECK(typeof(before4)='integer' AND before4>=0),
 before5 INTEGER NOT NULL CHECK(typeof(before5)='integer' AND before5>=before4),
 before_featured INTEGER NOT NULL CHECK(before_featured IN (0,1)),
 after4 INTEGER NOT NULL CHECK(typeof(after4)='integer' AND after4>=0),
 after5 INTEGER NOT NULL CHECK(typeof(after5)='integer' AND after5>=after4),
 after_featured INTEGER NOT NULL CHECK(after_featured IN (0,1)),
 PRIMARY KEY(debit_id,ordinal),
 FOREIGN KEY(item_id,item_revision) REFERENCES pinoria_item_revisions(item_id,revision),
 CHECK((duplicate=1 AND grant_event_id IS NULL) OR (duplicate=0 AND grant_event_id IS NOT NULL))
);
CREATE TABLE pinoria_pls_wish_settlement_commits (
 debit_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_pls_wish_settlements(debit_id) ON DELETE RESTRICT
);
CREATE TRIGGER pinoria_pls_wish_outcome_admit BEFORE INSERT ON pinoria_pls_wish_outcomes BEGIN
 SELECT RAISE(ABORT,'WISH_OUTCOME_CLOSED') WHERE EXISTS(SELECT 1 FROM pinoria_pls_wish_settlement_commits WHERE debit_id=NEW.debit_id);
 SELECT RAISE(ABORT,'WISH_OUTCOME_ORDER') WHERE NEW.ordinal<>1+COALESCE((
 SELECT max(ordinal) FROM pinoria_pls_wish_outcomes WHERE debit_id=NEW.debit_id),0)
 OR NEW.ordinal>(SELECT draw_count FROM pinoria_wish_pls_debits WHERE id=NEW.debit_id);
 SELECT RAISE(ABORT,'WISH_OUTCOME_PITY_CHAIN') WHERE NEW.ordinal>1 AND NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_outcomes p WHERE p.debit_id=NEW.debit_id AND p.ordinal=NEW.ordinal-1
 AND p.after4=NEW.before4 AND p.after5=NEW.before5 AND p.after_featured=NEW.before_featured);
 SELECT RAISE(ABORT,'WISH_OUTCOME_ITEM_STALE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_banner_revisions b ON b.id=s.banner_revision_id
 JOIN pinoria_items i ON i.id=NEW.item_id AND i.revision=NEW.item_revision
 JOIN json_each(b.pool_json) pool WHERE s.debit_id=NEW.debit_id
 AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')
 AND json_extract(pool.value,'$.itemId')=i.id AND json_extract(pool.value,'$.revision')=i.revision
 AND json_extract(pool.value,'$.rarity')=NEW.rarity);
 SELECT RAISE(ABORT,'WISH_OUTCOME_OWNER') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_self_item_ownership o ON o.self_id=s.self_id
 WHERE s.debit_id=NEW.debit_id AND o.item_id=NEW.item_id AND o.status='ACTIVE');
 SELECT RAISE(ABORT,'WISH_OUTCOME_DUPLICATE_MISMATCH') WHERE NEW.duplicate=1 AND EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_self_item_ownership_events e ON e.self_id=s.self_id
 WHERE s.debit_id=NEW.debit_id AND e.item_id=NEW.item_id AND e.provenance='WISH_DRAW'
 AND e.action='GRANT' AND e.request_id=s.debit_id
 AND NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_outcomes o WHERE o.debit_id=s.debit_id AND o.grant_event_id=e.id));
 SELECT RAISE(ABORT,'WISH_OUTCOME_GRANT') WHERE NEW.duplicate=0 AND NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_wish_pls_debits d ON d.id=s.debit_id
 JOIN pinoria_self_item_ownership o ON o.self_id=s.self_id AND o.item_id=NEW.item_id
 JOIN pinoria_self_item_ownership_events e ON e.id=NEW.grant_event_id
 WHERE s.debit_id=NEW.debit_id AND e.self_id=o.self_id AND e.item_id=o.item_id AND e.revision=o.revision
 AND e.action='GRANT' AND e.provenance='WISH_DRAW' AND o.provenance='WISH_DRAW'
 AND e.actor_user_id=d.actor_user_id AND e.created_at=s.created_at AND e.request_id=s.debit_id);
END;
CREATE TRIGGER pinoria_pls_wish_commit_admit BEFORE INSERT ON pinoria_pls_wish_settlement_commits BEGIN
 SELECT RAISE(ABORT,'WISH_COMMIT_INCOMPLETE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_wish_pls_debits d ON d.id=s.debit_id
 JOIN pinoria_selfs a ON a.id=s.self_id JOIN pinoria_pls_wish_pity_transitions p ON p.debit_id=s.debit_id AND p.action='DRAW'
 WHERE s.debit_id=NEW.debit_id AND a.version=s.expected_self_version+1
 AND p.student_profile_id=s.student_profile_id AND p.center_id=s.center_id AND p.family_id=s.family_id
 AND p.revision=s.expected_pity_revision+1
 AND d.draw_count=(SELECT count(*) FROM pinoria_pls_wish_outcomes WHERE debit_id=s.debit_id)
 AND EXISTS(SELECT 1 FROM pinoria_pls_wish_outcomes first WHERE first.debit_id=s.debit_id AND first.ordinal=1
 AND first.before4=p.before4 AND first.before5=p.before5 AND first.before_featured=p.before_featured)
 AND EXISTS(SELECT 1 FROM pinoria_pls_wish_outcomes last WHERE last.debit_id=s.debit_id AND last.ordinal=d.draw_count
 AND last.after4=p.after4 AND last.after5=p.after5 AND last.after_featured=p.after_featured));
 SELECT RAISE(ABORT,'WISH_COMMIT_ORPHAN_GRANT') WHERE EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_self_item_ownership_events e ON e.self_id=s.self_id
 WHERE s.debit_id=NEW.debit_id AND e.provenance='WISH_DRAW' AND e.action='GRANT' AND e.request_id=s.debit_id
 AND NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_outcomes o WHERE o.debit_id=s.debit_id AND o.grant_event_id=e.id));
END;
CREATE TRIGGER pinoria_pls_wish_settlements_no_update BEFORE UPDATE ON pinoria_pls_wish_settlements BEGIN SELECT RAISE(ABORT,'WISH_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_settlements_no_delete BEFORE DELETE ON pinoria_pls_wish_settlements BEGIN SELECT RAISE(ABORT,'WISH_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_outcomes_no_update BEFORE UPDATE ON pinoria_pls_wish_outcomes BEGIN SELECT RAISE(ABORT,'WISH_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_outcomes_no_delete BEFORE DELETE ON pinoria_pls_wish_outcomes BEGIN SELECT RAISE(ABORT,'WISH_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_settlement_commits_no_update BEFORE UPDATE ON pinoria_pls_wish_settlement_commits BEGIN SELECT RAISE(ABORT,'WISH_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_settlement_commits_no_delete BEFORE DELETE ON pinoria_pls_wish_settlement_commits BEGIN SELECT RAISE(ABORT,'WISH_RECEIPT_IMMUTABLE'); END;

-- PAP-2029 / PNR-WISH. Candidate strict reversal storage, not deployable alone.
-- Must be composed with real canonical Item/Self/active-set/loadout migrations.
CREATE TABLE pinoria_pls_wish_reversals (
 debit_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_pls_wish_settlement_commits(debit_id) ON DELETE RESTRICT,
 expected_self_version INTEGER NOT NULL CHECK(expected_self_version>0),
 expected_pity_revision INTEGER NOT NULL CHECK(expected_pity_revision>0),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
 request_key_hash TEXT NOT NULL UNIQUE CHECK(length(request_key_hash)=64),
 request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
 created_at TEXT NOT NULL
);
CREATE TRIGGER pinoria_pls_wish_reversal_admit BEFORE INSERT ON pinoria_pls_wish_reversals BEGIN
 SELECT RAISE(ABORT,'WISH_REVERSE_SCOPE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s
 JOIN pinoria_selfs a ON a.id=s.self_id
 JOIN student_center_affiliations c ON c.student_profile_id=s.student_profile_id
 JOIN person_student_profile_links l ON l.student_profile_id=s.student_profile_id AND l.person_id=a.person_id
 JOIN student_profiles st ON st.id=s.student_profile_id AND st.status='ACTIVE'
 JOIN centers ce ON ce.id=c.center_id AND ce.status='active'
 WHERE s.debit_id=NEW.debit_id AND a.version=NEW.expected_self_version AND a.status='ACTIVE' AND c.center_id=s.center_id);
 SELECT RAISE(ABORT,'WISH_REVERSE_PITY_DEPENDENCY') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_pity_transitions p
 ON p.debit_id=s.debit_id AND p.action='DRAW'
 WHERE s.debit_id=NEW.debit_id AND p.revision=NEW.expected_pity_revision
 AND p.revision=(SELECT max(h.revision) FROM pinoria_pls_wish_pity_transitions h
 WHERE h.student_profile_id=s.student_profile_id AND h.center_id=s.center_id AND h.family_id=s.family_id));
 SELECT RAISE(ABORT,'WISH_REVERSE_OWNERSHIP_DEPENDENCY') WHERE EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_outcomes o ON o.debit_id=s.debit_id
 JOIN pinoria_self_item_ownership_events e ON e.id=o.grant_event_id
 WHERE s.debit_id=NEW.debit_id AND NOT EXISTS(
 SELECT 1 FROM pinoria_self_item_ownership a WHERE a.self_id=s.self_id AND a.item_id=o.item_id
 AND a.status='ACTIVE' AND a.revision=e.revision AND a.provenance='WISH_DRAW'));
 SELECT RAISE(ABORT,'WISH_REVERSE_LOADOUT_DEPENDENCY') WHERE EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_outcomes o ON o.debit_id=s.debit_id
 WHERE s.debit_id=NEW.debit_id AND o.duplicate=0 AND (
 EXISTS(SELECT 1 FROM pinoria_self_loadout_slots l WHERE l.self_id=s.self_id AND l.item_id=o.item_id)
 OR EXISTS(SELECT 1 FROM pinoria_self_active_sets a JOIN json_each(a.members_json) m
 WHERE a.self_id=s.self_id AND json_extract(m.value,'$.itemId')=o.item_id)));
 SELECT RAISE(ABORT,'WISH_REVERSE_LATER_OUTCOME') WHERE EXISTS(
 SELECT 1 FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_outcomes o ON o.debit_id=s.debit_id
 JOIN pinoria_pls_wish_settlements later ON later.self_id=s.self_id AND later.expected_self_version>s.expected_self_version
 JOIN pinoria_pls_wish_settlement_commits done ON done.debit_id=later.debit_id
 JOIN pinoria_pls_wish_outcomes x ON x.debit_id=later.debit_id AND x.item_id=o.item_id
 WHERE s.debit_id=NEW.debit_id AND o.duplicate=0
 AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_refunds r WHERE r.debit_id=later.debit_id));
END;
DROP TRIGGER pinoria_wish_pls_refund_guard;
CREATE TRIGGER pinoria_wish_pls_refund_guard BEFORE INSERT ON pinoria_wish_pls_refunds BEGIN
 SELECT RAISE(ABORT,'WISH_REFUND_REVERSAL_REQUIRED') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_reversals r WHERE r.debit_id=NEW.debit_id AND r.actor_user_id=NEW.actor_user_id
 AND r.reason=NEW.reason AND r.request_key_hash=NEW.request_key_hash
 AND r.request_fingerprint=NEW.request_fingerprint AND r.created_at=NEW.created_at);
END;
CREATE TABLE pinoria_pls_wish_reversal_commits (
 debit_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_pls_wish_reversals(debit_id) ON DELETE RESTRICT
);
CREATE TRIGGER pinoria_pls_wish_reversal_commit_admit BEFORE INSERT ON pinoria_pls_wish_reversal_commits BEGIN
 SELECT RAISE(ABORT,'WISH_REVERSE_INCOMPLETE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_reversals r JOIN pinoria_pls_wish_settlements s ON s.debit_id=r.debit_id
 JOIN pinoria_wish_pls_refunds f ON f.debit_id=r.debit_id
 JOIN pinoria_selfs a ON a.id=s.self_id
 JOIN pinoria_pls_wish_pity_transitions p ON p.debit_id=r.debit_id AND p.action='REVERSE'
 WHERE r.debit_id=NEW.debit_id AND a.version=r.expected_self_version+1 AND a.status='ACTIVE'
 AND p.revision=r.expected_pity_revision+1 AND p.student_profile_id=s.student_profile_id
 AND p.center_id=s.center_id AND p.family_id=s.family_id
 AND EXISTS(SELECT 1 FROM student_profiles st JOIN person_student_profile_links l ON l.student_profile_id=st.id
 JOIN student_center_affiliations c ON c.student_profile_id=st.id JOIN centers ce ON ce.id=c.center_id
 WHERE st.id=s.student_profile_id AND st.status='ACTIVE' AND l.person_id=a.person_id
 AND c.center_id=s.center_id AND ce.status='active'));
 SELECT RAISE(ABORT,'WISH_REVERSE_GRANT_INCOMPLETE') WHERE EXISTS(
 SELECT 1 FROM pinoria_pls_wish_reversals r JOIN pinoria_pls_wish_settlements s ON s.debit_id=r.debit_id
 JOIN pinoria_pls_wish_outcomes o ON o.debit_id=s.debit_id
 JOIN pinoria_self_item_ownership_events g ON g.id=o.grant_event_id
 WHERE r.debit_id=NEW.debit_id AND NOT EXISTS(
 SELECT 1 FROM pinoria_self_item_ownership a JOIN pinoria_self_item_ownership_events e
 ON e.self_id=a.self_id AND e.item_id=a.item_id AND e.revision=a.revision
 WHERE a.self_id=s.self_id AND a.item_id=o.item_id AND a.revision=g.revision+1 AND a.status='REVOKED'
 AND e.action='REVOKE' AND e.provenance='WISH_DRAW' AND e.actor_user_id=r.actor_user_id
 AND e.request_id='reverse:'||r.debit_id AND e.reason=r.reason AND e.created_at=r.created_at));
 SELECT RAISE(ABORT,'WISH_REVERSE_EXTRA_REVOKE') WHERE EXISTS(
 SELECT 1 FROM pinoria_self_item_ownership_events e
 JOIN pinoria_pls_wish_settlements s ON s.debit_id=NEW.debit_id
 WHERE e.request_id='reverse:'||NEW.debit_id AND NOT EXISTS(
 SELECT 1 FROM pinoria_pls_wish_outcomes o JOIN pinoria_self_item_ownership_events g ON g.id=o.grant_event_id
 WHERE o.debit_id=NEW.debit_id AND o.duplicate=0 AND e.self_id=s.self_id AND e.item_id=o.item_id
 AND e.action='REVOKE' AND e.provenance='WISH_DRAW' AND e.revision=g.revision+1));
END;
CREATE TRIGGER pinoria_pls_wish_reversals_no_update BEFORE UPDATE ON pinoria_pls_wish_reversals BEGIN SELECT RAISE(ABORT,'WISH_REVERSAL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_reversals_no_delete BEFORE DELETE ON pinoria_pls_wish_reversals BEGIN SELECT RAISE(ABORT,'WISH_REVERSAL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_reversal_commits_no_update BEFORE UPDATE ON pinoria_pls_wish_reversal_commits BEGIN SELECT RAISE(ABORT,'WISH_REVERSAL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_pls_wish_reversal_commits_no_delete BEFORE DELETE ON pinoria_pls_wish_reversal_commits BEGIN SELECT RAISE(ABORT,'WISH_REVERSAL_IMMUTABLE'); END;
