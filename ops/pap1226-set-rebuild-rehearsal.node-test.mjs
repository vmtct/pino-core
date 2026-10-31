// PAP-1226 — in-memory only, demonstrates that a guarded SET parent-table evolution
// must preserve existing S1 Item rows, revisions and Variant FK; not a deployable migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const migration=(n)=>readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
const id=(n)=>'019a0000-0000-7000-8000-'+String(n).padStart(12,'0');
function oldDb(){
  const db=new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE access_users(id TEXT PRIMARY KEY)');
  db.prepare('INSERT INTO access_users VALUES (?)').run(id(99));
  db.exec(migration('0148_pinoria_items_v1.sql'));
  db.exec(migration('0154_pinoria_item_variant_relation.sql'));
  const ins=db.prepare(`INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,
    asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,
    rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at,unpublished_at,
    variant_of_item_id) VALUES (?,?,?,'WEARABLE',?,'DRAFT',?,'image/png',1,?,0,0,1,NULL,2,?,?,?,NULL,NULL,?)`);
  ins.run(id(1),'s2-hair','Hair','HAIR','pinoria/item/uploads/hair.png','a'.repeat(64),id(99),'2026-10-30T00:00:00Z','2026-10-30T00:00:00Z',null);
  ins.run(id(2),'s2-face','Face','FACE','pinoria/item/uploads/face.png','b'.repeat(64),id(99),'2026-10-30T00:00:00Z','2026-10-30T00:00:00Z',id(1));
  db.prepare(`INSERT INTO pinoria_item_revisions(id,item_id,revision,action,snapshot_json,actor_user_id,request_id,created_at)
    VALUES(?, ?, 2,'UPDATED','{}', ?,'rehearsal','2026-10-30T00:00:00Z')`).run(id(40),id(1),id(99));
  return db;
}
test('unsafe naive SET table swap is rejected with populated ON DELETE RESTRICT history',()=>{
 const db=oldDb();try{
   db.exec('BEGIN; PRAGMA defer_foreign_keys=ON');
   assert.throws(()=>db.exec(`CREATE TABLE pinoria_items_s2(id TEXT PRIMARY KEY);
      DROP TABLE pinoria_items; COMMIT`),/FOREIGN KEY constraint failed/);
   db.exec('ROLLBACK');
 }finally{db.close();}
});
test('guarded in-memory rehearsal can restore S1 records/revisions/FKs and accept a real SET without fake asset',()=>{
 const db=oldDb();try{
   const original=db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get('pinoria_items').sql;
   const revisionTrigger=db.prepare("SELECT sql FROM sqlite_master WHERE name='pinoria_item_revision_must_match_current'").get().sql;
   const variantTriggers=db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'pinoria_item_variant_guard_%'").all().map(x=>x.sql);
   const oldRows=db.prepare('SELECT * FROM pinoria_items ORDER BY id').all();
   const oldRevisions=db.prepare('SELECT * FROM pinoria_item_revisions').all();
   let ddl=original.replace('CREATE TABLE pinoria_items','CREATE TABLE pinoria_items_s2')
    .replace("item_type IN ('WEARABLE','ACCESSORY')","item_type IN ('WEARABLE','ACCESSORY','SET')")
    .replace('slot TEXT NOT NULL','slot TEXT')
    .replace('asset_key TEXT NOT NULL','asset_key TEXT')
    .replace('asset_mime_type TEXT NOT NULL','asset_mime_type TEXT')
    .replace('asset_byte_size INTEGER NOT NULL','asset_byte_size INTEGER')
    .replace('asset_sha256 TEXT NOT NULL','asset_sha256 TEXT')
    .replace('REFERENCES pinoria_items(id) ON DELETE RESTRICT','REFERENCES pinoria_items_s2(id) ON DELETE RESTRICT')
    .replace(/\)\s*$/, ", CHECK((item_type='SET' AND slot IS NULL AND asset_key IS NULL AND asset_mime_type IS NULL AND asset_byte_size IS NULL AND asset_sha256 IS NULL) OR (item_type IN ('WEARABLE','ACCESSORY') AND slot IS NOT NULL AND asset_key IS NOT NULL AND asset_mime_type IS NOT NULL AND asset_byte_size IS NOT NULL AND asset_sha256 IS NOT NULL)))");
   assert.match(ddl,/item_type IN \('WEARABLE','ACCESSORY','SET'\)/);
   db.exec('BEGIN; PRAGMA defer_foreign_keys=ON');
   db.exec('CREATE TEMP TABLE item_backup AS SELECT * FROM pinoria_items');
   db.exec('CREATE TEMP TABLE revision_backup AS SELECT * FROM pinoria_item_revisions');
   db.exec('DELETE FROM pinoria_item_revisions');
   db.exec('UPDATE pinoria_items SET variant_of_item_id=NULL');
   db.exec('DROP TRIGGER pinoria_item_revision_must_match_current');
   db.exec('DROP TABLE pinoria_items');
   db.exec(ddl);
   db.exec('INSERT INTO pinoria_items_s2 SELECT * FROM item_backup');
   db.exec('ALTER TABLE pinoria_items_s2 RENAME TO pinoria_items');
   db.exec('INSERT INTO pinoria_item_revisions SELECT * FROM revision_backup');
   db.exec(revisionTrigger);
   for(const sql of variantTriggers)db.exec(sql);
   db.exec('CREATE INDEX idx_pinoria_items_variant_of ON pinoria_items(variant_of_item_id)');
   db.exec('DROP TABLE item_backup; DROP TABLE revision_backup');
   db.exec('COMMIT');
   const rows=db.prepare('SELECT * FROM pinoria_items ORDER BY id').all();
   assert.deepEqual(rows,oldRows);
   assert.deepEqual(db.prepare('SELECT * FROM pinoria_item_revisions').all(),oldRevisions);
   assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
   const put=db.prepare(`INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,
     asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,
     rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at,unpublished_at,variant_of_item_id)
     VALUES(?, 's2-set','SET','SET',NULL,'DRAFT',NULL,NULL,NULL,NULL,0,0,1,NULL,1,?,'2026-10-30T00:00:00Z','2026-10-30T00:00:00Z',NULL,NULL,NULL)`);
   put.run(id(3),id(99));
   assert.equal(db.prepare('SELECT asset_key FROM pinoria_items WHERE id=?').get(id(3)).asset_key,null);
   assert.throws(()=>db.prepare('UPDATE pinoria_items SET asset_key=NULL WHERE id=?').run(id(1)),/CHECK constraint failed/);
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET slot='HAIR' WHERE id=?").run(id(3)),/CHECK constraint failed/);
   assert.throws(()=>db.prepare('UPDATE pinoria_items SET variant_of_item_id=? WHERE id=?').run(id(2),id(1)),/PINORIA_ITEM_VARIANT_CYCLE/);
 }finally{db.close();}
});
