// PAP-2029: source-shaped SQLite fixture, not live producer or RPC.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareCandidateStudentPlsSource} from '../src/modules/wish/application/person-pls-student-source-candidate.ts';
const sql=readFileSync(new URL('../ops/pap2029-person-pls-contract-candidate.sql',import.meta.url),'utf8');
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE persons(id TEXT PRIMARY KEY);CREATE TABLE centers(id TEXT PRIMARY KEY);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT);
 CREATE TABLE person_student_profile_explicit_links(student_profile_id TEXT,person_id TEXT);
 CREATE TABLE command_receipts(id TEXT,subject_id TEXT,command_scope TEXT,result_json TEXT,completed_at TEXT);
 CREATE TABLE pinoria_shop_purchases(id TEXT,student_profile_id TEXT,actor_user_id TEXT,offer_id TEXT,variant_id TEXT,price_pls INTEGER,purchased_at TEXT);
 CREATE TABLE audit_events(id TEXT,request_id TEXT,environment TEXT,action TEXT,actor_type TEXT,actor_id TEXT,outcome TEXT,subject_type TEXT,subject_id TEXT,occurred_at TEXT,payload_json TEXT);
 INSERT INTO persons VALUES('${id(1)}'),('${id(2)}');
 INSERT INTO person_student_profile_links VALUES('${id(3)}','${id(1)}');`);
 db.exec(sql);
 const d1={prepare:statement=>({bind:(...args)=>({run:()=>db.prepare(statement).run(...args)})})};
 const topCtx={environment:'development',requestId:id(4)};
 const shopCtx={environment:'development',requestId:id(5),actor:{actorType:'user',actorId:id(6),subject:'fixture'}};
 const top={kind:'TOPPI_PRACTICE',sourceId:id(7),auditId:id(8),eventId:id(9),personId:id(1)};
 const shop={kind:'QUICK_CHOICE',sourceId:id(10),auditId:id(11),eventId:id(12),personId:id(1)};
 const append=(ctx,input)=>prepareCandidateStudentPlsSource(d1,ctx,input).run();
 const earn=()=>db.prepare('INSERT INTO command_receipts VALUES(?,?,?,?,?)').run(top.sourceId,id(3),'pinoria.pls.toppi_practice.v1',JSON.stringify({ledgerId:top.sourceId,studentProfileId:id(3),rewardCode:'PLS',amount:100,sourceReceiptId:'ext',sourceLearnerRef:'learner',earnedAt:'01'}),'02');
 const earnAudit=()=>db.prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(top.auditId,topCtx.requestId,'development','PINORIA_PLS_EARNED','system',null,'succeeded','student_profile',id(3),'02',JSON.stringify({sourceSystem:'TOPPI',amount:100,sourceReceiptId:'ext',sourceLearnerRef:'learner',earnedAt:'01'}));
 const purchase=(price=40)=>{db.prepare('INSERT INTO pinoria_shop_purchases VALUES(?,?,?,?,?,?,?)').run(shop.sourceId,id(3),id(6),id(13),id(14),price,'03');db.prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(shop.auditId,shopCtx.requestId,'development','PINORIA_SHOP_PURCHASED','user',id(6),'succeeded','student_profile',id(3),'03',JSON.stringify({purchaseId:shop.sourceId,offerId:id(13),variantId:id(14),pricePls:price}));};
 const balance=()=>db.prepare('SELECT balance FROM candidate_person_pls_balances WHERE person_id=?').get(id(1)).balance;
 return {db,topCtx,shopCtx,top,shop,append,earn,earnAudit,purchase,balance};
}
test('Toppi system audit and Quick Choice direct actor settle on one Person balance',()=>{
 const {db,topCtx,shopCtx,top,shop,append,earn,earnAudit,purchase,balance}=fixture();
 try{
  db.exec('BEGIN');earn();earnAudit();db.exec("UPDATE command_receipts SET result_json=replace(result_json,'100','100.0')");append(topCtx,top);db.exec('COMMIT');assert.equal(balance(),100);
  db.exec('BEGIN');purchase();append(shopCtx,shop);db.exec('COMMIT');assert.equal(balance(),60);
  const rows=db.prepare('SELECT actor_ref,center_id FROM candidate_person_pls_events ORDER BY occurred_at').all();
  assert.equal(rows[0].actor_ref,'system');assert.equal(rows[1].actor_ref,id(6));assert.equal(rows[0].center_id,null);assert.equal(rows[1].center_id,null);
  assert.throws(()=>append(topCtx,{...top,eventId:id(15)}),/UNIQUE/);
 }finally{db.close()}
});
test('missing or mismatched audit, actor and Person cannot append; overspend rolls back source',()=>{
 const {db,topCtx,shopCtx,top,shop,append,earn,earnAudit,purchase,balance}=fixture();
 try{
  earn();assert.throws(()=>append(topCtx,top),/NOT NULL/);earnAudit();
  assert.throws(()=>append({...topCtx,requestId:id(16)},top),/NOT NULL/);
  assert.throws(()=>append(topCtx,{...top,personId:id(2)}),/NOT NULL/);
  append(topCtx,top);
  db.exec('BEGIN');purchase(101);
  assert.throws(()=>append({...shopCtx,actor:{...shopCtx.actor,actorId:id(99)}},shop),/NOT NULL/);
  assert.throws(()=>append(shopCtx,shop),/BALANCE_OUT_OF_RANGE/);db.exec('ROLLBACK');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pinoria_shop_purchases').get().n,0);assert.equal(balance(),100);
 }finally{db.close()}
});
test('fractional, string, boolean and out-of-range amounts fail closed',()=>{
 for(const raw of ['100.5','"100"','true','1001']){
  const {db,topCtx,top,append,earn,earnAudit,balance}=fixture();
  try{
   earn();earnAudit();
   db.prepare("UPDATE command_receipts SET result_json=replace(result_json,'100',?)").run(raw);
   db.prepare("UPDATE audit_events SET payload_json=replace(payload_json,'100',?)").run(raw);
   assert.throws(()=>append(topCtx,top),/NOT NULL/);assert.equal(balance(),0);
  }finally{db.close()}
 }
});
