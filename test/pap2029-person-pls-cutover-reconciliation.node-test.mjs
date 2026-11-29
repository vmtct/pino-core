// PAP-2029: local reconciliation fixture, not deployment or activation authority.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../ops/'+name,import.meta.url),'utf8');
const ledger=read('pap2029-person-pls-contract-candidate.sql');
const guard=read('pap2029-person-pls-cutover-reconciliation.sql');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE persons(id TEXT PRIMARY KEY);CREATE TABLE centers(id TEXT PRIMARY KEY);INSERT INTO persons VALUES('p1'),('p2');INSERT INTO centers VALUES('c1');");
 db.exec(ledger);
 // The source projection interface is synthetic; production provenance must be established separately.
 db.exec('CREATE TABLE candidate_legacy_pls_source_projection(source_kind TEXT,source_id TEXT,person_id TEXT,link_count INTEGER,actor_id TEXT,center_id TEXT,delta INTEGER,occurred_at TEXT,reversal_of TEXT,committed INTEGER,source_status TEXT)');
 const source=db.prepare('INSERT INTO candidate_legacy_pls_source_projection VALUES(?,?,?,?,?,?,?,?,?,1,?)');
 const event=db.prepare('INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)');
 const add=(kind,id,delta,{person='p1',center='c1',actor='actor',at='01',reverse=null,status='SOURCE_RESOLVED',both=true}={})=>{
  source.run(kind,id,person,1,actor,center,delta,at,reverse,status);
  if(both)event.run('event-'+kind+'-'+id,person,center,actor,kind,id,delta,reverse?'event-WISH_DRAW-'+reverse:null,at);
 };
 const check=()=>db.prepare(guard).get();
 return {db,add,event,check};
}
test('exact matching award/draw/refund sources reconcile, no activation inferred',()=>{
 const {db,add,check}=fixture();
 try{
  add('TOPPI_PRACTICE','earn',100);add('WISH_DRAW','draw',-30);add('WISH_REFUND','draw',30,{reverse:'draw'});
  assert.deepEqual({...check()},{source_rows:3,unresolved_sources:0,duplicate_sources:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0,training_events_not_covered:0});
 }finally{db.close()}
});
test('equal net does not hide source swaps, missing provenance or duplicate rows',()=>{
 const {db,add,check}=fixture();
 try{
  add('TOPPI_PRACTICE','earn',100);add('QUICK_CHOICE','shop',-20);
  db.exec("UPDATE candidate_legacy_pls_source_projection SET delta=90 WHERE source_id='earn';UPDATE candidate_legacy_pls_source_projection SET delta=-10 WHERE source_id='shop'");
  assert.equal(check().net_mismatches,0);assert.equal(check().mismatched_events,2);
  db.exec("UPDATE candidate_legacy_pls_source_projection SET source_status='PROVENANCE_INCOMPLETE' WHERE source_id='earn'");
  assert.equal(check().unresolved_sources,1);
  db.exec("INSERT INTO candidate_legacy_pls_source_projection SELECT * FROM candidate_legacy_pls_source_projection WHERE source_id='shop'");
  assert.equal(check().duplicate_sources,1);
 }finally{db.close()}
});
test('missing and extra IDs, foreign actor, and not-covered Training are explicit',()=>{
 const {db,add,event,check}=fixture();
 try{
  add('TOPPI_PRACTICE','earn',100);
  add('QUICK_CHOICE','missing',-10,{both:false});
  event.run('extra','p1','c1','actor','QUICK_CHOICE','different',-10,null,'01');
  event.run('training','p2','c1','actor','STAFF_TRAINING','completion',5,null,'01');
  db.exec("UPDATE candidate_legacy_pls_source_projection SET actor_id='different' WHERE source_id='earn'");
  const result=check();assert.equal(result.missing_events,1);assert.equal(result.extra_events,1);
  assert.equal(result.mismatched_events,1);assert.equal(result.net_mismatches,0);assert.equal(result.training_events_not_covered,1);
 }finally{db.close()}
});

test('Staff award and exact reversal are both explicitly outside legacy reconciliation coverage',()=>{
 const {db,add,event,check}=fixture();
 try{
  add('TOPPI_PRACTICE','earn',100);
  event.run('training-award','p1','c1','actor','STAFF_TRAINING','complete',100,null,'02');
  event.run('training-reversal','p1','c1','actor','STAFF_TRAINING_REVERSAL','reopen',-100,'training-award','03');
  assert.deepEqual({...check()},{source_rows:1,unresolved_sources:0,duplicate_sources:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0,training_events_not_covered:2});
 }finally{db.close()}
});
