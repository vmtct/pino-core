import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {StaffMissionRegistrationCandidate} from '../src/modules/learning-mission/application/staff-mission-registration-candidate.ts';
import {StaffMissionLifecycleCandidate} from '../src/modules/learning-mission/application/staff-mission-lifecycle-candidate.ts';
import {createRequestContext} from '../src/app/request-context.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const actor=id(1),staff=id(2),person=id(3),center=id(4),mission=id(5),now='2026-11-28T08:11:00.000Z';
const ctx={...createRequestContext('development'),actor:{actorType:'user',actorId:actor,subject:'synthetic'}};
const manager=id(6),managerCtx={...createRequestContext('development'),actor:{actorType:'user',actorId:manager,subject:'synthetic manager'}};
const input={centerId:center,missionId:mission,idempotencyKey:'staff-sqlite-register'};
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
function fixture(points=60){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE persons(id TEXT PRIMARY KEY);
 CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT);
 CREATE TABLE person_staff_member_links(staff_member_id TEXT PRIMARY KEY,person_id TEXT UNIQUE);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);
 CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT CHECK(json_valid(result_json)),completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));
 CREATE TABLE synthetic_admission(allowed INTEGER NOT NULL CHECK(allowed IN (0,1)));
 INSERT INTO synthetic_admission VALUES(1);`);
 for(const f of ['0117_learning_mission_catalog_greenfield.sql','0149_student_mission_assignments.sql','0172_student_mission_completion_events.sql','0212_learning_mission_category_metadata.sql'])
   sql.exec(read('../migrations/'+f));
 sql.exec(read('../ops/pap2425-staff-mission-persistence-candidate.sql'));
 sql.prepare('INSERT INTO centers VALUES(?,?)').run(center,'active');
 sql.prepare('INSERT INTO persons VALUES(?)').run(person);
 sql.prepare('INSERT INTO workforce_staff_members VALUES(?,?)').run(staff,'active');
 sql.prepare('INSERT INTO person_staff_member_links VALUES(?,?)').run(staff,person);
 sql.prepare('INSERT INTO access_users VALUES(?,?,?)').run(actor,staff,'active');
 sql.prepare('INSERT INTO access_users VALUES(?,?,?)').run(manager,null,'active');
 sql.prepare(`INSERT INTO learning_missions(id,code,name,level,status,category,created_at,updated_at,created_by_user_id,updated_by_user_id,version)
 VALUES(?,?,?,1,'ACTIVE','Staff Training',?,?,?,?,3)`).run(mission,'TRAIN','Training',now,now,actor,actor);
 sql.prepare('UPDATE learning_missions SET pls_value=? WHERE id=?').run(points,mission);
 class Stmt{
   constructor(query,args=[]){this.query=query;this.args=args}
   bind(...args){return new Stmt(this.query,args)}
   first(){return Promise.resolve(sql.prepare(this.query).get(...this.args)??null)}
   run(){return sql.prepare(this.query).run(...this.args)}
 }
 let race=null;
 const db={prepare:query=>new Stmt(query),batch:statements=>{
   if(race){const r=race;race=null;r()}
   sql.exec('BEGIN');
   try{for(const s of statements)s.run();sql.exec('COMMIT');return Promise.resolve([])}
   catch(e){sql.exec('ROLLBACK');return Promise.reject(e)}
 }};
 const admission={
   authorizeSelf:(a,c)=>a===actor&&c===center&&sql.prepare('SELECT allowed FROM synthetic_admission').get().allowed===1?
     Promise.resolve({staffMemberId:staff,personId:person}):Promise.reject(Error('scope denied')),
   proveNew:()=>Promise.resolve({facts:{staffMemberId:staff,personId:person,actorStaffMemberId:staff,centerId:center,missionId:mission,
     activeEmployment:true,centerEligible:true,mission:{category:'Staff Training',status:'ACTIVE'},prerequisitesSatisfied:true},
     definition:{version:3,code:'TRAIN',name:'Training',plsValue:points},assertions:[db.prepare("SELECT CASE WHEN (SELECT allowed FROM synthetic_admission)=1 THEN 1 ELSE json_extract('!','$') END")]}),
 };
 const service=new StaffMissionRegistrationCandidate(db,admission,()=>new Date(now));
 const counts=()=>['staff_mission_assignment_candidates','audit_events','command_receipts'].map(t=>sql.prepare('SELECT count(*) n FROM '+t).get().n);
 let startState='NOT_STARTED';
 const lifecycle=new StaffMissionLifecycleCandidate(db,{
   authorize:(a,target,action)=>target.centerId===center&&sql.prepare('SELECT allowed FROM synthetic_admission').get().allowed===1&&
     ((a===actor&&action==='CANCEL')||(a===manager&&action!=='CANCEL'))?
       Promise.resolve({actorStaffMemberId:a===actor?staff:null}):Promise.reject(Error('scope denied')),
   proveTransition:()=>Promise.resolve({startState,assertions:[db.prepare("SELECT CASE WHEN (SELECT allowed FROM synthetic_admission)=1 THEN 1 ELSE json_extract('!','$') END")]}),
 },()=>new Date(now));
 return {sql,service,lifecycle,counts,race:cb=>{race=cb},setStart:v=>{startState=v}};
}
test('real SQLite batch: registration, audit, receipt, exact replay, changed request conflict',async()=>{
 const x=fixture();try{
   const first=await x.service.register(ctx,input);
   assert.equal(first.plsValueSnapshot,60);
   assert.deepEqual(x.counts(),[1,1,1]);
   x.sql.prepare('UPDATE learning_missions SET pls_value=? WHERE id=?').run(90,mission);
   assert.equal(x.sql.prepare('SELECT pls_value_snapshot FROM staff_mission_assignment_candidates WHERE id=?').get(first.id).pls_value_snapshot,60);
   assert.deepEqual(await x.service.register(ctx,input),first);
   assert.deepEqual(x.counts(),[1,1,1]);
   await assert.rejects(()=>x.service.register(ctx,{...input,missionId:id(9)}),/Idempotency key/);
   assert.deepEqual(x.counts(),[1,1,1]);
 }finally{x.sql.close()}
});
test('real SQLite batch: stale synthetic admission rejects and leaves no writes',async()=>{
 const x=fixture();try{
   x.race(()=>x.sql.exec('UPDATE synthetic_admission SET allowed=0'));
   await assert.rejects(()=>x.service.register(ctx,input));
   assert.deepEqual(x.counts(),[0,0,0]);
 }finally{x.sql.close()}
});
test('registration snapshots zero PLS and rejects a Mission edit race atomically',async()=>{
 const zero=fixture(0);try{
   const assignment=await zero.service.register(ctx,input);
   assert.equal(assignment.plsValueSnapshot,0);
   assert.equal(zero.sql.prepare('SELECT pls_value_snapshot FROM staff_mission_assignment_candidates WHERE id=?').get(assignment.id).pls_value_snapshot,0);
 }finally{zero.sql.close()}
 const raced=fixture(60);try{
   raced.race(()=>raced.sql.prepare('UPDATE learning_missions SET pls_value=? WHERE id=?').run(61,mission));
   await assert.rejects(()=>raced.service.register(ctx,input),/STAFF_MISSION_DEFINITION_MISMATCH/);
   assert.deepEqual(raced.counts(),[0,0,0]);
 }finally{raced.sql.close()}
});
test('real SQLite batch: audit failure rolls back assignment and receipt',async()=>{
 const x=fixture();try{
   x.sql.exec("CREATE TRIGGER qa_fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'QA_AUDIT_FAILURE'); END");
   await assert.rejects(()=>x.service.register(ctx,input),/QA_AUDIT_FAILURE/);
   assert.deepEqual(x.counts(),[0,0,0]);
 }finally{x.sql.close()}
});
test('real SQLite batch: receipt failure rolls back assignment and audit',async()=>{
 const x=fixture();try{
   x.sql.exec("CREATE TRIGGER qa_fail_receipt BEFORE INSERT ON command_receipts BEGIN SELECT RAISE(ABORT,'QA_RECEIPT_FAILURE'); END");
   await assert.rejects(()=>x.service.register(ctx,input),/QA_RECEIPT_FAILURE/);
   assert.deepEqual(x.counts(),[0,0,0]);
 }finally{x.sql.close()}
});

test('lifecycle candidate: authorized complete/reopen, exact replay and CAS',async()=>{
 const x=fixture();try{
   const assignment=await x.service.register(ctx,input);
   const command={centerId:center,assignmentId:assignment.id,action:'COMPLETE',source:'BO',expectedVersion:1,idempotencyKey:'staff-complete-test'};
   const first=await x.lifecycle.execute(managerCtx,command);
   assert.equal(first.statusAfter,'COMPLETED');
   assert.equal(first.version,2);
   assert.deepEqual(await x.lifecycle.execute(managerCtx,command),first);
   await assert.rejects(()=>x.lifecycle.execute(ctx,{...command,idempotencyKey:'staff-self-complete'}),/ACTOR_DENIED|scope denied/);
   await assert.rejects(()=>x.lifecycle.execute(managerCtx,{...command,idempotencyKey:'staff-stale-complete'}),/VERSION_CONFLICT/);
   const reopened=await x.lifecycle.execute(managerCtx,{...command,action:'REOPEN',expectedVersion:2,reason:'Evidence correction',idempotencyKey:'staff-reopen-test'});
   assert.equal(reopened.statusAfter,'ASSIGNED');
   assert.equal(reopened.version,3);
   assert.deepEqual(x.counts(),[1,3,3]);
 }finally{x.sql.close()}
});
test('lifecycle candidate: self cancel before start, denied foreign actor and unknown start',async()=>{
 const x=fixture();try{
   const assignment=await x.service.register(ctx,input);
   const command={centerId:center,assignmentId:assignment.id,action:'CANCEL',source:'TOS',expectedVersion:1,idempotencyKey:'staff-cancel-test'};
   await assert.rejects(()=>x.lifecycle.execute(managerCtx,command),/ACTOR_DENIED|scope denied/);
   x.setStart('UNKNOWN');
   await assert.rejects(()=>x.lifecycle.execute(ctx,command),/CANCEL_WINDOW_CLOSED/);
   x.setStart('NOT_STARTED');
   const cancelled=await x.lifecycle.execute(ctx,command);
   assert.equal(cancelled.statusAfter,'CANCELLED');
   assert.deepEqual(x.counts(),[1,2,2]);
 }finally{x.sql.close()}
});
test('lifecycle candidate: stale admission and receipt failure leave no event or audit',async()=>{
 const x=fixture();try{
   const assignment=await x.service.register(ctx,input);
   const command={centerId:center,assignmentId:assignment.id,action:'COMPLETE',source:'BO',expectedVersion:1,idempotencyKey:'staff-complete-race'};
   x.race(()=>x.sql.exec('UPDATE synthetic_admission SET allowed=0'));
   await assert.rejects(()=>x.lifecycle.execute(managerCtx,command));
   assert.deepEqual(x.counts(),[1,1,1]);
   x.sql.exec('UPDATE synthetic_admission SET allowed=1');
   x.sql.exec("CREATE TRIGGER qa_fail_lifecycle_receipt BEFORE INSERT ON command_receipts BEGIN SELECT RAISE(ABORT,'QA_RECEIPT_FAILURE'); END");
   await assert.rejects(()=>x.lifecycle.execute(managerCtx,command),/QA_RECEIPT_FAILURE/);
   assert.deepEqual(x.counts(),[1,1,1]);
   assert.equal(x.sql.prepare('SELECT count(*) n FROM staff_mission_assignment_candidate_events').get().n,0);
 }finally{x.sql.close()}
});
