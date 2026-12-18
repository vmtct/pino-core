-- PAP-2029: native settlement header rehearsal only. No route, migration or completed draw.
-- Caller must atomically compose debit, presence, this header, outcomes, grants, pity,
-- audit and final commit. This header deliberately is not a completed settlement receipt.
CREATE TABLE candidate_person_wish_native_settlements (
 event_id TEXT PRIMARY KEY NOT NULL REFERENCES candidate_person_pls_events(id),
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id),
 expected_self_version INTEGER NOT NULL CHECK(typeof(expected_self_version)='integer' AND expected_self_version BETWEEN 1 AND 9007199254740990),
 policy_revision_id TEXT NOT NULL REFERENCES pinoria_pls_wish_policy_revisions(id),
 banner_revision_id TEXT NOT NULL REFERENCES pinoria_pls_wish_banner_revisions(id),
 family_id TEXT NOT NULL CHECK(length(trim(family_id))>0),
 unit_cost INTEGER NOT NULL CHECK(typeof(unit_cost)='integer' AND unit_cost BETWEEN 1 AND 1000000),
 draw_count INTEGER NOT NULL CHECK(typeof(draw_count)='integer' AND draw_count BETWEEN 1 AND 10),
 balance_before INTEGER NOT NULL CHECK(typeof(balance_before)='integer' AND balance_before BETWEEN 0 AND 9007199254740991),
 balance_after INTEGER NOT NULL CHECK(typeof(balance_after)='integer' AND balance_after BETWEEN 0 AND balance_before),
 created_at TEXT NOT NULL
);
CREATE TRIGGER candidate_person_wish_native_settlement_admit BEFORE INSERT ON candidate_person_wish_native_settlements BEGIN
 SELECT RAISE(ABORT,'WISH_NATIVE_HEADER_DUPLICATE') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements WHERE event_id=NEW.event_id);
 SELECT RAISE(ABORT,'WISH_NATIVE_HEADER_SCOPE') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_pls_events e
 JOIN candidate_person_wish_draw_presence p ON p.event_id=e.id
 JOIN pinoria_selfs s ON s.id=NEW.self_id AND s.person_id=e.person_id AND s.status='ACTIVE'
 JOIN centers c ON c.id=e.center_id AND c.status='active'
 JOIN access_users u ON u.id=e.actor_ref AND u.status='active'
 JOIN candidate_person_pls_balances b ON b.person_id=e.person_id
 WHERE e.id=NEW.event_id AND e.source_kind='WISH_DRAW' AND e.occurred_at=NEW.created_at
 AND s.version=NEW.expected_self_version AND p.expected_balance_before=NEW.balance_before
 AND e.delta=-NEW.unit_cost*NEW.draw_count AND b.balance=NEW.balance_after
 AND NEW.balance_before=NEW.balance_after-e.delta);
 SELECT RAISE(ABORT,'WISH_NATIVE_HEADER_CONFIG') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_pls_events e
 JOIN pinoria_pls_wish_active_policy p ON p.center_id=e.center_id AND p.active=1 AND p.revision_id=NEW.policy_revision_id
 JOIN pinoria_pls_wish_policy_revisions pr ON pr.id=p.revision_id AND pr.center_id=p.center_id
 JOIN pinoria_pls_wish_active_banner b ON b.active=1 AND b.revision_id=NEW.banner_revision_id
 JOIN pinoria_pls_wish_banner_revisions br ON br.id=b.revision_id AND br.banner_id=b.banner_id
 WHERE e.id=NEW.event_id AND pr.unit_cost=NEW.unit_cost AND br.family_id=NEW.family_id
 AND (br.center_id IS NULL OR br.center_id=e.center_id)
 AND br.starts_at<=NEW.created_at AND br.ends_at>NEW.created_at);
 SELECT RAISE(ABORT,'WISH_NATIVE_HEADER_POOL') WHERE EXISTS(
 SELECT 1 FROM pinoria_pls_wish_banner_revisions br JOIN json_each(br.pool_json) p
 WHERE br.id=NEW.banner_revision_id AND NOT EXISTS(
 SELECT 1 FROM pinoria_items i JOIN pinoria_item_revisions r ON r.item_id=i.id AND r.revision=i.revision
 WHERE i.id=json_extract(p.value,'$.itemId') AND i.revision=json_extract(p.value,'$.revision')
 AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY') AND r.action='PUBLISHED'
 AND json_extract(r.snapshot_json,'$.status')='PUBLISHED'
 AND json_extract(r.snapshot_json,'$.type')=i.item_type
 AND json_extract(r.snapshot_json,'$.rarity') IN (3,4,5)
 AND json_extract(r.snapshot_json,'$.rarity')=json_extract(p.value,'$.rarity')));
END;
CREATE TRIGGER candidate_person_wish_native_settlement_no_update BEFORE UPDATE ON candidate_person_wish_native_settlements
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_HEADER_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_native_settlement_no_delete BEFORE DELETE ON candidate_person_wish_native_settlements
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_HEADER_IMMUTABLE'); END;
