import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
const migration = readFileSync(new URL('../migrations/0138_pinoria_quick_choice_shop.sql',import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE pinoria_wearable_items(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE pinoria_wearable_variants(id TEXT PRIMARY KEY,wearable_id TEXT,status TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,checked_out_at TEXT);
 CREATE TABLE command_receipts(command_scope TEXT,subject_id TEXT,result_json TEXT);
 CREATE TABLE pinoria_student_wearable_variants(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE pinoria_manual_wearable_variant_grants(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE pinoria_wearable_variant_revocations(student_profile_id TEXT,variant_id TEXT);`);
 db.exec(migration);
 db.exec(`INSERT INTO pinoria_wearable_items VALUES('w1','ACTIVE'); INSERT INTO pinoria_wearable_variants VALUES('v1','w1','ACTIVE'),('v2','w1','ACTIVE'); INSERT INTO access_users VALUES('staff'); INSERT INTO student_profiles VALUES('learner','ACTIVE'); INSERT INTO student_visits VALUES('visit','learner',NULL); INSERT INTO command_receipts VALUES('pinoria.pls.toppi_practice.v1','learner','{"amount":100}'); INSERT INTO pinoria_shop_offers VALUES('o1','v1',80,1,'ACTIVE','now','staff'),('o2','v2',80,1,'ACTIVE','now','staff');`);
 return db;
}
const insert=(db,id,variant,offer,price=80)=>db.prepare('INSERT INTO pinoria_shop_purchases VALUES(?,?,?,?,?,?,?, ?,?)').run(id,'learner',offer,variant,price,id.padEnd(64,'a'),id.padEnd(64,'b'),'now','staff');
test('actual SQLite migration executes and enforces balance and immutable receipts',()=>{
 const db=fixture(); insert(db,'purchase1','v1','o1');
 assert.throws(()=>insert(db,'purchase2','v2','o2'),/PINORIA_SHOP_INSUFFICIENT_PLS/);
 assert.throws(()=>db.exec("UPDATE pinoria_shop_purchases SET price_pls=1"),/PINORIA_SHOP_RECEIPT_IMMUTABLE/);
 assert.throws(()=>db.exec("UPDATE pinoria_shop_offers SET price_pls=1"),/PINORIA_SHOP_OFFER_IMMUTABLE/);
 db.close();
});
test('actual SQLite rejects owned and checked out variants',()=>{
 const db=fixture(); db.exec("INSERT INTO pinoria_manual_wearable_variant_grants VALUES('learner','v1')");
 assert.throws(()=>insert(db,'purchase1','v1','o1'),/PINORIA_SHOP_OWNERSHIP_OR_VISIT_INVALID/);
 db.exec("UPDATE student_visits SET checked_out_at='now'");
 assert.throws(()=>insert(db,'purchase2','v2','o2'),/PINORIA_SHOP_OWNERSHIP_OR_VISIT_INVALID/);
 db.close();
});test('retired offers and stale price never debit balance',()=>{
 const db=fixture();
 db.exec("UPDATE pinoria_shop_offers SET status='RETIRED' WHERE id='o1'");
 assert.throws(()=>insert(db,'retired1','v1','o1'),/PINORIA_SHOP_INVALID_OFFER/);
 assert.throws(()=>insert(db,'stale2','v2','o2',79),/PINORIA_SHOP_INVALID_OFFER/);
 assert.equal(db.prepare('SELECT COUNT(*) count FROM pinoria_shop_purchases').get().count,0);
 db.close();
});
test('failed ownership grant rolls back PLS debit in one transaction',()=>{
 const db=fixture();
 db.exec("CREATE UNIQUE INDEX uq_grant ON pinoria_manual_wearable_variant_grants(student_profile_id,variant_id)");
 db.exec('BEGIN IMMEDIATE');
 try {
   insert(db,'atomic1','v1','o1');
   // Simulates an unexpected failure after the debit, before ownership is committed.
   db.exec("INSERT INTO pinoria_manual_wearable_variant_grants VALUES('learner','v1')");
   db.exec("INSERT INTO pinoria_manual_wearable_variant_grants VALUES('learner','v1')");
   db.exec('COMMIT');
 } catch (error) {
   db.exec('ROLLBACK');
   assert.match(String(error),/UNIQUE constraint failed/);
 }
 assert.equal(db.prepare('SELECT COUNT(*) count FROM pinoria_shop_purchases').get().count,0);
 assert.equal(db.prepare('SELECT COUNT(*) count FROM pinoria_manual_wearable_variant_grants').get().count,0);
 db.close();
});test('retired variant or wearable cannot be charged',()=>{
 const db=fixture();
 db.exec("UPDATE pinoria_wearable_variants SET status='RETIRED' WHERE id='v1'");
 assert.throws(()=>insert(db,'inactive1','v1','o1'),/PINORIA_SHOP_CATALOG_UNAVAILABLE/);
 db.exec("UPDATE pinoria_wearable_items SET status='RETIRED' WHERE id='w1'");
 assert.throws(()=>insert(db,'inactive2','v2','o2'),/PINORIA_SHOP_CATALOG_UNAVAILABLE/);
 assert.equal(db.prepare('SELECT COUNT(*) count FROM pinoria_shop_purchases').get().count,0);
 db.close();
});
test('idempotency key collision cannot record a second debit',()=>{
 const db=fixture();
 db.prepare('INSERT INTO command_receipts VALUES(?,?,?)').run('pinoria.pls.toppi_practice.v1','learner',JSON.stringify({amount:100}));
 insert(db,'samekey','v1','o1');
 assert.throws(()=>insert(db,'samekey','v2','o2'),/UNIQUE constraint failed/);
 assert.equal(db.prepare('SELECT COUNT(*) count FROM pinoria_shop_purchases').get().count,1);
 assert.equal(db.prepare('SELECT SUM(price_pls) spent FROM pinoria_shop_purchases').get().spent,80);
 db.close();
});

test('actual SQLite rolls back purchase debit if same transaction audit insert fails',()=>{
 const db=fixture();
 db.exec(`CREATE TABLE audit_probe(id TEXT PRIMARY KEY CHECK(id <> 'bad'))`);
 assert.throws(()=>{
   db.exec('BEGIN IMMEDIATE');
   try {
     insert(db,'rollback-purchase','v1','o1');
     db.exec("INSERT INTO audit_probe(id) VALUES('bad')");
     db.exec('COMMIT');
   } catch(error) {db.exec('ROLLBACK');throw error;}
 },/CHECK constraint failed/);
 assert.equal(db.prepare('SELECT COUNT(*) count FROM pinoria_shop_purchases').get().count,0);
 db.close();
});test('SQLite transaction commits shop receipt and audit record together',()=>{
 const db=fixture();
 db.exec('CREATE TABLE audit_probe(id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL)');
 db.exec('BEGIN IMMEDIATE');
 try {
   insert(db,'successful-purchase','v1','o1');
   db.prepare('INSERT INTO audit_probe VALUES(?,?)').run('audit-purchase','successful-purchase');
   db.exec('COMMIT');
 } catch(error){db.exec('ROLLBACK');throw error;}
 assert.equal(db.prepare('SELECT COUNT(*) count FROM pinoria_shop_purchases').get().count,1);
 assert.equal(db.prepare('SELECT purchase_id FROM audit_probe').get().purchase_id,'successful-purchase');
 assert.throws(()=>insert(db,'second-purchase','v2','o2'),/PINORIA_SHOP_INSUFFICIENT_PLS/);
 db.close();
});
test('stale Ward CAS aborts entire shop purchase including PLS debit',()=>{
 const db=fixture();
 db.exec(`CREATE TABLE pinoria_characters(id TEXT PRIMARY KEY);
 CREATE TABLE pinoria_character_loadouts(character_id TEXT PRIMARY KEY,version INTEGER,last_command_key_hash TEXT);
 INSERT INTO pinoria_characters VALUES('char1');
 INSERT INTO pinoria_character_loadouts VALUES('char1',3,'otherkey');`);
 db.exec('BEGIN IMMEDIATE');
 try {
   insert(db,'stale-cas','v1','o1');
   db.prepare('UPDATE pinoria_character_loadouts SET version=version+1,last_command_key_hash=? WHERE character_id=? AND version=?').run('shopkey','char1',2);
   assert.throws(()=>db.prepare('INSERT INTO pinoria_shop_equip_guards VALUES(?,?,?,?)').run('stale-cas','char1',3,'shopkey'),/PINORIA_SHOP_EQUIP_STALE/);
   db.exec('ROLLBACK');
 } catch(error) { if(db.isTransaction)db.exec('ROLLBACK');throw error; }
 assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_shop_purchases').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_shop_equip_guards').get().n,0);
 assert.equal(db.prepare('SELECT version FROM pinoria_character_loadouts').get().version,3);
 db.close();
});
test('successful Ward CAS and guard commit shop debit exactly once',()=>{
 const db=fixture();
 db.exec(`CREATE TABLE pinoria_characters(id TEXT PRIMARY KEY);
 CREATE TABLE pinoria_character_loadouts(character_id TEXT PRIMARY KEY,version INTEGER,last_command_key_hash TEXT);
 INSERT INTO pinoria_characters VALUES('char1');
 INSERT INTO pinoria_character_loadouts VALUES('char1',2,'previous');`);
 db.exec('BEGIN IMMEDIATE');
 try {
   insert(db,'equipped','v1','o1');
   const update=db.prepare('UPDATE pinoria_character_loadouts SET version=version+1,last_command_key_hash=? WHERE character_id=? AND version=?').run('shopkey','char1',2);
   assert.equal(update.changes,1);
   db.prepare('INSERT INTO pinoria_shop_equip_guards VALUES(?,?,?,?)').run('equipped','char1',3,'shopkey');
   db.exec('COMMIT');
 }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_shop_purchases').get().n,1);
 assert.equal(db.prepare('SELECT version FROM pinoria_character_loadouts').get().version,3);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_shop_equip_guards').get().n,1);
 assert.throws(()=>insert(db,'equipped-again','v1','o1'),/PINORIA_SHOP_OWNERSHIP_OR_VISIT_INVALID|PINORIA_SHOP_INSUFFICIENT_PLS|UNIQUE constraint failed/);
 db.close();
});
test('missing Ward loadout CAS target rolls back the debit and ownership',()=>{
 const db=fixture();
 db.exec(`CREATE TABLE pinoria_characters(id TEXT PRIMARY KEY);
 CREATE TABLE pinoria_character_loadouts(character_id TEXT PRIMARY KEY,version INTEGER,last_command_key_hash TEXT);
 INSERT INTO pinoria_characters VALUES('char1');`);
 db.exec('BEGIN IMMEDIATE');
 try {
  insert(db,'no-loadout','v1','o1');
  db.prepare('UPDATE pinoria_character_loadouts SET version=version+1,last_command_key_hash=? WHERE character_id=? AND version=?').run('shopkey','char1',0);
  assert.throws(()=>db.prepare('INSERT INTO pinoria_shop_equip_guards VALUES(?,?,?,?)').run('no-loadout','char1',1,'shopkey'),/PINORIA_SHOP_EQUIP_STALE/);
  db.exec('ROLLBACK');
 }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_shop_purchases').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_shop_equip_guards').get().n,0);
 db.close();
});
test('matching Ward version but wrong command hash aborts the entire shop debit',()=>{
 const db=fixture();
 db.exec(`CREATE TABLE pinoria_characters(id TEXT PRIMARY KEY);
 CREATE TABLE pinoria_character_loadouts(character_id TEXT PRIMARY KEY,version INTEGER,last_command_key_hash TEXT);
 INSERT INTO pinoria_characters VALUES('char1'); INSERT INTO pinoria_character_loadouts VALUES('char1',3,'otherkey');`);
 db.exec('BEGIN IMMEDIATE');
 try{
  insert(db,'hash-race','v1','o1');
  assert.throws(()=>db.prepare('INSERT INTO pinoria_shop_equip_guards VALUES(?,?,?,?)').run('hash-race','char1',3,'shopkey'),/PINORIA_SHOP_EQUIP_STALE/);
  db.exec('ROLLBACK');
 }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_shop_purchases').get().n,0);
 assert.equal(db.prepare('SELECT version FROM pinoria_character_loadouts').get().version,3);
 db.close();
});