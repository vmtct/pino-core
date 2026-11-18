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

// PAP-2029 target SQL candidate, synthetic parent rows only.
const configSql=wishMigrationSection('pap2029-wish-version-pity-candidate.sql');
const ready=()=>{const db=fixture();db.exec("PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY); INSERT INTO centers VALUES('C'),('D');");db.exec(wishMigrationSection('pap2029-pls-balance-candidate.sql'));db.exec(configSql);return db;};
const policy=(db,id,center,n)=>db.prepare("INSERT INTO pinoria_pls_wish_policy_revisions VALUES(?,?,?,'Policy',100,'{}','staff','now')").run(id,center,n);
const banner=(db,id,center,n,family='F')=>db.prepare("INSERT INTO pinoria_pls_wish_banner_revisions VALUES(?,'B',?,?,?,'Banner','2026-11-01','2026-12-01','[{}]','staff','now')").run(id,center,family,n);
const debit=(db,id)=>db.prepare("INSERT INTO pinoria_wish_pls_debits VALUES(?,'learner','staff',10,1,?,?,'now')").run(id,id.padEnd(64,'a'),id.padEnd(64,'b'));
const refund=(db,id)=>db.prepare("INSERT INTO pinoria_wish_pls_refunds VALUES(?,'staff','reason',?,?,'now')").run(id,id.padEnd(64,'c'),id.padEnd(64,'d'));
const pity=(db,rev,id,action,b,a,center='C',family='F')=>db.prepare("INSERT INTO pinoria_pls_wish_pity_transitions VALUES('learner',?,?,?,?,?,?,?,?,?,?,?)").run(center,family,rev,id,action,b,b,0,a,a,0);
test('versioned policy Center scope, immutable revisions, stale pointer and no global fallback',()=>{const db=ready();policy(db,'P1','C',1);policy(db,'PD','D',1);db.exec("INSERT INTO pinoria_pls_wish_active_policy VALUES('C','P1',1,1)");policy(db,'P2','C',2);assert.equal(db.prepare("SELECT * FROM pinoria_pls_wish_active_policy WHERE center_id='D'").get(),undefined);assert.throws(()=>db.exec("INSERT INTO pinoria_pls_wish_active_policy VALUES('D','P1',1,1)"),/STALE|FOREIGN KEY/);assert.throws(()=>db.exec("UPDATE pinoria_pls_wish_active_policy SET revision_id='P2'"),/STALE/);db.exec("UPDATE pinoria_pls_wish_active_policy SET revision_id='P2',version=2");assert.throws(()=>db.exec("UPDATE pinoria_pls_wish_active_policy SET revision_id='P1',version=3"),/STALE/);assert.throws(()=>db.exec("UPDATE pinoria_pls_wish_policy_revisions SET unit_cost=1"),/IMMUTABLE/);db.close();});
test('banner independent of policy, preserves immutable snapshot across proposed scope revision',()=>{const db=ready();banner(db,'B1',null,1);db.exec("INSERT INTO pinoria_pls_wish_active_banner VALUES('B','B1',1,1)");banner(db,'B2','C',2);db.exec("UPDATE pinoria_pls_wish_active_banner SET revision_id='B2',version=2");assert.equal(db.prepare("SELECT center_id FROM pinoria_pls_wish_banner_revisions WHERE id='B1'").get().center_id,null);assert.equal(db.prepare("SELECT count(*) n FROM pinoria_pls_wish_active_policy").get().n,0);assert.throws(()=>db.exec("UPDATE pinoria_pls_wish_active_banner SET revision_id='B1',version=3"),/STALE/);assert.throws(()=>db.exec("DELETE FROM pinoria_pls_wish_banner_revisions"),/IMMUTABLE/);db.close();});
test('pity ledger rejects stale transition and isolates Center/family',()=>{const db=ready();debit(db,'d1');pity(db,1,'d1','DRAW',0,1);debit(db,'d2');assert.throws(()=>pity(db,1,'d2','DRAW',0,1),/STALE/);assert.throws(()=>pity(db,2,'d2','DRAW',0,1),/STALE/);pity(db,1,'d2','DRAW',0,1,'D');debit(db,'d3');pity(db,1,'d3','DRAW',0,1,'C','G');assert.throws(()=>db.exec("DELETE FROM pinoria_pls_wish_pity_transitions"),/IMMUTABLE/);db.close();});
test('latest-only strict reversal restores prior state and rejects stale or forged reversal, atomic rollback',()=>{const db=ready();debit(db,'d1');pity(db,1,'d1','DRAW',0,1);debit(db,'d2');pity(db,2,'d2','DRAW',1,2);db.exec('BEGIN IMMEDIATE');refund(db,'d1');assert.throws(()=>pity(db,3,'d1','REVERSE',2,0),/DEPENDENCY/);db.exec('ROLLBACK');assert.equal(db.prepare("SELECT count(*) n FROM pinoria_wish_pls_refunds").get().n,0);db.exec('BEGIN IMMEDIATE');refund(db,'d2');assert.throws(()=>pity(db,3,'d2','REVERSE',2,0),/DEPENDENCY/);pity(db,3,'d2','REVERSE',2,1);db.exec('COMMIT');assert.throws(()=>pity(db,4,'d2','REVERSE',1,1),/DEPENDENCY/);assert.equal(db.prepare("SELECT after5 FROM pinoria_pls_wish_pity_transitions ORDER BY revision DESC LIMIT 1").get().after5,1);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);db.close();});

test('retirement retains last revision and requires newer revision to reactivate',()=>{const db=ready();policy(db,'P1','C',1);db.exec("INSERT INTO pinoria_pls_wish_active_policy VALUES('C','P1',1,1)");db.exec("UPDATE pinoria_pls_wish_active_policy SET active=0,version=2");assert.throws(()=>db.exec("UPDATE pinoria_pls_wish_active_policy SET active=1,version=3"),/STALE/);policy(db,'P2','C',2);db.exec("UPDATE pinoria_pls_wish_active_policy SET revision_id='P2',active=1,version=3");assert.equal(db.prepare("SELECT revision_id FROM pinoria_pls_wish_active_policy").get().revision_id,'P2');banner(db,'B1',null,1);db.exec("INSERT INTO pinoria_pls_wish_active_banner VALUES('B','B1',1,1)");db.exec("UPDATE pinoria_pls_wish_active_banner SET active=0,version=2");assert.throws(()=>db.exec("UPDATE pinoria_pls_wish_active_banner SET active=1,version=3"),/STALE/);banner(db,'B2',null,2);db.exec("UPDATE pinoria_pls_wish_active_banner SET revision_id='B2',active=1,version=3");db.close();});
