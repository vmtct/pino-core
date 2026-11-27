import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {PathDiaryMissionLinkService} from '../src/modules/learning-mission/application/path-diary-mission-link-service.ts';

const id=n=>'018dfafb-8840-7a22-a95f-'+String(n).padStart(12,'0');
const c1=id(1),c2=id(2),s1=id(3),s2=id(4),actor=id(5),classId=id(6);
const m1=id(7),m2=id(8),badPath=id(9),inactive=id(10),d1=id(11),d2=id(12);
const assignment=id(13),otherAssignment=id(14),legacyAssignment=id(15);
const occurrence=classId+':2026-11-01';
const pathA=id(20),pathB=id(21),subscription=id(22),specialty=id(23);
function setup(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('PRAGMA foreign_keys=ON;');
 sqlite.exec("CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT DEFAULT 'active');CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT DEFAULT 'ACTIVE');"+
  'CREATE TABLE access_users(id TEXT PRIMARY KEY);'+
  'CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);');
 sqlite.exec('CREATE VIEW student_profile_identity_view AS SELECT id,status FROM student_profiles');
 const migration=file=>readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8');
 for(const file of ['0117_learning_mission_catalog_greenfield.sql',
  '0149_student_mission_assignments.sql','0152_learning_path_diaries_v18b.sql',
  '0159_learning_path_diary_mission_links.sql'])sqlite.exec(migration(file));
 sqlite.exec(readFileSync(new URL('../migrations/0212_learning_mission_category_metadata.sql',import.meta.url),'utf8'));
 sqlite.exec('CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),schema_version INTEGER)');
 for(const id of [c1,c2])sqlite.prepare('INSERT INTO centers(id) VALUES(?)').run(id);
 for(const id of [s1,s2])sqlite.prepare('INSERT INTO student_profiles(id) VALUES(?)').run(id);
 sqlite.prepare('INSERT INTO access_users(id) VALUES(?)').run(actor);
 sqlite.prepare('INSERT INTO student_center_affiliations(student_profile_id,center_id) VALUES(?,?)').run(s1,c1);
 sqlite.prepare('INSERT INTO student_center_affiliations(student_profile_id,center_id) VALUES(?,?)').run(s2,c2);
 const mission=(id,code,path,status='ACTIVE')=>sqlite.prepare(
  'INSERT INTO learning_missions(id,code,name,level,status,path_program_id,reconciliation_status,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
 ).run(id,code,code,1,status,path,'READY','now','now',actor,actor);
 for(const item of [[m1,'A01',pathA],[m2,'A02',pathA],
  [badPath,'B01',pathB],[inactive,'A03',pathA,'INACTIVE']])mission(...item);
 const diary=(id,center,student)=>sqlite.prepare(
  'INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,running_class_id,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
 ).run(id,center,student,occurrence,pathA,classId,'now',actor,'now','now');
 diary(d1,c1,s1);diary(d2,c2,s2);
 sqlite.exec("CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,path_program_id TEXT,lifecycle TEXT,service_starts_on TEXT,contractual_ends_on TEXT);"+
  "CREATE TABLE learning_specialties_v2(id TEXT PRIMARY KEY,path_program_id TEXT,status TEXT);"+
  "CREATE TABLE learning_specialty_v2_mission_links(specialty_id TEXT,mission_id TEXT);"+
  "CREATE TABLE learning_specialty_v2_prerequisites(specialty_id TEXT,prerequisite_specialty_id TEXT);"+
  "CREATE TABLE subscription_specialty_grants(subscription_id TEXT,specialty_id TEXT,effective_from_local_date TEXT,completed INTEGER,completed_at TEXT)");
 sqlite.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,'ACTIVE','2026-10-01',NULL)").run(subscription,c1,s1,pathA);
 sqlite.prepare("INSERT INTO learning_specialties_v2 VALUES(?,?,'ACTIVE')").run(specialty,pathA);
 for(const missionId of [m1,m2])sqlite.prepare('INSERT INTO learning_specialty_v2_mission_links VALUES(?,?)').run(specialty,missionId);
 sqlite.prepare("INSERT INTO subscription_specialty_grants VALUES(?,?,'2026-10-01',0,NULL)").run(subscription,specialty);
 const assign=(id,center,student,missionId,code,contextKey=occurrence)=>sqlite.prepare(
  'INSERT INTO student_mission_assignments(id,center_id,student_profile_id,mission_id,mission_code_snapshot,mission_name_snapshot,context_key,assigned_at,assigned_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
 ).run(id,center,student,missionId,code,code,contextKey,'now',actor,'now',actor);
 assign(assignment,c1,s1,m1,'A01');
 assign(otherAssignment,c2,s2,m2,'A02');
 assign(legacyAssignment,c1,s1,m2,'A02','');
 class Statement{
  constructor(sql,args=[]){this.sql=sql;this.args=args;}
  bind(...args){return new Statement(this.sql,args);}
  first(){return Promise.resolve(sqlite.prepare(this.sql).get(...this.args)??null);}
  all(){return Promise.resolve({results:sqlite.prepare(this.sql).all(...this.args)});}
  run(){return Promise.resolve(sqlite.prepare(this.sql).run(...this.args));}
 }
 let beforeBatch;
 const db={prepare:sql=>new Statement(sql),batch:async statements=>{
  const hook=beforeBatch;beforeBatch=undefined;hook?.();
  sqlite.exec('BEGIN');
  try{for(const st of statements)await st.run();sqlite.exec('COMMIT');return [];}
  catch(e){sqlite.exec('ROLLBACK');throw e;}
 }};
 let denied=false;
 const auth={authorize:async()=>{if(denied)throw new Error('ACCESS_DENIED')},
  authorizeOccurrence:async(_ctx,_verb,scope)=>{
   if(denied)throw new Error('ACCESS_DENIED');
   return {runningClassId:classId,teachingContextKey:occurrence,
    occurrence:{status:'PROJECTED',centerId:scope.centerId,runningClassId:classId,pathProgramId:pathA,localDate:'2026-11-01'},
    roster:[{studentProfileId:scope.centerId===c1?s1:s2,status:'CANDIDATE'}]};
  }};
 const service=new PathDiaryMissionLinkService(db,auth,()=>new Date('2026-11-01T03:00:00Z'));
 const ctx={requestId:'request-link-1',environment:'development',
  actor:{actorType:'user',actorId:actor,subject:'synthetic'}};
 const key=n=>String(n).padStart(64,'a');
 const count=table=>sqlite.prepare('SELECT COUNT(*) n FROM '+table).get().n;
 return {sqlite,service,ctx,key,count,deny:value=>{denied=value},beforeBatch:hook=>{beforeBatch=hook}};
}
test('PAP-1254 link is explicit, durable, audited and idempotent; multi-Mission; no Result/child writes',async()=>{
 const x=setup();try{
  assert.deepEqual(await x.service.list(x.ctx,d1,c1),[]);
  const req={missionId:m1,assignmentId:assignment,idempotencyKeyHash:x.key(1)};
  const first=await x.service.link(x.ctx,d1,c1,req);
  assert.equal(first.diaryId,d1);assert.equal(first.missionId,m1);
  assert.equal(first.assignmentId,assignment);
  assert.equal(first.linkedByUserId,actor);
  assert.equal((await x.service.link(x.ctx,d1,c1,req)).id,first.id);
  assert.equal((await x.service.link(x.ctx,d1,c1,{...req,idempotencyKeyHash:x.key(2)})).id,first.id);
  const second=await x.service.link(x.ctx,d1,c1,{missionId:m2,idempotencyKeyHash:x.key(3)});
  assert.equal(second.assignmentId,legacyAssignment);
  assert.deepEqual((await x.service.list(x.ctx,d1,c1)).map(x=>x.missionId),[m1,m2]);
  assert.equal(x.count('learning_path_diary_mission_links'),2);
  assert.equal(x.count('learning_path_diary_missions'),0);
  assert.equal(x.count('audit_events'),2);
  assert.equal(x.count('learning_path_diaries'),2);
 }finally{x.sqlite.close()}
});
test('PAP-1254 fail-closed cross-center, wrong path, inactive Mission and Assignment spoofing',async()=>{
 const x=setup();try{
  await assert.rejects(x.service.link(x.ctx,d1,c2,{missionId:m1,idempotencyKeyHash:x.key(11)}),/DIARY_NOT_FOUND/);
  await assert.rejects(x.service.link(x.ctx,d1,c1,{missionId:badPath,idempotencyKeyHash:x.key(12)}),/DIARY_LINK_MISSION_NOT_ELIGIBLE/);
  await assert.rejects(x.service.link(x.ctx,d1,c1,{missionId:inactive,idempotencyKeyHash:x.key(13)}),/DIARY_LINK_MISSION_NOT_ELIGIBLE/);
  await assert.rejects(x.service.link(x.ctx,d1,c1,{missionId:m2,assignmentId:otherAssignment,idempotencyKeyHash:x.key(14)}),/DIARY_LINK_ASSIGNMENT_SCOPE_MISMATCH/);
  await assert.rejects(x.service.list(x.ctx,d1,c2),/DIARY_NOT_FOUND/);
  x.deny(true);
  await assert.rejects(x.service.list(x.ctx,d1,c1),/ACCESS_DENIED/);
  await assert.rejects(x.service.link(x.ctx,d1,c1,{missionId:m1,idempotencyKeyHash:x.key(15)}),/ACCESS_DENIED/);
  assert.equal(x.count('learning_path_diary_mission_links'),0);
  assert.equal(x.count('audit_events'),0);
 }finally{x.sqlite.close()}
});
test('PAP-2276 explicit TOS Assignment requires exact occurrence and is rechecked at commit',async()=>{
 const x=setup();try{
  await assert.rejects(x.service.link(x.ctx,d1,c1,
   {missionId:m2,assignmentId:legacyAssignment,idempotencyKeyHash:x.key(25)}),
   /DIARY_LINK_ASSIGNMENT_SCOPE_MISMATCH/);
  const req={missionId:m1,assignmentId:assignment,idempotencyKeyHash:x.key(26)};
  x.beforeBatch(()=>x.sqlite.prepare("UPDATE student_mission_assignments SET status='CANCELLED',cancelled_at='now',cancelled_reason='revoked before commit',updated_at='now',version=version+1,updated_by_user_id=? WHERE id=?").run(actor,assignment));
  await assert.rejects(x.service.link(x.ctx,d1,c1,req),/DIARY_LINK_ASSIGNMENT_SCOPE_MISMATCH/);
  assert.equal(x.count('learning_path_diary_mission_links'),0);
  assert.equal(x.count('audit_events'),0);
 }finally{x.sqlite.close()}
});
test('PAP-1254 replay mismatch never rebinds key; historical link survives archiving',async()=>{
 const x=setup();try{
  const key=x.key(21);
  const first=await x.service.link(x.ctx,d1,c1,{missionId:m1,idempotencyKeyHash:key});
  await assert.rejects(x.service.link(x.ctx,d1,c1,{missionId:m2,idempotencyKeyHash:key}),/DIARY_LINK_IDEMPOTENCY_CONFLICT/);
  x.sqlite.prepare("UPDATE learning_missions SET status='INACTIVE' WHERE id=?").run(m1);
  const replay=await x.service.link(x.ctx,d1,c1,{missionId:m1,idempotencyKeyHash:key});
  assert.equal(replay.id,first.id);
  assert.equal(replay.missionStatus,'INACTIVE');
  assert.equal((await x.service.list(x.ctx,d1,c1))[0].id,first.id);
  assert.equal(x.count('learning_path_diary_mission_links'),1);
  assert.equal(x.count('audit_events'),1);
 }finally{x.sqlite.close()}
});

