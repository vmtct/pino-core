import {wishMigrationSection} from './pap2029-wish-migration-sections.mjs';
// PAP-2029 / PNR-WISH. Uses the existing Shop migration and synthetic fixture. Candidate only.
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

const candidate=wishMigrationSection('pap2029-pls-balance-candidate.sql');
const ready=()=>{const db=fixture();db.exec('PRAGMA foreign_keys=ON');db.exec(candidate);return db;};
const balance=(db,learner='learner')=>db.prepare('SELECT balance FROM pinoria_pls_balances WHERE student_profile_id=?').get(learner).balance;
const draw=(db,id,cost=30,count=1)=>db.prepare('INSERT INTO pinoria_wish_pls_debits VALUES(?,?,?,?,?,?,?,?)').run(id,'learner','staff',cost,count,id.padEnd(64,'a'),id.padEnd(64,'b'),'now');
const refund=(db,id,key='refund')=>db.prepare('INSERT INTO pinoria_wish_pls_refunds VALUES(?,?,?,?,?,?)').run(id,'staff','test reversal',key.padEnd(64,'a'),key.padEnd(64,'b'),'now');
test('Wish then Shop cannot double spend',()=>{const db=ready();draw(db,'d',30);assert.equal(balance(db),70);assert.throws(()=>insert(db,'p','v1','o1'),/PINORIA_SHOP_INSUFFICIENT_PLS/);assert.equal(balance(db),70);db.close();});
test('Shop then Wish cannot double spend',()=>{const db=ready();insert(db,'p','v1','o1');assert.equal(balance(db),20);assert.throws(()=>draw(db,'d',30),/PINORIA_WISH_INSUFFICIENT_PLS/);assert.equal(balance(db),20);db.close();});
test('full batch debit exact, second batch refused, refund exact and immutable',()=>{const db=ready();draw(db,'d',10,10);assert.equal(balance(db),0);assert.throws(()=>draw(db,'d2',1),/PINORIA_WISH_INSUFFICIENT_PLS/);refund(db,'d');assert.equal(balance(db),100);assert.throws(()=>refund(db,'d','other'),/UNIQUE constraint failed/);assert.throws(()=>refund(db,'missing','other2'),/PINORIA_WISH_DEBIT_NOT_FOUND/);assert.throws(()=>db.exec('DELETE FROM pinoria_wish_pls_refunds'),/IMMUTABLE/);assert.throws(()=>db.exec('UPDATE pinoria_wish_pls_debits SET unit_cost=1'),/IMMUTABLE/);assert.equal(balance(db),100);db.close();});
test('rollback restores balance; separate learner unchanged; gross earn facts preserved',()=>{const db=ready();db.exec("INSERT INTO student_profiles VALUES('other','ACTIVE'); INSERT INTO command_receipts VALUES('pinoria.pls.toppi_practice.v1','other','{\"amount\":50}')");db.exec('BEGIN IMMEDIATE');draw(db,'d',40);assert.equal(balance(db),60);db.exec('ROLLBACK');assert.equal(balance(db),100);assert.equal(balance(db,'other'),50);assert.equal(db.prepare("SELECT json_extract(result_json,'$.amount') n FROM command_receipts WHERE subject_id='learner'").get().n,100);db.close();});
test('migration preserves existing Shop receipt and balance',()=>{const db=fixture();insert(db,'p','v1','o1');db.exec('PRAGMA foreign_keys=ON');db.exec(candidate);assert.equal(balance(db),20);assert.equal(db.prepare('SELECT count(*) n FROM pinoria_shop_purchases').get().n,1);assert.throws(()=>draw(db,'d',21),/PINORIA_WISH_INSUFFICIENT_PLS/);db.close();});
