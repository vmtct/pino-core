// PAP-2029: exact legacy column-shaped local fixture; no production or D1 writes.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const query=readFileSync(new URL('../ops/pap2029-person-pls-source-projection.sql',import.meta.url),'utf8');
test('preserves every source, signed net, original provenance, and explicit unresolved states',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`
   CREATE TABLE persons(id TEXT);
   CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT);
   CREATE TABLE person_student_profile_explicit_links(student_profile_id TEXT,person_id TEXT);
   CREATE TABLE command_receipts(id TEXT,subject_id TEXT,command_scope TEXT,result_json TEXT,completed_at TEXT);
   CREATE TABLE pinoria_shop_purchases(id TEXT,student_profile_id TEXT,price_pls INTEGER,actor_user_id TEXT,purchased_at TEXT);
   CREATE TABLE pinoria_wish_pls_debits(id TEXT,student_profile_id TEXT,unit_cost INTEGER,draw_count INTEGER,actor_user_id TEXT,created_at TEXT);
   CREATE TABLE pinoria_wish_pls_refunds(debit_id TEXT,actor_user_id TEXT,created_at TEXT);
   CREATE TABLE pinoria_pls_wish_settlements(debit_id TEXT,student_profile_id TEXT,center_id TEXT);
   CREATE TABLE pinoria_pls_wish_settlement_commits(debit_id TEXT);
   CREATE TABLE pinoria_pls_wish_reversal_commits(debit_id TEXT);
   INSERT INTO persons VALUES('p1'),('p2');
   INSERT INTO person_student_profile_links VALUES('s1','p1'),('amb','p1');
   INSERT INTO person_student_profile_explicit_links VALUES('s2','p2'),('amb','p2');
   INSERT INTO command_receipts VALUES
   ('earn','s1','pinoria.pls.toppi_practice.v1','{"amount":100.0,"sourceReceiptId":"external-1"}','01'),
   ('missing','missing','pinoria.pls.toppi_practice.v1','{"amount":30,"sourceReceiptId":"external-2"}','02'),
   ('ambiguous','amb','pinoria.pls.toppi_practice.v1','{"amount":30,"sourceReceiptId":"external-3"}','03'),
   ('invalid','s2','pinoria.pls.toppi_practice.v1','{"amount":"20","sourceReceiptId":"external-4"}','04'),
   ('unrelated','s1','other','{"amount":200}','05');
   INSERT INTO pinoria_shop_purchases VALUES('shop','s1',20,'actor-shop','06');
   INSERT INTO pinoria_wish_pls_debits VALUES('draw','s1',10,3,'actor-draw','07'),('pending','s2',5,1,'actor-pending','08');
   INSERT INTO pinoria_pls_wish_settlements VALUES('draw','s1','center');
   INSERT INTO pinoria_pls_wish_settlement_commits VALUES('draw');
   INSERT INTO pinoria_wish_pls_refunds VALUES('draw','actor-refund','09'),('pending','actor-pending','10');
   INSERT INTO pinoria_pls_wish_reversal_commits VALUES('draw');
  `);
  db.prepare("INSERT INTO command_receipts VALUES(?,?,?,?,?)").run('fraction','s2','pinoria.pls.toppi_practice.v1',JSON.stringify({amount:20.5,sourceReceiptId:'external-f'}),'05');
  const rows=db.prepare(query).all();
  assert.equal(rows.length,10);
  const by=(kind,id)=>rows.find(x=>x.source_kind===kind&&x.source_id===id);
  const earn=by('TOPPI_PRACTICE','earn');
  assert.equal(earn.person_id,'p1');assert.equal(earn.external_receipt,'external-1');
  assert.equal(earn.actor_id,null);assert.equal(earn.center_id,null);assert.equal(earn.source_status,'PROVENANCE_INCOMPLETE');
  assert.equal(by('TOPPI_PRACTICE','missing').source_status,'PERSON_LINK_UNRESOLVED');
  assert.equal(by('TOPPI_PRACTICE','ambiguous').person_id,null);
  assert.equal(by('TOPPI_PRACTICE','ambiguous').link_count,2);
  assert.equal(by('TOPPI_PRACTICE','invalid').source_status,'INVALID_SOURCE');
  assert.equal(by('TOPPI_PRACTICE','fraction').source_status,'INVALID_SOURCE');
  assert.equal(by('QUICK_CHOICE','shop').delta,-20);assert.equal(by('QUICK_CHOICE','shop').center_id,null);
  assert.equal(by('WISH_DRAW','draw').delta,-30);assert.equal(by('WISH_DRAW','draw').source_status,'SOURCE_RESOLVED');
  const refund=by('WISH_REFUND','draw');
  assert.equal(refund.reversal_of,'draw');assert.equal(refund.delta,30);assert.equal(refund.actor_id,'actor-refund');assert.equal(refund.center_id,'center');
  assert.equal(by('WISH_DRAW','pending').source_status,'UNCOMMITTED');
  assert.equal(by('WISH_REFUND','pending').source_status,'UNCOMMITTED');
  assert.equal(rows.filter(x=>x.person_id==='p1'&&x.committed===1).reduce((n,x)=>n+x.delta,0),80);
 }finally{db.close()}
});
