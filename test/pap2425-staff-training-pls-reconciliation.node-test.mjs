// PAP-2425 isolated expected-source proof. No runtime or live database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const read=f=>readFileSync(new URL('../ops/'+f,import.meta.url),'utf8');
const query=read('pap2425-staff-training-pls-reconciliation-candidate.sql');
function fixture(points=60){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE persons(id TEXT PRIMARY KEY);
 CREATE TABLE centers(id TEXT PRIMARY KEY);
 INSERT INTO persons VALUES('p'),('other');
 INSERT INTO centers VALUES('c'),('other');
 CREATE TABLE staff_mission_assignment_candidates(id TEXT PRIMARY KEY,person_id TEXT,center_id TEXT,staff_member_id TEXT,pls_value_snapshot INTEGER);
 CREATE TABLE staff_mission_assignment_candidate_events(id TEXT PRIMARY KEY,assignment_id TEXT,version INTEGER,action TEXT,source TEXT,status_before TEXT,status_after TEXT,actor_user_id TEXT,occurred_at TEXT,reason TEXT);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,occurred_at TEXT,payload_json TEXT);`);
 db.exec(read('pap2029-person-pls-contract-candidate.sql'));
 db.prepare('INSERT INTO staff_mission_assignment_candidates VALUES(?,?,?,?,?)').run('a','p','c','staff',points);
 const event=(id,version,action,{audit=true}={})=>{
  const complete=action==='COMPLETE',reason=complete?null:'Correct evidence';
  db.prepare('INSERT INTO staff_mission_assignment_candidate_events VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,'a',version,action,'BO',complete?'ASSIGNED':'COMPLETED',complete?'COMPLETED':'ASSIGNED','manager','t'+version,reason);
  if(audit) db.prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('audit-'+id,'request-'+id,'user','manager',complete?'learning.staff_mission_complete':'learning.staff_mission_reopen','staff_mission_assignment','a','succeeded','development','t'+version,JSON.stringify({eventId:id,centerId:'c',staffMemberId:'staff',version,reason}));
 };
 const put=(id,kind,source,delta,version,{person='p',center='c',actor='manager',reversal=null}={})=>db.prepare('INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)').run(id,person,center,actor,kind,source,delta,reversal,'t'+version);
 const check=()=>({...db.prepare(query).get({environment:'development'})});
 return {db,event,put,check};
}
const clean=n=>({expected_events:n,unresolved_sources:0,duplicate_events:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0});
test('expected first award and exact first reversal, later lifecycle effects zero',()=>{
 const x=fixture();try{
  x.event('e2',2,'COMPLETE'); x.put('award','STAFF_TRAINING','e2',60,2);
  x.event('e3',3,'REOPEN');x.put('reverse','STAFF_TRAINING_REVERSAL','e3',-60,3,{reversal:'award'});
  x.event('e4',4,'COMPLETE');x.event('e5',5,'REOPEN');
  assert.deepEqual(x.check(),clean(2));
 }finally{x.db.close()}
});
test('missing award detected without reading candidate ledger as expected source',()=>{
 const x=fixture();try{x.event('e2',2,'COMPLETE');assert.deepEqual(x.check(),{...clean(1),missing_events:1,net_mismatches:1});}finally{x.db.close()}
});
test('zero snapshot and repeats do not permit stray award',()=>{
 const x=fixture(0);try{x.event('e2',2,'COMPLETE');x.event('e3',3,'REOPEN');assert.deepEqual(x.check(),clean(0));x.put('bad','STAFF_TRAINING','e2',1,2);assert.equal(x.check().extra_events,1);}finally{x.db.close()}
});
test('equal net cannot mask wrong amount, actor or reversal provenance',()=>{
 const x=fixture();try{x.event('e2',2,'COMPLETE');x.event('e3',3,'REOPEN');
 x.put('wrong','STAFF_TRAINING','e2',40,2,{actor:'other'});
 x.put('undo','STAFF_TRAINING_REVERSAL','e3',-40,3,{reversal:'wrong'});
 assert.deepEqual(x.check(),{...clean(2),mismatched_events:2});
 }finally{x.db.close()}
});
test('missing, incorrect and duplicate audit block even exact ledger',()=>{
 const x=fixture();try{x.event('e2',2,'COMPLETE',{audit:false});x.put('award','STAFF_TRAINING','e2',60,2);assert.equal(x.check().unresolved_sources,1);
 x.event('e3',3,'REOPEN');x.put('reverse','STAFF_TRAINING_REVERSAL','e3',-60,3,{reversal:'award'});
 x.db.exec("UPDATE audit_events SET actor_id='other' WHERE id='audit-e3'");
 assert.equal(x.check().unresolved_sources,2);
 x.db.exec("UPDATE audit_events SET actor_id='manager' WHERE id='audit-e3'; INSERT INTO audit_events SELECT 'duplicate',request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,occurred_at,payload_json FROM audit_events WHERE id='audit-e3'");
 assert.equal(x.check().unresolved_sources,2);
 }finally{x.db.close()}
});
