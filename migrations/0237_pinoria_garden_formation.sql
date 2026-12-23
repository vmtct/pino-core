-- PAP-2948 Sky Garden. Validate published revision and ownership at commit.
CREATE TRIGGER garden_formation_guard BEFORE INSERT ON pinoria_garden_actions
WHEN NEW.action_kind='formation'
BEGIN
 SELECT RAISE(ABORT,'GARDEN_EXPERT_STALE') WHERE EXISTS(
 SELECT 1 FROM json_each(NEW.state,'$.formation.lanes') a WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_garden_inventory i
 JOIN pinoria_garden_items d ON d.id=i.item_id AND d.kind='EXPERT'
 JOIN pinoria_garden_item_heads h ON h.item_id=i.item_id AND h.enabled=1
 JOIN pinoria_garden_capacity c ON c.world_instance_id=NEW.world_id AND c.slot=0
 WHERE i.self_id=NEW.self_id AND i.quantity=1 AND i.item_id=json_extract(a.value,'$.expertId')
 AND h.revision=json_extract(a.value,'$.expertRevision') AND c.lane=json_extract(a.value,'$.lane')));
END;
CREATE INDEX garden_formation_history ON pinoria_garden_actions(world_id,at_ms,expected) WHERE action_kind='formation';