test('SPEC-UNLOCK denies new Diary links without effective grant even with explicit Assignment; replay remains historical',async()=>{
 const x=setup();try{
  const req={missionId:m1,assignmentId:assignment,idempotencyKeyHash:x.key(31)};
  x.sqlite.exec("UPDATE subscription_specialty_grants SET effective_from_local_date='2026-11-02'");
  await assert.rejects(x.service.link(x.ctx,d1,c1,req),/DIARY_LINK_MISSION_NOT_ELIGIBLE/);
  assert.equal(x.count('learning_path_diary_mission_links'),0);
  assert.equal(x.count('audit_events'),0);
  x.sqlite.exec("UPDATE subscription_specialty_grants SET effective_from_local_date='2026-11-01'");
  const first=await x.service.link(x.ctx,d1,c1,req);
  x.sqlite.exec('DELETE FROM subscription_specialty_grants');
  assert.equal((await x.service.link(x.ctx,d1,c1,req)).id,first.id);
  await assert.rejects(x.service.link(x.ctx,d1,c1,{missionId:m2,idempotencyKeyHash:x.key(32)}),/DIARY_LINK_MISSION_NOT_ELIGIBLE/);
  assert.equal(x.count('learning_path_diary_mission_links'),1);
  assert.equal(x.count('audit_events'),1);
 }finally{x.sqlite.close()}
});

