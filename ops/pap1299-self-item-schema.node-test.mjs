// PAP-1299 / PAP-1121: standalone SQLite proof, no Cloudflare or production connection.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

const migration=readFileSync(new URL('../migrations/0162_pinoria_self_item_ownership.sql',import.meta.url),'utf8');
const id=n=>'019a0000-0000-7000-8000-'+String(n).padStart(12,'0');
const at='2026-11-01T08:30:00.000Z';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,status TEXT NOT NULL);
 CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,item_type TEXT NOT NULL,status TEXT NOT NULL);
 CREATE TABLE legacy_wish_grants(id TEXT PRIMARY KEY, variant_id TEXT NOT NULL);`);
 db.prepare('INSERT INTO access_users VALUES (?)').run(id(1));
 db.prepare('INSERT INTO pinoria_selfs VALUES (?,?)').run(id(2),'ACTIVE');
 db.prepare('INSERT INTO pinoria_selfs VALUES (?,?)').run(id(3),'ARCHIVED');
 for(const [n,type,status] of [[4,'WEARABLE','PUBLISHED'],[5,'ACCESSORY','PUBLISHED'],[6,'SET','PUBLISHED'],[7,'WEARABLE','DRAFT']])
  db.prepare('INSERT INTO pinoria_items VALUES (?,?,?)').run(id(n),type,status);
 db.prepare('INSERT INTO legacy_wish_grants VALUES (?,?)').run(id(50),'LEGACY-VARIANT-X');
 return db;
}
function owner(db,self=id(2),item=id(4),revision=1,status='ACTIVE'){
 db.prepare(`INSERT INTO pinoria_self_item_ownership
 (self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,revoked_at,updated_at)
 VALUES(?,?,?,?,'BO_MANUAL',?,'Founder approved',?,NULL,?)`).run(self,item,status,revision,id(1),at,at);
}
function event(db,n,revision,action){
 db.prepare(`INSERT INTO pinoria_self_item_ownership_events
 (id,self_id,item_id,revision,action,provenance,actor_user_id,reason,request_id,created_at)
 VALUES(?,?,?,?,?,'BO_MANUAL',?,'QA reason','req-1',?)`).run(id(n),id(2),id(4),revision,action,id(1),at);
}
test('0162 additive migration leaves legacy and Self/Item fixtures unchanged',()=>{
 const db=fixture();try{
  const legacy=db.prepare('SELECT * FROM legacy_wish_grants').all();
  const existing=db.prepare('SELECT * FROM pinoria_items').all();
  db.exec(migration);
  assert.deepEqual(db.prepare('SELECT * FROM legacy_wish_grants').all(),legacy);
  assert.deepEqual(db.prepare('SELECT * FROM pinoria_items').all(),existing);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_self_item_ownership').get().n,0);
 }finally{db.close();}
});
test('only active Self and published concrete Item can be granted; Set cannot be owned',()=>{
 const db=fixture();try{db.exec(migration);
  assert.throws(()=>owner(db,id(3),id(4)),/PINORIA_SELF_ITEM_INELIGIBLE_GRANT/);
  assert.throws(()=>owner(db,id(2),id(6)),/PINORIA_SELF_ITEM_INELIGIBLE_GRANT/);
  assert.throws(()=>owner(db,id(2),id(7)),/PINORIA_SELF_ITEM_INELIGIBLE_GRANT/);
  owner(db);owner(db,id(2),id(5));
  assert.throws(()=>owner(db),/UNIQUE constraint failed/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_self_item_ownership').get().n,2);
 }finally{db.close();}
});
test('grant/revoke/regrant CAS monotonic, event immutable, no event without valid state',()=>{
 const db=fixture();try{db.exec(migration);owner(db);event(db,21,1,'GRANT');
  assert.throws(()=>event(db,22,1,'REVOKE'),/PINORIA_SELF_ITEM_EVENT_STALE|UNIQUE constraint failed/);
  assert.throws(()=>db.prepare("UPDATE pinoria_self_item_ownership SET revision=9 WHERE item_id=?").run(id(4)),/PINORIA_SELF_ITEM_INVALID_TRANSITION/);
  db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=2,revoked_at=?,updated_at=? WHERE self_id=? AND item_id=? AND revision=1").run(at,at,id(2),id(4));
  event(db,22,2,'REVOKE');
  assert.throws(()=>db.prepare('DELETE FROM pinoria_self_item_ownership WHERE self_id=?').run(id(2)),/PINORIA_SELF_ITEM_OWNERSHIP_IMMUTABLE/);
  assert.throws(()=>db.prepare('DELETE FROM pinoria_self_item_ownership_events WHERE self_id=?').run(id(2)),/PINORIA_SELF_ITEM_EVENT_IMMUTABLE/);
  db.prepare("UPDATE pinoria_self_item_ownership SET status='ACTIVE',revision=3,revoked_at=NULL,updated_at=? WHERE self_id=? AND item_id=? AND revision=2").run(at,id(2),id(4));
  event(db,23,3,'GRANT');
  db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=4,revoked_at=?,updated_at=? WHERE self_id=? AND item_id=? AND revision=3").run(at,at,id(2),id(4));
  event(db,24,4,'REVOKE');
  db.prepare("UPDATE pinoria_items SET status='DRAFT' WHERE id=?").run(id(4));
  assert.throws(()=>db.prepare("UPDATE pinoria_self_item_ownership SET status='ACTIVE',revision=5,revoked_at=NULL WHERE self_id=? AND item_id=?").run(id(2),id(4)),/PINORIA_SELF_ITEM_INVALID_TRANSITION/);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{db.close();}
});
test('command receipt rejects key collision, mutation and deletion',()=>{
 const db=fixture();try{db.exec(migration);const ins=db.prepare(`INSERT INTO pinoria_self_item_command_receipts(id,self_id,command_scope,idempotency_key_hash,request_fingerprint,result_json,actor_user_id,request_id,created_at) VALUES(?,?,'GRANT',? ,?,'{}',?,'request',?)`);
  ins.run(id(40),id(2),'a'.repeat(64),'b'.repeat(64),id(1),at);
  assert.throws(()=>ins.run(id(41),id(2),'a'.repeat(64),'c'.repeat(64),id(1),at),/UNIQUE constraint failed/);
  assert.throws(()=>db.prepare("UPDATE pinoria_self_item_command_receipts SET result_json='{}'").run(),/PINORIA_SELF_ITEM_RECEIPT_IMMUTABLE/);
  assert.throws(()=>db.prepare('DELETE FROM pinoria_self_item_command_receipts').run(),/PINORIA_SELF_ITEM_RECEIPT_IMMUTABLE/);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{db.close();}
});
