import {wishMigrationSection} from './pap2029-wish-migration-sections.mjs';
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

// Synthetic schema-level composition rehearsal. NOT authenticated Core or deployed D1.
const sql=wishMigrationSection;
const ready=()=>{const db=fixture();db.exec(`PRAGMA foreign_keys=ON;
 ALTER TABLE student_visits ADD COLUMN center_id TEXT; ALTER TABLE student_visits ADD COLUMN checked_in_at TEXT; UPDATE student_visits SET center_id='C',checked_in_at='now';
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT);
 CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT,version INTEGER,updated_at TEXT);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
 CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,revision INTEGER,status TEXT,item_type TEXT);
 CREATE TABLE pinoria_item_revisions(item_id TEXT,revision INTEGER,PRIMARY KEY(item_id,revision));
 INSERT INTO centers VALUES('C','active'),('D','active');
 INSERT INTO person_student_profile_links VALUES('learner','person');
 INSERT INTO pinoria_selfs VALUES('self','person','ACTIVE',1,'now');
 INSERT INTO student_center_affiliations VALUES('learner','C');
 INSERT INTO pinoria_items VALUES('item',1,'PUBLISHED','WEARABLE');
 INSERT INTO pinoria_item_revisions VALUES('item',1);`);
 db.exec(readFileSync(new URL('../migrations/0162_pinoria_self_item_ownership.sql',import.meta.url),'utf8').replaceAll("'BO_MANUAL','STARTER_SET','SYSTEM'","'BO_MANUAL','STARTER_SET','SYSTEM','WISH_DRAW'"));
 db.exec(sql('pap2029-pls-balance-candidate.sql'));db.exec(sql('pap2029-wish-version-pity-candidate.sql'));db.exec(sql('pap2029-wish-settlement-candidate.sql'));
 db.exec(`INSERT INTO pinoria_pls_wish_policy_revisions VALUES('P','C',1,'Policy',10,'{}','staff','now');
 INSERT INTO pinoria_pls_wish_active_policy VALUES('C','P',1,1);
 INSERT INTO pinoria_pls_wish_banner_revisions VALUES('B','banner',NULL,'F',1,'Banner','2026-11-01','2026-12-01','[{"itemId":"item","revision":1,"rarity":3}]','staff','now');
 INSERT INTO pinoria_pls_wish_active_banner VALUES('banner','B',1,1);`);
 return db;};
const now='2026-11-17T00:00:00Z',event='019a0000-0000-7000-8000-000000000001';
const begin=(db,id='d',count=2,center='C')=>{db.prepare("INSERT INTO pinoria_wish_pls_debits VALUES(?,'learner','staff',10,?,?,?,?)").run(id,count,id.padEnd(64,'a'),id.padEnd(64,'b'),now);
db.prepare("INSERT INTO pinoria_pls_wish_settlements VALUES(?,'learner','self',?,'F','P','B',1,0,100,?,?,'visit')").run(id,center,100-10*count,now);};
const grant=db=>{db.prepare("INSERT INTO pinoria_self_item_ownership VALUES('self','item','ACTIVE',1,'WISH_DRAW','staff','wish',?,NULL,?)").run(now,now);
db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,'self','item',1,'GRANT','WISH_DRAW','staff','wish','d',?)").run(event,now);};
const outcome=(db,n,dupe)=>db.prepare("INSERT INTO pinoria_pls_wish_outcomes VALUES('d',?,'item',1,3,?,?,?, ?,0,?, ?,0)").run(n,dupe,dupe?null:event,n-1,n-1,n,n);
const finish=db=>{db.exec("UPDATE pinoria_selfs SET version=2 WHERE id='self' AND version=1; INSERT INTO pinoria_pls_wish_pity_transitions VALUES('learner','C','F',1,'d','DRAW',0,0,0,2,2,0); INSERT INTO pinoria_pls_wish_settlement_commits VALUES('d');");};
const txn=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{fn();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}};
const n=(db,table)=>db.prepare('SELECT count(*) n FROM '+table).get().n;
test('single transaction commits debit, exact grant, two ordered outcomes and pity',()=>{const db=ready();txn(db,()=>{begin(db);grant(db);outcome(db,1,0);outcome(db,2,1);finish(db);});assert.equal(n(db,'pinoria_pls_wish_outcomes'),2);assert.equal(n(db,'pinoria_self_item_ownership_events'),1);assert.equal(n(db,'pinoria_pls_wish_settlement_commits'),1);assert.equal(db.prepare('SELECT balance FROM pinoria_pls_balances').get().balance,80);assert.throws(()=>outcome(db,3,1),/CLOSED/);assert.throws(()=>db.exec('DELETE FROM pinoria_pls_wish_outcomes'),/IMMUTABLE/);db.close();});
test('missing ordered outcome fails final assertion and rolls back all effects',()=>{const db=ready();assert.throws(()=>txn(db,()=>{begin(db);grant(db);outcome(db,1,0);finish(db);}),/INCOMPLETE/);for(const table of ['pinoria_wish_pls_debits','pinoria_pls_wish_settlements','pinoria_self_item_ownership','pinoria_self_item_ownership_events','pinoria_pls_wish_outcomes','pinoria_pls_wish_pity_transitions'])assert.equal(n(db,table),0,table);assert.equal(db.prepare('SELECT version FROM pinoria_selfs').get().version,1);db.close();});
test('wrong center, stale Item, stale Self, forged grant and out-of-order fail atomically',()=>{const db=ready();assert.throws(()=>txn(db,()=>begin(db,'d',2,'D')),/SCOPE/);db.exec("UPDATE pinoria_selfs SET version=2");assert.throws(()=>txn(db,()=>begin(db)),/SCOPE/);db.exec("UPDATE pinoria_selfs SET version=1");assert.throws(()=>txn(db,()=>{begin(db);grant(db);outcome(db,2,0);}),/ORDER/);assert.throws(()=>txn(db,()=>{begin(db);grant(db);db.exec("UPDATE pinoria_items SET revision=2");outcome(db,1,0);}),/ITEM_STALE/);assert.throws(()=>txn(db,()=>{begin(db);grant(db);db.prepare("INSERT INTO pinoria_pls_wish_outcomes VALUES('d',1,'item',1,3,0,?,0,0,0,1,1,0)").run('wrong');}),/GRANT/);assert.equal(n(db,'pinoria_wish_pls_debits'),0);db.close();});

