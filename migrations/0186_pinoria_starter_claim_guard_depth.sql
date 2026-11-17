-- PAP-2022 / PAP-2014 / PAP-1974: equivalent Starter claim guard within D1 expression depth limit.
-- Regroup AND predicates only; no rows, claims, ACL or other triggers are changed.
DROP TRIGGER pinoria_self_starter_claim_guard;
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
