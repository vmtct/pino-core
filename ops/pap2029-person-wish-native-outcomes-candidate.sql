-- PAP-2029 native Person outcomes, isolated candidate only; never mount without final commit.
CREATE TABLE candidate_person_wish_native_outcomes (
 event_id TEXT NOT NULL REFERENCES candidate_person_wish_native_settlements(event_id),
 ordinal INTEGER NOT NULL CHECK(typeof(ordinal)='integer' AND ordinal BETWEEN 1 AND 10),
 item_id TEXT NOT NULL REFERENCES pinoria_items(id),
 item_revision INTEGER NOT NULL CHECK(typeof(item_revision)='integer' AND item_revision>0),
 rarity INTEGER NOT NULL CHECK(rarity IN (3,4,5)),
 duplicate INTEGER NOT NULL CHECK(duplicate IN (0,1)),
 grant_event_id TEXT UNIQUE REFERENCES pinoria_self_item_ownership_events(id),
 before4 INTEGER NOT NULL CHECK(typeof(before4)='integer' AND before4 BETWEEN 0 AND 9007199254740991),
 before5 INTEGER NOT NULL CHECK(typeof(before5)='integer' AND before5 BETWEEN before4 AND 9007199254740991),
 before_featured INTEGER NOT NULL CHECK(before_featured IN (0,1)),
 after4 INTEGER NOT NULL CHECK(typeof(after4)='integer' AND after4 BETWEEN 0 AND 9007199254740991),
 after5 INTEGER NOT NULL CHECK(typeof(after5)='integer' AND after5 BETWEEN after4 AND 9007199254740991),
 after_featured INTEGER NOT NULL CHECK(after_featured IN (0,1)),
 PRIMARY KEY(event_id,ordinal),
 FOREIGN KEY(item_id,item_revision) REFERENCES pinoria_item_revisions(item_id,revision),
 CHECK((duplicate=1 AND grant_event_id IS NULL) OR (duplicate=0 AND grant_event_id IS NOT NULL))
);
CREATE TRIGGER candidate_person_wish_native_outcome_admit BEFORE INSERT ON candidate_person_wish_native_outcomes BEGIN
 SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_DUPLICATE') WHERE EXISTS(
 SELECT 1 FROM candidate_person_wish_native_outcomes WHERE (event_id=NEW.event_id AND ordinal=NEW.ordinal)
 OR (NEW.grant_event_id IS NOT NULL AND grant_event_id=NEW.grant_event_id));
 SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_ORDER') WHERE NEW.ordinal<>1+COALESCE(
 (SELECT MAX(ordinal) FROM candidate_person_wish_native_outcomes WHERE event_id=NEW.event_id),0)
 OR NEW.ordinal>(SELECT draw_count FROM candidate_person_wish_native_settlements WHERE event_id=NEW.event_id);
 SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_CHAIN') WHERE NEW.ordinal>1 AND NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_outcomes p WHERE p.event_id=NEW.event_id AND p.ordinal=NEW.ordinal-1
 AND p.after4=NEW.before4 AND p.after5=NEW.before5 AND p.after_featured=NEW.before_featured);
 SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_COUNTER') WHERE
 NEW.after4<>CASE WHEN NEW.rarity>=4 THEN 0 ELSE NEW.before4+1 END
 OR NEW.after5<>CASE WHEN NEW.rarity=5 THEN 0 ELSE NEW.before5+1 END;
 SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_ITEM') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements s
 JOIN pinoria_pls_wish_banner_revisions b ON b.id=s.banner_revision_id
 JOIN pinoria_items i ON i.id=NEW.item_id AND i.revision=NEW.item_revision
 JOIN pinoria_item_revisions r ON r.item_id=i.id AND r.revision=i.revision
 JOIN json_each(b.pool_json) pool
 WHERE s.event_id=NEW.event_id AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')
 AND r.action='PUBLISHED' AND json_extract(r.snapshot_json,'$.status')='PUBLISHED'
 AND json_extract(r.snapshot_json,'$.type')=i.item_type AND json_extract(r.snapshot_json,'$.rarity')=NEW.rarity
 AND json_extract(pool.value,'$.itemId')=i.id AND json_extract(pool.value,'$.revision')=i.revision
 AND json_extract(pool.value,'$.rarity')=NEW.rarity);
 SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_OWNER') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements s JOIN pinoria_self_item_ownership o ON o.self_id=s.self_id
 WHERE s.event_id=NEW.event_id AND o.item_id=NEW.item_id AND o.status='ACTIVE');
 SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_UNACCOUNTED_GRANT') WHERE NEW.duplicate=1 AND EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements s JOIN pinoria_self_item_ownership_events e ON e.self_id=s.self_id
 WHERE s.event_id=NEW.event_id AND e.item_id=NEW.item_id AND e.provenance='WISH_DRAW' AND e.action='GRANT'
 AND e.request_id=s.event_id AND NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_outcomes o WHERE o.event_id=s.event_id AND o.grant_event_id=e.id));
 SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_GRANT') WHERE NEW.duplicate=0 AND NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_settlements s JOIN candidate_person_pls_events d ON d.id=s.event_id
 JOIN pinoria_self_item_ownership o ON o.self_id=s.self_id AND o.item_id=NEW.item_id
 JOIN pinoria_self_item_ownership_events e ON e.id=NEW.grant_event_id
 WHERE s.event_id=NEW.event_id AND e.self_id=o.self_id AND e.item_id=o.item_id AND e.revision=o.revision
 AND e.action='GRANT' AND e.provenance='WISH_DRAW' AND o.provenance='WISH_DRAW'
 AND e.actor_user_id=d.actor_ref AND e.created_at=s.created_at AND e.request_id=s.event_id);
END;
CREATE TRIGGER candidate_person_wish_native_outcome_no_update BEFORE UPDATE ON candidate_person_wish_native_outcomes
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_native_outcome_no_delete BEFORE DELETE ON candidate_person_wish_native_outcomes
 BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_OUTCOME_IMMUTABLE'); END;
