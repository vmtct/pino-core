// Local SQL composition proof; independent fixture projections, never runtime authority.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {composePersonPlsUnifiedReconciliationCandidate as compose} from '../src/modules/wish/application/person-pls-unified-reconciliation-candidate.ts';
const read=name=>readFileSync(new URL('../ops/'+name,import.meta.url),'utf8');
const legacy=read('pap2029-person-pls-cutover-reconciliation.sql'),training=read('pap2425-staff-training-pls-reconciliation-candidate.sql');
const native="SELECT event_id,kind,draw_id,expected_delta,actual_delta,resolved FROM native_proof WHERE ?1='development'";
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE persons(id TEXT PRIMARY KEY);INSERT INTO persons VALUES('p');
 CREATE TABLE centers(id TEXT PRIMARY KEY);INSERT INTO centers VALUES('c');
 CREATE TABLE candidate_legacy_pls_source_projection(source_kind TEXT,source_id TEXT,person_id TEXT,link_count INTEGER,actor_id TEXT,center_id TEXT,delta INTEGER,occurred_at TEXT,reversal_of TEXT,committed INTEGER,source_status TEXT);
 CREATE TABLE staff_mission_assignment_candidates(id TEXT PRIMARY KEY,person_id TEXT,center_id TEXT,staff_member_id TEXT,pls_value_snapshot INTEGER);
 CREATE TABLE staff_mission_assignment_candidate_events(id TEXT PRIMARY KEY,assignment_id TEXT,version INTEGER,action TEXT,source TEXT,status_before TEXT,status_after TEXT,actor_user_id TEXT,occurred_at TEXT,reason TEXT);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,occurred_at TEXT,payload_json TEXT);
 CREATE TABLE native_proof(event_id TEXT,kind TEXT,draw_id TEXT,expected_delta INTEGER,actual_delta INTEGER,resolved INTEGER);
 INSERT INTO staff_mission_assignment_candidates VALUES('a','p','c','staff',60);
 INSERT INTO staff_mission_assignment_candidate_events VALUES('complete','a',2,'COMPLETE','BO','ASSIGNED','COMPLETED','manager','t1',NULL);
 INSERT INTO audit_events VALUES('audit','req','user','manager','learning.staff_mission_complete','staff_mission_assignment','a','succeeded','development','t1','{"eventId":"complete","centerId":"c","staffMemberId":"staff","version":2,"reason":null}');
 INSERT INTO candidate_legacy_pls_source_projection VALUES('TOPPI_PRACTICE','earn','p',1,'system',NULL,100,'t0',NULL,1,'SOURCE_RESOLVED');`);
 db.exec(read('pap2029-person-pls-contract-candidate.sql'));
 const event=db.prepare('INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)');
 event.run('earn','p',null,'system','TOPPI_PRACTICE','earn',100,null,'t0');
 event.run('award','p','c','manager','STAFF_TRAINING','complete',60,null,'t1');
 event.run('draw','p','c','actor','WISH_DRAW','draw',-20,null,'t2');
 event.run('refund','p','c','manager','WISH_REFUND','draw',20,'draw','t3');
 db.exec("INSERT INTO native_proof VALUES('draw','WISH_DRAW','draw',-20,-20,1),('refund','WISH_REFUND','draw',20,20,1)");
 const check=(...additional)=>({...db.prepare(compose(legacy,training,native,...additional)).get('development')});
 return {db,event,check};
}
test('one disjoint Legacy, Training and Native partition reconciles complete mixed evidence',()=>{
 const x=fixture();try{assert.equal(x.check().reconciliation_clean,1);assert.equal(x.check().legacy_sources,1);assert.equal(x.check().training_actual,1);assert.equal(x.check().native_sources,2);assert.equal(x.check().native_actual,2);assert.equal(x.check().extra_events,0);}finally{x.db.close()}
});
test('unresolved native evidence blocks even when net zero',()=>{const x=fixture();try{x.db.exec("UPDATE native_proof SET resolved=0 WHERE event_id='refund'");assert.equal(x.check().native_unresolved,1);assert.equal(x.check().reconciliation_clean,0);}finally{x.db.close()}});
test('missing native evidence is not silently excluded from legacy extras',()=>{const x=fixture();try{x.db.exec("DELETE FROM native_proof WHERE event_id='draw'");assert.equal(x.check().legacy_extra,1);assert.equal(x.check().reconciliation_clean,0);}finally{x.db.close()}});
test('duplicate native classifications and overlapping legacy evidence fail closed',()=>{const x=fixture();try{x.db.exec("INSERT INTO native_proof SELECT * FROM native_proof WHERE event_id='draw'");assert.equal(x.check().duplicate_sources,1);assert.equal(x.check().reconciliation_clean,0);x.db.exec("DELETE FROM native_proof WHERE rowid=(SELECT MAX(rowid) FROM native_proof);INSERT INTO candidate_legacy_pls_source_projection VALUES('WISH_DRAW','draw','p',1,'actor','c',-20,'t2',NULL,1,'SOURCE_RESOLVED')");assert.equal(x.check().missing_events,1);assert.equal(x.check().reconciliation_clean,0);}finally{x.db.close()}});
test('independent missing native ledger or orphan ledger remains blocking',()=>{const x=fixture();try{x.db.exec("INSERT INTO native_proof VALUES('missing','WISH_DRAW','missing',-10,NULL,0)");assert.equal(x.check().native_missing,1);assert.equal(x.check().reconciliation_clean,0);x.event.run('orphan','p','c','actor','WISH_DRAW','orphan',-5,null,'t4');x.db.exec("INSERT INTO native_proof VALUES('orphan','WISH_DRAW','orphan',NULL,-5,0)");assert.equal(x.check().native_extra,1);assert.equal(x.check().reconciliation_clean,0);}finally{x.db.close()}});
test('independent native Toppi partition joins Wish without hiding duplicate or orphan evidence',()=>{
 const x=fixture();try{
  x.db.exec("CREATE TABLE top_proof(event_id TEXT,kind TEXT,draw_id TEXT,expected_delta INTEGER,actual_delta INTEGER,resolved INTEGER)");
  const top="SELECT event_id,kind,draw_id,expected_delta,actual_delta,resolved FROM top_proof WHERE ?1='development'";
  x.event.run('native-top','p',null,'system','TOPPI_PRACTICE','native-receipt',15,null,'t4');
  x.db.exec("INSERT INTO top_proof VALUES('native-top','TOPPI_PRACTICE',NULL,15,15,1)");
  const pass=x.check(top);assert.equal(pass.reconciliation_clean,1);assert.equal(pass.native_sources,3);assert.equal(pass.native_actual,3);assert.equal(pass.legacy_sources,1);
  x.db.exec("INSERT INTO native_proof SELECT * FROM top_proof");
  assert.equal(x.check(top).duplicate_sources,1);assert.equal(x.check(top).reconciliation_clean,0);
  x.db.exec("DELETE FROM native_proof WHERE event_id='native-top';UPDATE top_proof SET resolved=0");
  assert.equal(x.check(top).native_unresolved,1);assert.equal(x.check(top).reconciliation_clean,0);
  x.db.exec("DELETE FROM top_proof");assert.equal(x.check(top).legacy_extra,1);assert.equal(x.check(top).reconciliation_clean,0);
 }finally{x.db.close()}
});
