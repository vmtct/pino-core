// PAP-1682 / PAP-1676 MISSION-ASSIGNMENT standalone durable completion service test.
// Local SQLite emulates D1.batch transaction and its audit/idempotency constraints.
import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import {MissionCompletionService} from '../src/modules/learning-mission/application/mission-completion-service';
import type {RequestContext} from '../src/app/request-context';

function fixture(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON');
 sqlite.exec(`CREATE TABLE centers(id TEXT PRIMARY KEY);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE learning_missions(id TEXT PRIMARY KEY,code TEXT UNIQUE,name TEXT,status TEXT);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);`);
 sqlite.exec(readFileSync(new URL('../migrations/0149_student_mission_assignments.sql',import.meta.url),'utf8'));
 sqlite.exec(readFileSync(new URL('../migrations/0172_student_mission_completion_events.sql',import.meta.url),'utf8'));
 sqlite.exec(`CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,
 actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,
 outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);
 CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,
 request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,
 UNIQUE(command_scope,idempotency_key_hash));`);
 class Stmt{
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args)}
  first<T>(){return Promise.resolve((sqlite.prepare(this.sql).get(...this.args as [])??null) as T|null)}
  all<T>(){return Promise.resolve({results:sqlite.prepare(this.sql).all(...this.args as []) as T[]})}
  run(){return Promise.resolve(sqlite.prepare(this.sql).run(...this.args as []))}
 }
 let race:(()=>void)|null=null;
 const db={prepare:(sql:string)=>new Stmt(sql),batch:async(q:Stmt[])=>{
  if(race){const callback=race;race=null;callback()}
  sqlite.exec('BEGIN');
  try{for(const statement of q)await statement.run();sqlite.exec('COMMIT');return []}
  catch(error){sqlite.exec('ROLLBACK');throw error}
 }};
 const center=createCanonicalId<'center'>(),anotherCenter=createCanonicalId<'center'>(),
  student=createCanonicalId<'student_profile'>(),mission=createCanonicalId<'learning_mission'>(),
  staff=createCanonicalId<'access_user'>(),manager=createCanonicalId<'access_user'>(),
  assignment=createCanonicalId<'student_mission_assignment'>(),now=new Date().toISOString();
 for(const c of [center,anotherCenter])sqlite.prepare('INSERT INTO centers VALUES(?)').run(c);
 sqlite.prepare('INSERT INTO student_profiles VALUES(?)').run(student);
 for(const u of [staff,manager])sqlite.prepare('INSERT INTO access_users VALUES(?)').run(u);
 sqlite.prepare('INSERT INTO learning_missions VALUES(?,?,?,?)').run(mission,'ART-A','Art A','ACTIVE');
 sqlite.prepare('INSERT INTO student_center_affiliations VALUES(?,?)').run(student,center);
 sqlite.prepare(`INSERT INTO student_mission_assignments
 (id,center_id,student_profile_id,mission_id,mission_code_snapshot,mission_name_snapshot,
 context_key,context_label,status,assigned_at,assigned_by_user_id,updated_at,updated_by_user_id,version)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)`)
 .run(assignment,center,student,mission,'ART-A','Art A','class-2026','Class','ASSIGNED',now,staff,now,staff);
 const makeCtx=(actor:string):RequestContext=>({requestId:createCanonicalId<'request'>(),
  environment:'development',actor:{actorType:'user',actorId:actor,subject:'qa'}} as RequestContext);
 const staffCtx=makeCtx(staff),managerCtx=makeCtx(manager);
 let granted=true;
 const permissions={
  authorize:(p:string,actor:string,scope:string)=>{
   if(!granted||scope!==center||(
    p==='COMPLETE'&&actor!==staff||
    p==='REOPEN'&&actor!==manager||
    p==='READ'&&actor!==staff&&actor!==manager
   ))throw new Error('DENIED_ACTOR_ROLE_CENTER');
    return Promise.resolve();
  }
 };
 const service=new MissionCompletionService(db as unknown as D1Database,permissions);
 const command=(char:string,version:number,reason?:string)=>({
  expectedVersion:version,idempotencyKeyHash:char.repeat(64),requestFingerprint:char.repeat(64),
  ...(reason===undefined?{}:{reason}),
 });
 const count=(table:string)=>Number((sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {n:number}).n);
 return {sqlite,db,service,center,anotherCenter,assignment,staff,manager,staffCtx,managerCtx,command,count,
  deny:()=>{granted=false},race:(cb:()=>void)=>{race=cb},close:()=>sqlite.close()};
}
void describe('PAP-1682 standalone Mission Completion Core persistence',()=>{
 void it('only an explicit completion event persists; default is in progress',async()=>{
  const x=fixture();try{
   assert.deepEqual(await x.service.get(x.staffCtx,x.center,x.assignment),{
    assignmentId:x.assignment,centerId:x.center,assignmentStatus:'ASSIGNED',
    executionStatus:'IN_PROGRESS',executionVersion:0,updatedAt:null,updatedByUserId:null});
   const complete=await x.service.complete(x.staffCtx,x.center,x.assignment,x.command('a',0));
   assert.equal(complete.executionStatus,'COMPLETED');assert.equal(complete.executionVersion,1);
   assert.equal(x.count('student_mission_completion_events'),1);
   assert.equal(x.count('audit_events'),1);assert.equal(x.count('command_receipts'),1);
   assert.equal((await x.service.listEvents(x.staffCtx,x.center,x.assignment))[0]?.actorUserId,x.staff);
  }finally{x.close()}
 });
 void it('replay is idempotent and BO can reopen without deleting old completion',async()=>{
  const x=fixture();try{
   await x.service.complete(x.staffCtx,x.center,x.assignment,x.command('a',0));
   await x.service.complete(x.staffCtx,x.center,x.assignment,x.command('a',0));
   assert.equal(x.count('student_mission_completion_events'),1);
   const after=await x.service.reopen(x.managerCtx,x.center,x.assignment,
    x.command('b',1,'Cần sửa lại toàn bộ bài thực hành.'));
   assert.equal(after.executionStatus,'IN_PROGRESS');assert.equal(after.executionVersion,2);
   assert.equal((await x.service.listEvents(x.managerCtx,x.center,x.assignment))[0]?.reason,
    'Cần sửa lại toàn bộ bài thực hành.');
   await x.service.complete(x.staffCtx,x.center,x.assignment,x.command('c',2));
   assert.equal(x.count('student_mission_completion_events'),3);
   assert.equal(x.count('audit_events'),3);
  }finally{x.close()}
 });
 void it('wrong actor, Center and hidden assignment never leak or write',async()=>{
  const x=fixture();try{
   await assert.rejects(x.service.reopen(x.staffCtx,x.center,x.assignment,
    x.command('a',0,'Chưa đủ kết quả nhiệm vụ')),/DENIED_ACTOR_ROLE_CENTER/);
   await assert.rejects(x.service.complete(x.managerCtx,x.center,x.assignment,x.command('b',0)),
    /DENIED_ACTOR_ROLE_CENTER/);
   await assert.rejects(x.service.complete(x.staffCtx,x.anotherCenter,x.assignment,x.command('c',0)),
    /DENIED_ACTOR_ROLE_CENTER/);
   assert.equal(x.count('student_mission_completion_events'),0);
  }finally{x.close()}
 });
 void it('reopen unfinished and complete canceled assignment reject safely',async()=>{
  const x=fixture();try{
   await assert.rejects(x.service.reopen(x.managerCtx,x.center,x.assignment,
    x.command('a',0,'Chưa đủ kết quả nhiệm vụ')),/MISSION_COMPLETION_NOT_COMPLETED/);
   x.sqlite.prepare(`UPDATE student_mission_assignments
    SET status='CANCELLED',cancelled_reason='Void',cancelled_at=?,version=version+1 WHERE id=?`)
    .run(new Date().toISOString(),x.assignment);
   await assert.rejects(x.service.complete(x.staffCtx,x.center,x.assignment,x.command('b',0)),
    /MISSION_COMPLETION_ASSIGNMENT_TERMINAL/);
   assert.equal(x.count('student_mission_completion_events'),0);
  }finally{x.close()}
 });
 void it('stale version cannot append new completion or audit; all-or-nothing CAS',async()=>{
  const x=fixture();try{
   await x.service.complete(x.staffCtx,x.center,x.assignment,x.command('a',0));
   await assert.rejects(x.service.reopen(x.managerCtx,x.center,x.assignment,
    x.command('b',0,'Chưa đạt điều kiện hoàn tất.')),/MISSION_COMPLETION_VERSION_CONFLICT/);
   assert.equal(x.count('student_mission_completion_events'),1);
   assert.equal(x.count('audit_events'),1);
  }finally{x.close()}
 });
 void it('two concurrent commands with same version cannot commit twice',async()=>{
  const x=fixture();try{
   await x.service.complete(x.staffCtx,x.center,x.assignment,x.command('a',0));
   x.race(()=>x.sqlite.prepare(`UPDATE student_mission_execution_states
    SET status='IN_PROGRESS',version=version+1 WHERE assignment_id=?`).run(x.assignment));
   await assert.rejects(x.service.reopen(x.managerCtx,x.center,x.assignment,
    x.command('b',1,'Chưa đạt điều kiện hoàn tất.')),/MISSION_COMPLETION_VERSION_CONFLICT/);
   assert.equal(x.count('student_mission_completion_events'),1);
   assert.equal(x.count('audit_events'),1);
  }finally{x.close()}
 });
});