test('SPEC-UNLOCK atomically rejects Diary link if grant or definition changes before commit',async()=>{
 for(const change of ["DELETE FROM subscription_specialty_grants",
  "UPDATE subscriptions SET lifecycle='CANCELLED'",
  "UPDATE learning_missions SET prerequisite_code_snapshot='NEW'",
  "UPDATE learning_missions SET category='Staff Training'",
  "UPDATE learning_missions SET category='MyTime'"]){
  const x=setup();try{
   x.beforeBatch(()=>x.sqlite.exec(change));
   await assert.rejects(x.service.link(x.ctx,d1,c1,{missionId:m1,assignmentId:assignment,idempotencyKeyHash:x.key(42)}),/DIARY_LINK_MISSION_NOT_ELIGIBLE/);
   assert.equal(x.count('learning_path_diary_mission_links'),0);
   assert.equal(x.count('audit_events'),0);
  }finally{x.sqlite.close()}
 }
});

test('PAP-2394 explicit non-Afterschool categories never admit new Diary links; existing link stays historical',async()=>{
 const x=setup();try{
  for(const category of ['Staff Training','MyTime']){
   x.sqlite.prepare('UPDATE learning_missions SET category=? WHERE id=?').run(category,m1);
   await assert.rejects(x.service.link(x.ctx,d1,c1,{missionId:m1,idempotencyKeyHash:x.key(71)}),/DIARY_LINK_MISSION_NOT_ELIGIBLE/);
  }
  assert.equal(x.count('audit_events'),0);
  x.sqlite.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").run(m1);
  const req={missionId:m1,idempotencyKeyHash:x.key(72)},first=await x.service.link(x.ctx,d1,c1,req);
  x.sqlite.prepare("UPDATE learning_missions SET category='Staff Training' WHERE id=?").run(m1);
  assert.equal((await x.service.link(x.ctx,d1,c1,req)).id,first.id);
  assert.equal(x.count('learning_path_diary_mission_links'),1);
 }finally{x.sqlite.close()}
});
