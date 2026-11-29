// Local mixed-source reconciliation; deliberately not activation authority.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {fullReconciliationSql} from '../ops/pap2029-person-pls-full-reconciliation-candidate.mjs';
const read=name=>readFileSync(new URL('../ops/'+name,import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE persons(id TEXT PRIMARY KEY); INSERT INTO persons VALUES('p');
 CREATE TABLE centers(id TEXT PRIMARY KEY); INSERT INTO centers VALUES('c');
 CREATE TABLE candidate_legacy_pls_source_projection(source_kind TEXT,source_id TEXT,person_id TEXT,link_count INTEGER,actor_id TEXT,center_id TEXT,delta INTEGER,occurred_at TEXT,reversal_of TEXT,committed INTEGER,source_status TEXT);
 CREATE TABLE staff_mission_assignment_candidates(id TEXT PRIMARY KEY,person_id TEXT,center_id TEXT,staff_member_id TEXT,pls_value_snapshot INTEGER);
 CREATE TABLE staff_mission_assignment_candidate_events(id TEXT PRIMARY KEY,assignment_id TEXT,version INTEGER,action TEXT,source TEXT,status_before TEXT,status_after TEXT,actor_user_id TEXT,occurred_at TEXT,reason TEXT);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,occurred_at TEXT,payload_json TEXT);
 INSERT INTO staff_mission_assignment_candidates VALUES('a','p','c','staff',100);`);
 db.exec(read('pap2029-person-pls-contract-candidate.sql'));
 const event=db.prepare('INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)');
 const lifecycle=(version,action,{audit=true,ledger=true}={})=>{
  const complete=action==='COMPLETE',id='e'+version,reason=complete?null:'Correct evidence';
  db.prepare('INSERT INTO staff_mission_assignment_candidate_events VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,'a',version,action,'BO',complete?'ASSIGNED':'COMPLETED',complete?'COMPLETED':'ASSIGNED','manager','t'+version,reason);
  if(audit)db.prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('audit-'+id,'request-'+id,'user','manager',complete?'learning.staff_mission_complete':'learning.staff_mission_reopen','staff_mission_assignment','a','succeeded','development','t'+version,JSON.stringify({eventId:id,centerId:'c',staffMemberId:'staff',version,reason}));
  if(ledger)event.run(complete?'award':'reverse','p','c','manager',complete?'STAFF_TRAINING':'STAFF_TRAINING_REVERSAL',id,complete?100:-100,complete?null:'award','t'+version);
 };
 const legacy=(kind,id,delta,{ledger=true}={})=>{
  db.prepare('INSERT INTO candidate_legacy_pls_source_projection VALUES(?,?,?,?,?,?,?,?,?,1,?)').run(kind,id,'p',1,'actor',null,delta,'t2',null,'SOURCE_RESOLVED');
  if(ledger)event.run(id,'p',null,'actor',kind,id,delta,null,'t2');
 };
 const check=()=>({...db.prepare(fullReconciliationSql()).get({environment:'development'})});
 return {db,event,lifecycle,legacy,check};
}
test('Staff award funds Quick Choice and exact reversal leaves legitimate debt; signed subsets reconcile',()=>{
 const x=fixture();try{
  x.lifecycle(2,'COMPLETE');x.legacy('QUICK_CHOICE','purchase',-60);x.lifecycle(3,'REOPEN');
  assert.equal(x.db.prepare('SELECT balance FROM candidate_person_pls_balances').get().balance,-60);
  assert.deepEqual(x.check(),{legacy_sources:1,training_expected:2,training_actual:2,unresolved_sources:0,duplicate_sources:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0,unsafe_balances:0,legacy_standalone_net_diagnostic:1,reconciliation_clean:1});
 }finally{x.db.close()}
});
test('missing Staff audit denies despite exact net and ledger coverage',()=>{
 const x=fixture();try{x.lifecycle(2,'COMPLETE',{audit:false});x.legacy('TOPPI_PRACTICE','earn',10);const r=x.check();assert.equal(r.unresolved_sources,1);assert.equal(r.reconciliation_clean,0);}finally{x.db.close()}
});
test('missing Staff award and extra ledger entries are not covered by a zero net',()=>{
 const x=fixture();try{x.lifecycle(2,'COMPLETE',{ledger:false});x.event.run('stray','p','c','manager','STAFF_TRAINING','wrong',100,null,'t2');const r=x.check();assert.equal(r.missing_events,1);assert.equal(r.extra_events,1);assert.equal(r.net_mismatches,0);assert.equal(r.reconciliation_clean,0);}finally{x.db.close()}
});
test('legacy provenance and signed net disagreement remain blocking',()=>{
 const x=fixture();try{x.lifecycle(2,'COMPLETE');x.legacy('QUICK_CHOICE','purchase',-30);x.db.exec("UPDATE candidate_legacy_pls_source_projection SET delta=-20,source_status='PROVENANCE_INCOMPLETE'");const r=x.check();assert.equal(r.unresolved_sources,1);assert.equal(r.net_mismatches,1);assert.equal(r.mismatched_events,1);assert.equal(r.reconciliation_clean,0);}finally{x.db.close()}
});
test('missing source schema errors instead of returning clean coverage',()=>{
 const x=fixture();try{x.db.exec('DROP TABLE staff_mission_assignment_candidate_events');assert.throws(()=>x.check(),/no such table/);}finally{x.db.close()}
});
