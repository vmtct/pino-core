// PAP-1226: real 0152 SQL rehearsal against populated canonical S1/Variant ledger.
// Isolated SQLite :memory: only — never connect to staging or production.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const sql=(n)=>readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
const id=(n)=>'019a0000-0000-7000-8000-'+String(n).padStart(12,'0');
const now='2026-10-30T00:00:00Z';
const db=new DatabaseSync(':memory:');
const user=id(99);
test('0152 preserves S1 published Item, Variant, revision and receipts and enables SET relationships',()=>{
 try{
   db.exec('PRAGMA foreign_keys=ON; CREATE TABLE access_users (id TEXT PRIMARY KEY)');
   db.prepare('INSERT INTO access_users VALUES (?)').run(user);
   db.exec(sql('0148_pinoria_items_v1.sql'));
   db.exec(sql('0151_pinoria_item_variant_relation.sql'));
   const put=db.prepare(`INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,
     asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,
     rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at,unpublished_at,variant_of_item_id)
     VALUES(?,?,?,'WEARABLE',?,'PUBLISHED',?,'image/png',8,?,0,0,1,NULL,2,?,?,?, ?, NULL,?)`);
   for(const [n,slot,variant] of [[1,'HAIR',null],[2,'FACE',id(1)],[3,'OUTFIT',null],[4,'HAIR',null],[5,'HEADWEAR',null]]){
     put.run(id(n),'s2-'+n,'Fixture '+n,slot,'pinoria/item/uploads/s2-'+n+'.png','a'.repeat(64),user,now,now,now,variant);
     db.prepare(`INSERT INTO pinoria_item_revisions(id,item_id,revision,action,snapshot_json,actor_user_id,request_id,created_at)
      VALUES(?, ?, 2,'PUBLISHED','{}',?,'pap1226-fixture',?)`).run(id(30+n),id(n),user,now);
   }
   const receipt=db.prepare(`INSERT INTO pinoria_item_command_receipts
     (id,command_scope,idempotency_key_hash,request_fingerprint,result_json,actor_user_id,request_id,created_at)
     VALUES(?,'PUBLISH',?,?,?,?,'fixture',?)`);
   receipt.run(id(60),'b'.repeat(64),'c'.repeat(64),'{}',user,now);
   const snapshot=db.prepare('SELECT * FROM pinoria_items ORDER BY id').all();
   const ledger=db.prepare('SELECT * FROM pinoria_item_revisions ORDER BY id').all();
   const receipts=db.prepare('SELECT * FROM pinoria_item_command_receipts').all();
   db.exec('BEGIN;'+sql('0152_pinoria_set_item_and_members.sql')+'COMMIT;');
   assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
   const current=db.prepare('SELECT * FROM pinoria_items ORDER BY id').all();
   assert.deepEqual(JSON.parse(JSON.stringify(current.map(({starter_eligible,published_membership_revision,...rest})=>rest))),JSON.parse(JSON.stringify(snapshot)));
   assert.deepEqual(db.prepare('SELECT * FROM pinoria_item_revisions ORDER BY id').all(),ledger);
   assert.deepEqual(db.prepare('SELECT * FROM pinoria_item_command_receipts').all(),receipts);
   assert.throws(()=>db.prepare('UPDATE pinoria_items SET variant_of_item_id=? WHERE id=?').run(id(2),id(1)),/PINORIA_ITEM_VARIANT_CYCLE/);
   assert.throws(()=>db.prepare('UPDATE pinoria_items SET asset_key=NULL WHERE id=?').run(id(1)),/CHECK constraint failed/);
   const makeSet=db.prepare(`INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,
     asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,
     rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at,unpublished_at,variant_of_item_id)
     VALUES(?,?,'Starter','SET',NULL,'DRAFT',NULL,NULL,NULL,NULL,0,0,1,NULL,1,?,?,?,NULL,NULL,NULL)`);
   assert.throws(()=>db.prepare(`INSERT INTO pinoria_items(
    id,item_key,display_name,item_type,status,position_x,position_y,scale,
    revision,created_by_user_id,created_at,updated_at,published_at,published_membership_revision)
    VALUES(?,'s2-bypass','Bypass','SET','PUBLISHED',0,0,1,1,?,?,?,?,1)`)
    .run(id(12),user,now,now,now),/PINORIA_SET_MUST_START_DRAFT/);
   makeSet.run(id(10),'s2-set',user,now,now);
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET slot='HAIR' WHERE id=?").run(id(10)),/CHECK constraint failed/);
   const rev=db.prepare(`INSERT INTO pinoria_item_revisions(id,item_id,revision,action,snapshot_json,actor_user_id,request_id,created_at)
    VALUES(?, ?, 1,'CREATED','{}',?,'pap1226-set',?)`);
   rev.run(id(70),id(10),user,now);
   const member=db.prepare('INSERT INTO pinoria_item_set_members(set_item_id,set_revision,ordinal,member_item_id) VALUES(?,1,?,?)');
   member.run(id(10),1,id(1));member.run(id(10),2,id(2));member.run(id(10),3,id(3));
   assert.throws(()=>member.run(id(10),4,id(4)),/PINORIA_SET_DUPLICATE_SLOT/);
   assert.throws(()=>member.run(id(10),4,id(10)),/PINORIA_SET_NESTED_MEMBER|CHECK constraint failed/);
   assert.throws(()=>db.prepare('UPDATE pinoria_item_set_members SET ordinal=4 WHERE set_item_id=?').run(id(10)),/PINORIA_SET_MEMBERS_IMMUTABLE/);
   assert.throws(()=>db.prepare('DELETE FROM pinoria_item_set_members WHERE set_item_id=?').run(id(10)),/PINORIA_SET_MEMBERS_IMMUTABLE/);
   assert.throws(()=>db.prepare('UPDATE pinoria_items SET status=\'PUBLISHED\',published_at=? WHERE id=?').run(now,id(10)),/PINORIA_SET_MEMBERS_REQUIRED|CHECK constraint failed/);
   makeSet.run(id(11),'s2-incomplete',user,now,now);
   rev.run(id(71),id(11),user,now);
   db.prepare('INSERT INTO pinoria_item_set_members(set_item_id,set_revision,ordinal,member_item_id) VALUES(?,1,1,?)').run(id(11),id(1));
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,published_membership_revision=1,starter_eligible=1 WHERE id=?").run(now,id(11)),/PINORIA_SET_STARTER_REQUIRED/);
   db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,published_membership_revision=1,starter_eligible=1 WHERE id=?").run(now,id(10));
   assert.throws(()=>member.run(id(10),4,id(5)),/PINORIA_SET_MEMBERS_PUBLISHED_IMMUTABLE/);
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET slot='HEADWEAR' WHERE id=?").run(id(1)),/PINORIA_SET_MEMBER_REFERENCED_PUBLISHED/);
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET position_x=0.25 WHERE id=?").run(id(1)),/PINORIA_SET_MEMBER_REFERENCED_PUBLISHED/);
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET scale=1.25 WHERE id=?").run(id(1)),/PINORIA_SET_MEMBER_REFERENCED_PUBLISHED/);
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET asset_sha256=? WHERE id=?").run('b'.repeat(64),id(1)),/PINORIA_SET_MEMBER_REFERENCED_PUBLISHED/);
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET display_name='Changed' WHERE id=?").run(id(1)),/PINORIA_SET_MEMBER_REFERENCED_PUBLISHED/);
   assert.throws(()=>db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(2)),/PINORIA_SET_MEMBER_REFERENCED_PUBLISHED/);
   assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{db.close();}
});
