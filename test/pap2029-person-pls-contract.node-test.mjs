// PAP-2029: SQLite contract rehearsal, not a live producer or migration.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

const candidate=readFileSync(new URL('../ops/pap2029-person-pls-contract-candidate.sql',import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE persons(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY); INSERT INTO persons VALUES('p1'),('p2'); INSERT INTO centers VALUES('c1'),('c2');");
 db.exec(candidate);
 const append=db.prepare('INSERT INTO candidate_person_pls_events(id,person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)');
 const add=(id,kind,delta,{person='p1',center='c1',source=id,reversal=null}={})=>append.run(id,person,center,'synthetic-actor',kind,source,delta,reversal,'2026-11-28T08:21:00Z');
 const balance=(person='p1')=>db.prepare('SELECT balance FROM candidate_person_pls_balances WHERE person_id=?').get(person)?.balance;
 return {db,add,balance};
}
test('Person receives independent awards without Student or Self; all spends use the same balance',()=>{
 const {db,add,balance}=fixture();
 try{
  add('t','TOPPI_PRACTICE',60,{center:null});add('s','STAFF_TRAINING',40);
  add('q','QUICK_CHOICE',-70);assert.equal(balance(),30);
  assert.throws(()=>add('w','WISH_DRAW',-31),/PERSON_PLS_BALANCE_OUT_OF_RANGE/);
  add('w','WISH_DRAW',-30);assert.equal(balance(),0);assert.equal(balance('p2'),0);
  assert.throws(()=>add('p2w','WISH_DRAW',-1,{person:'p2'}),/PERSON_PLS_BALANCE_OUT_OF_RANGE/);
 }finally{db.close()}
});
test('full Wish refund must match exact debit Person, Center and amount; no second reversal',()=>{
 const {db,add,balance}=fixture();
 try{
  add('earn','TOPPI_PRACTICE',100);add('draw','WISH_DRAW',-40);
  assert.throws(()=>add('bad1','WISH_REFUND',40,{person:'p2',reversal:'draw'}),/PERSON_PLS_REFUND_MISMATCH/);
  assert.throws(()=>add('bad2','WISH_REFUND',40,{center:'c2',reversal:'draw'}),/PERSON_PLS_REFUND_MISMATCH/);
  assert.throws(()=>add('bad3','WISH_REFUND',39,{reversal:'draw'}),/PERSON_PLS_REFUND_MISMATCH/);
  add('refund','WISH_REFUND',40,{reversal:'draw'});assert.equal(balance(),100);
  assert.throws(()=>add('refund2','WISH_REFUND',40,{reversal:'draw'}),/UNIQUE/);
 }finally{db.close()}
});
test('duplicate source and history mutation are rejected, including changed Person',()=>{
 const {db,add,balance}=fixture();
 try{
  add('a','TOPPI_PRACTICE',25,{source:'receipt'});
  assert.throws(()=>add('b','TOPPI_PRACTICE',25,{source:'receipt',person:'p2'}),/UNIQUE/);
  assert.throws(()=>db.exec("UPDATE candidate_person_pls_events SET delta=100 WHERE id='a'"),/PERSON_PLS_IMMUTABLE/);
  assert.throws(()=>db.exec("DELETE FROM candidate_person_pls_events WHERE id='a'"),/PERSON_PLS_IMMUTABLE/);
  assert.equal(balance(),25);assert.equal(balance('p2'),0);
 }finally{db.close()}
});
test('failed second spend rolls back entire caller transaction; no debit survives',()=>{
 const {db,add,balance}=fixture();
 try{
  add('earn','TOPPI_PRACTICE',100);
  db.exec('BEGIN IMMEDIATE');
  try{add('q','QUICK_CHOICE',-80);add('w','WISH_DRAW',-30);assert.fail('expected guard');}
  catch(error){db.exec('ROLLBACK');assert.match(String(error),/PERSON_PLS_BALANCE_OUT_OF_RANGE/);}
  assert.equal(balance(),100);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE source_kind IN ('QUICK_CHOICE','WISH_DRAW')").get().n,0);
 }finally{db.close()}
});
test('safe integer balance guard and invalid source signs',()=>{
 const {db,add,balance}=fixture();
 try{
  add('max','TOPPI_PRACTICE',Number.MAX_SAFE_INTEGER);
  assert.throws(()=>add('overflow','STAFF_TRAINING',1),/PERSON_PLS_BALANCE_OUT_OF_RANGE/);
  assert.throws(()=>add('wrong-sign','WISH_DRAW',1,{person:'p2'}),/CHECK/);
  assert.equal(balance(),Number.MAX_SAFE_INTEGER);
 }finally{db.close()}
});
test('conflict strategies cannot overwrite or silently ignore immutable history',()=>{
 const {db,add,balance}=fixture();
 try{
  db.exec('PRAGMA recursive_triggers=OFF');
  add('earn','TOPPI_PRACTICE',100);
  for(const mode of ['REPLACE','IGNORE']){
   const put=db.prepare("INSERT OR "+mode+" INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)");
   assert.throws(()=>put.run('earn','p2','c1','actor','TOPPI_PRACTICE','different',50,null,'02'),/UNIQUE_SOURCE/);
   assert.throws(()=>put.run('different','p2','c1','actor','TOPPI_PRACTICE','earn',50,null,'02'),/UNIQUE_SOURCE/);
  }
  assert.equal(balance(),100);assert.equal(balance('p2'),0);
 }finally{db.close()}
});
test('Founder C permits only an exact Staff Training reversal below zero; ordinary spending stays blocked',()=>{
 const {db,add,balance}=fixture();
 try{
  add('award','STAFF_TRAINING',40,{source:'complete-event'});
  add('spend','QUICK_CHOICE',-40);
  assert.throws(()=>add('wrong-person','STAFF_TRAINING_REVERSAL',-40,{person:'p2',source:'reopen-person',reversal:'award'}),/PERSON_PLS_STAFF_TRAINING_REVERSAL_MISMATCH/);
  assert.throws(()=>add('wrong-center','STAFF_TRAINING_REVERSAL',-40,{center:'c2',source:'reopen-center',reversal:'award'}),/PERSON_PLS_STAFF_TRAINING_REVERSAL_MISMATCH/);
  assert.throws(()=>add('wrong-amount','STAFF_TRAINING_REVERSAL',-39,{source:'reopen-amount',reversal:'award'}),/PERSON_PLS_STAFF_TRAINING_REVERSAL_MISMATCH/);
  assert.equal(balance(),0);
  add('reversal','STAFF_TRAINING_REVERSAL',-40,{source:'reopen-event',reversal:'award'});
  assert.equal(balance(),-40);
  assert.throws(()=>add('ordinary-after-reopen','QUICK_CHOICE',-1),/PERSON_PLS_BALANCE_OUT_OF_RANGE/);
  assert.throws(()=>add('duplicate-reversal','STAFF_TRAINING_REVERSAL',-40,{source:'reopen-again',reversal:'award'}),/UNIQUE/);
  add('recovery-award','STAFF_TRAINING',40,{source:'later-credit'});
  assert.equal(balance(),0);
 }finally{db.close()}
});

test('legitimate partial credits and exact Wish refunds reduce debt; ordinary spend remains denied',()=>{
 const {db,add,balance}=fixture();
 try{
  add('award','STAFF_TRAINING',100);
  add('draw','WISH_DRAW',-20);
  add('spend','QUICK_CHOICE',-80);
  add('reverse','STAFF_TRAINING_REVERSAL',-100,{reversal:'award'});
  assert.equal(balance(),-100);
  add('partial-credit','TOPPI_PRACTICE',30);
  assert.equal(balance(),-70);
  add('exact-refund','WISH_REFUND',20,{reversal:'draw'});
  assert.equal(balance(),-50);
  assert.throws(()=>add('overspend','WISH_DRAW',-1),/PERSON_PLS_BALANCE_OUT_OF_RANGE/);
  assert.throws(()=>add('ordinary','QUICK_CHOICE',-1),/PERSON_PLS_BALANCE_OUT_OF_RANGE/);
  add('recovery','STAFF_TRAINING',50);
  assert.equal(balance(),0);
 }finally{db.close()}
});