test('new grant cannot be mislabeled duplicate or hidden from committed outcomes',()=>{const db=ready();assert.throws(()=>txn(db,()=>{begin(db);grant(db);outcome(db,1,1);}),/DUPLICATE_MISMATCH/);assert.equal(n(db,'pinoria_self_item_ownership'),0);db.close();});

const reverseReady=()=>{const db=ready();db.exec("CREATE TABLE pinoria_self_loadout_slots(self_id TEXT,item_id TEXT); CREATE TABLE pinoria_self_active_sets(self_id TEXT,members_json TEXT);");db.exec(sql('pap2029-wish-reversal-candidate.sql'));txn(db,()=>{begin(db);grant(db);outcome(db,1,0);outcome(db,2,1);finish(db);});return db;};
const reverseHeader=db=>db.prepare("INSERT INTO pinoria_pls_wish_reversals VALUES('d',2,1,'staff','reason',?,?,?)").run('r'.repeat(64),'s'.repeat(64),now);
const reverseRefund=db=>db.prepare("INSERT INTO pinoria_wish_pls_refunds VALUES('d','staff','reason',?,?,?)").run('r'.repeat(64),'s'.repeat(64),now);
const revoke=db=>{db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=2,revoked_at=?,last_reason='reason',updated_at=? WHERE self_id='self' AND item_id='item' AND revision=1").run(now,now);db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,'self','item',2,'REVOKE','WISH_DRAW','staff','reason','reverse:d',?)").run('019a0000-0000-7000-8000-000000000002',now);};
const reverseFinish=db=>db.exec("UPDATE pinoria_selfs SET version=3 WHERE id='self' AND version=2; INSERT INTO pinoria_pls_wish_pity_transitions VALUES('learner','C','F',2,'d','REVERSE',2,2,0,0,0,0); INSERT INTO pinoria_pls_wish_reversal_commits VALUES('d');");
test('strict reversal restores exact PLS/pity and revokes one attributable grant',()=>{const db=reverseReady();assert.throws(()=>reverseRefund(db),/REVERSAL_REQUIRED/);txn(db,()=>{reverseHeader(db);revoke(db);reverseRefund(db);reverseFinish(db);});assert.equal(db.prepare('SELECT balance FROM pinoria_pls_balances').get().balance,100);assert.equal(db.prepare('SELECT status FROM pinoria_self_item_ownership').get().status,'REVOKED');assert.equal(n(db,'pinoria_pls_wish_outcomes'),2);assert.equal(n(db,'pinoria_pls_wish_reversal_commits'),1);assert.throws(()=>reverseRefund(db),/UNIQUE constraint/);db.close();});
test('missing grant revoke rolls back refund, pity and version',()=>{const db=reverseReady();assert.throws(()=>txn(db,()=>{reverseHeader(db);reverseRefund(db);reverseFinish(db);}),/GRANT_INCOMPLETE/);assert.equal(db.prepare('SELECT balance FROM pinoria_pls_balances').get().balance,80);assert.equal(db.prepare('SELECT version FROM pinoria_selfs').get().version,2);assert.equal(n(db,'pinoria_wish_pls_refunds'),0);assert.equal(n(db,'pinoria_pls_wish_reversals'),0);db.close();});
test('loadout and active-set dependencies block reversal before mutation',()=>{const db=reverseReady();db.exec("INSERT INTO pinoria_self_loadout_slots VALUES('self','item')");assert.throws(()=>reverseHeader(db),/LOADOUT_DEPENDENCY/);db.exec("DELETE FROM pinoria_self_loadout_slots; INSERT INTO pinoria_self_active_sets VALUES('self','[{\"itemId\":\"item\"}]')");assert.throws(()=>reverseHeader(db),/LOADOUT_DEPENDENCY/);assert.equal(n(db,'pinoria_wish_pls_refunds'),0);db.close();});
