// PAP-2029: real SQLite execution of the D1 prepared-statement candidate.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareCandidateWishPersonSource} from '../src/modules/wish/application/person-pls-wish-source-candidate.ts';
const sql=readFileSync(new URL('../ops/pap2029-person-pls-contract-candidate.sql',import.meta.url),'utf8');
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE persons(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT);
 CREATE TABLE person_student_profile_explicit_links(student_profile_id TEXT,person_id TEXT);
 CREATE TABLE pinoria_selfs(id TEXT,person_id TEXT);
 CREATE TABLE pinoria_wish_pls_debits(id TEXT,student_profile_id TEXT,actor_user_id TEXT,unit_cost INTEGER,draw_count INTEGER,created_at TEXT);
 CREATE TABLE pinoria_pls_wish_settlements(debit_id TEXT,student_profile_id TEXT,self_id TEXT,center_id TEXT);
 CREATE TABLE pinoria_pls_wish_settlement_commits(debit_id TEXT);
 CREATE TABLE pinoria_wish_pls_refunds(debit_id TEXT,actor_user_id TEXT,created_at TEXT);
 CREATE TABLE pinoria_pls_wish_reversal_commits(debit_id TEXT);
 INSERT INTO persons VALUES('${id(1)}'),('${id(2)}'); INSERT INTO centers VALUES('${id(3)}'),('${id(4)}');
 INSERT INTO person_student_profile_explicit_links VALUES('${id(5)}','${id(1)}');
 INSERT INTO pinoria_selfs VALUES('${id(6)}','${id(1)}');`);
 db.exec(sql);
 db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,NULL,?,'TOPPI_PRACTICE',?,100,NULL,'01')").run(id(7),id(1),id(8),id(9));
 const context={environment:'development',requestId:id(10),actor:{actorType:'user',actorId:id(8),subject:'fixture'}};
 const input={eventId:id(11),debitId:id(12),personId:id(1),centerId:id(3),kind:'WISH_DRAW'};
 const d1={prepare:statement=>({bind:(...args)=>({run:()=>db.prepare(statement).run(...args)})})};
 const append=(overrides={},ctx=context)=>prepareCandidateWishPersonSource(d1,ctx,{...input,...overrides}).run();
 const source=()=>{db.exec(`INSERT INTO pinoria_wish_pls_debits VALUES('${id(12)}','${id(5)}','${id(8)}',10,3,'02');
 INSERT INTO pinoria_pls_wish_settlements VALUES('${id(12)}','${id(5)}','${id(6)}','${id(3)}');
 INSERT INTO pinoria_pls_wish_settlement_commits VALUES('${id(12)}');`);};
 const balance=()=>db.prepare('SELECT balance FROM candidate_person_pls_balances WHERE person_id=?').get(id(1)).balance;
 return {db,context,append,source,balance};
}
test('producer draw and refund derive source amount, actor and scope in the caller transaction',()=>{
 const {db,append,source,balance}=fixture();
 try{
  db.exec('BEGIN');source();append();db.exec('COMMIT');assert.equal(balance(),70);
  assert.throws(()=>append({eventId:id(13)}),/UNIQUE/);
  db.exec(`BEGIN; INSERT INTO pinoria_wish_pls_refunds VALUES('${id(12)}','${id(8)}','03');
   INSERT INTO pinoria_pls_wish_reversal_commits VALUES('${id(12)}');`);
  append({kind:'WISH_REFUND',eventId:id(14)});db.exec('COMMIT');assert.equal(balance(),100);
  const row=db.prepare("SELECT * FROM candidate_person_pls_events WHERE source_kind='WISH_REFUND'").get();
  assert.equal(row.reversal_of,id(11));assert.equal(row.source_id,id(12));assert.equal(row.delta,30);
 }finally{db.close()}
});
test('missing or mismatched source fails closed and rolls back original source writes',()=>{
 const {db,append,source,balance,context}=fixture();
 try{
  assert.throws(()=>append(),/NOT NULL/);
  db.exec('BEGIN');source();
  assert.throws(()=>append({centerId:id(4)}),/NOT NULL/);db.exec('ROLLBACK');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_wish_pls_debits').get().n,0);
  assert.equal(balance(),100);
  source();
  assert.throws(()=>append({personId:id(2)}),/NOT NULL/);
  assert.throws(()=>append({}, {...context,actor:{...context.actor,actorId:id(99)}}),/NOT NULL/);
  assert.throws(()=>append({}, {...context,actor:{...context.actor,support:{mode:'VIEW'}}}),/SOURCE_INVALID/);
  db.prepare('INSERT INTO person_student_profile_links VALUES(?,?)').run(id(5),id(2));
  assert.throws(()=>append(),/NOT NULL/);
  assert.equal(balance(),100);
 }finally{db.close()}
});
