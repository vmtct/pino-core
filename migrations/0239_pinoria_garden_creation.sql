-- PAP-2952. Fixed, published recipe/fusion contracts. No randomness or currency.
CREATE TABLE pinoria_garden_recipes(
 id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 kind TEXT NOT NULL CHECK(kind IN ('recipe','fusion')),
 inputs TEXT NOT NULL CHECK(json_valid(inputs) AND json_type(inputs)='array' AND json_array_length(inputs) BETWEEN 1 AND 20),
 output_id TEXT NOT NULL REFERENCES pinoria_garden_items(id),
 units INTEGER NOT NULL CHECK(typeof(units)='integer' AND units BETWEEN 1 AND 1000),
 PRIMARY KEY(id,revision)
);
CREATE TABLE pinoria_garden_recipe_heads(
 id TEXT PRIMARY KEY,revision INTEGER NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 FOREIGN KEY(id,revision) REFERENCES pinoria_garden_recipes(id,revision)
);
CREATE TRIGGER garden_recipe_freeze BEFORE UPDATE ON pinoria_garden_recipes BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TRIGGER garden_recipe_keep BEFORE DELETE ON pinoria_garden_recipes BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TABLE pinoria_garden_creations(
 id TEXT PRIMARY KEY,world_id TEXT NOT NULL REFERENCES pinoria_garden_instances(world_instance_id),
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id),center_id TEXT NOT NULL REFERENCES centers(id),
 actor_id TEXT NOT NULL REFERENCES access_users(id),window_id TEXT NOT NULL REFERENCES pinoria_garden_windows(id),
 recipe_id TEXT NOT NULL,revision INTEGER NOT NULL,expected INTEGER NOT NULL,at_ms INTEGER NOT NULL,
 request_key TEXT NOT NULL, fingerprint TEXT NOT NULL, consent_ref TEXT NOT NULL CHECK(length(trim(consent_ref))>0),
 UNIQUE(self_id,request_key), UNIQUE(world_id,expected),
 FOREIGN KEY(recipe_id,revision) REFERENCES pinoria_garden_recipes(id,revision)
);
CREATE TRIGGER garden_creation_check BEFORE INSERT ON pinoria_garden_creations BEGIN
 SELECT RAISE(ABORT,'GARDEN_STALE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_garden_instances g JOIN pinoria_world_instances w ON w.id=g.world_instance_id
 JOIN pinoria_garden_templates t ON t.world_id=w.world_id AND t.status='ACTIVE'
 WHERE g.world_instance_id=NEW.world_id AND g.self_id=NEW.self_id AND g.version=NEW.expected AND w.status='LIVE');
 SELECT RAISE(ABORT,'GARDEN_WORKSHOP_DENIED') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_garden_windows w JOIN pinoria_garden_root_versions v ON v.root_id=w.root_id AND v.version=w.revision
 JOIN pinoria_garden_published_roots p ON p.root_id=w.root_id AND p.kind='ACTIVITY'
 JOIN json_each(v.config,'$.actions') a JOIN pinoria_garden_recipes r ON r.kind=a.value
 JOIN pinoria_garden_recipe_heads h ON h.id=r.id AND h.revision=r.revision AND h.enabled=1
 JOIN pinoria_garden_items i ON i.id=r.output_id AND i.stack_policy='QUANTITY'
 JOIN pinoria_garden_item_heads o ON o.item_id=i.id AND o.enabled=1
 WHERE w.id=NEW.window_id AND w.center_id=NEW.center_id AND w.enabled=1 AND w.start_ms<=NEW.at_ms AND (w.end_ms IS NULL OR NEW.at_ms<w.end_ms)
 AND r.id=NEW.recipe_id AND r.revision=NEW.revision AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_windows n WHERE n.center_id=w.center_id AND n.root_id=w.root_id AND n.version>w.version));
 SELECT RAISE(ABORT,'GARDEN_INPUT_INVALID') WHERE EXISTS(
 SELECT 1 FROM pinoria_garden_recipes r JOIN json_each(r.inputs) a WHERE r.id=NEW.recipe_id AND r.revision=NEW.revision
 GROUP BY json_extract(a.value,'$.item') HAVING COUNT(*)<>1 OR NOT EXISTS(
 SELECT 1 FROM pinoria_garden_inventory b JOIN pinoria_garden_items i ON i.id=b.item_id AND i.kind IN ('CROP','MATERIAL')
 WHERE b.self_id=NEW.self_id AND b.item_id=json_extract(a.value,'$.item') AND b.item_id<>r.output_id
 AND json_type(a.value,'$.units')='integer' AND json_extract(a.value,'$.units') BETWEEN 1 AND b.quantity));
END;
CREATE TRIGGER garden_creation_apply AFTER INSERT ON pinoria_garden_creations BEGIN
 UPDATE pinoria_garden_inventory SET quantity=quantity-(SELECT json_extract(a.value,'$.units')
 FROM pinoria_garden_recipes r JOIN json_each(r.inputs) a WHERE r.id=NEW.recipe_id AND r.revision=NEW.revision
 AND json_extract(a.value,'$.item')=pinoria_garden_inventory.item_id), version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ',NEW.at_ms/1000.0,'unixepoch')
 WHERE self_id=NEW.self_id AND item_id IN (SELECT json_extract(a.value,'$.item') FROM pinoria_garden_recipes r JOIN json_each(r.inputs) a WHERE r.id=NEW.recipe_id AND r.revision=NEW.revision);
 INSERT INTO pinoria_garden_inventory(self_id,item_id,quantity,version,updated_at)
 SELECT NEW.self_id,output_id,units,1,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.at_ms/1000.0,'unixepoch') FROM pinoria_garden_recipes WHERE id=NEW.recipe_id AND revision=NEW.revision
 ON CONFLICT(self_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity,version=version+1,updated_at=excluded.updated_at;
 UPDATE pinoria_garden_instances SET version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ',NEW.at_ms/1000.0,'unixepoch') WHERE world_instance_id=NEW.world_id;
END;
CREATE TRIGGER garden_creation_keep BEFORE DELETE ON pinoria_garden_creations BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TRIGGER garden_creation_freeze BEFORE UPDATE ON pinoria_garden_creations BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
