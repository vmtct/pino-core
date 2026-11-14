-- PAP-1977 forward trigger replacement candidate: NOT a numbered/admitted migration.
-- Rehearsal only until ordinal and release admission. No historical data rewrite.
DROP TRIGGER pinoria_self_active_set_update_guard;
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
