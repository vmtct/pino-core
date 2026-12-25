import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {dispatchTosStudentMissionAssignments as dispatch} from '../src/transport/tos/student-mission-assignment-transport';
import {StudentMissionAssignmentService} from '../src/modules/learning-mission/application/student-mission-assignment-service';
import {dispatchStudentMissionAssignmentTransport as dispatchBo} from '../src/transport/bo/student-mission-assignment-transport';
import {evaluateFeatureAuthorization,evaluateSurfaceEntitlement} from '../src/modules/access-control/domain/authorization';
import {getPermissionDefinition} from '../src/modules/access-control/domain/permission-registry';
import type {AccessService} from '../src/modules/access-control/application/access-service';
import type {AccessPrincipal,EffectiveGrant,StaffMemberAccessProof,AccessResourceContext} from '../src/modules/access-control/domain/types';
import type {RequestContext} from '../src/app/request-context';
import type {AssignmentClassroomProjector} from '../src/modules/learning-mission/application/tos-mission-assignment-authority';
import type {StudentMissionAssignmentRecord} from '../src/modules/learning-mission/domain/student-mission-assignment';

const id=(n:number)=>'01900000-0000-7000-8000-'+String(n).padStart(12,'0');
const center=id(1),student=id(2),mission=id(3),user=id(4),staff=id(5),runningClass=id(6),path=id(7);
const localDate='2026-11-05',teachingContextKey=runningClass+':'+localDate;
const scope={centerId:center,studentId:student,runningClassId:runningClass,localDate,teachingContextKey};
const principal={userId:user,staffMemberId:staff,externalProvider:'local_password',externalSubject:'test',email:'test@example.invalid'} as AccessPrincipal;
const ctx={requestId:id(8),environment:'development',actor:{actorType:'user',actorId:user}} as RequestContext;
function denied():never{throw Object.assign(new Error('DENIED'),{httpStatus:403});}

function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'active');
 CREATE TABLE persons(
 id TEXT PRIMARY KEY,full_name TEXT,gender TEXT,mobile TEXT,birth_year INTEGER,birth_month INTEGER,birth_day INTEGER,
 birth_precision TEXT NOT NULL DEFAULT 'UNKNOWN',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE student_profiles(
 id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'ACTIVE',source_registration_id TEXT,
 created_at TEXT NOT NULL DEFAULT '2026-11-05T00:00:00.000Z',updated_at TEXT NOT NULL DEFAULT '2026-11-05T00:00:00.000Z',version INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE person_student_profile_links(
 student_profile_id TEXT PRIMARY KEY REFERENCES student_profiles(id),person_id TEXT NOT NULL UNIQUE REFERENCES persons(id),
 link_source TEXT NOT NULL CHECK(link_source IN ('MIGRATION_STUDENT_COMPAT','STUDENT_PINORIA_PROVISIONING')),created_at TEXT NOT NULL);
 CREATE TABLE person_student_profile_explicit_links(
 student_profile_id TEXT PRIMARY KEY REFERENCES student_profiles(id),person_id TEXT NOT NULL UNIQUE REFERENCES persons(id),
 link_source TEXT NOT NULL CHECK(link_source='EXPLICIT_PERSON_RECONCILIATION'),created_at TEXT NOT NULL);
 CREATE VIEW student_profile_identity_view AS
 SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,
  p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,s.created_at,s.updated_at,s.version
 FROM student_profiles s JOIN person_student_profile_links link ON link.student_profile_id=s.id JOIN persons p ON p.id=link.person_id
 UNION ALL
 SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,
  p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,s.created_at,s.updated_at,s.version
 FROM student_profiles s JOIN person_student_profile_explicit_links link ON link.student_profile_id=s.id JOIN persons p ON p.id=link.person_id;
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);
 CREATE TABLE learning_missions(id TEXT PRIMARY KEY,code TEXT,name TEXT,status TEXT,
 reconciliation_status TEXT,path_program_id TEXT,prerequisite_mission_id TEXT,prerequisite_code_snapshot TEXT,level INTEGER DEFAULT 1,category TEXT);`);
 sql.exec(readFileSync(new URL('../migrations/0149_student_mission_assignments.sql',import.meta.url),'utf8'));
 sql.exec(`CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,
 action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);
 CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,
 subject_id TEXT,result_json TEXT,completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));
 CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,work_date TEXT,status TEXT);
 CREATE TABLE workforce_running_class_responsibilities(id TEXT PRIMARY KEY,shift_assignment_id TEXT,role_type TEXT,running_class_id TEXT,status TEXT);`);
 sql.prepare('INSERT INTO workforce_shift_assignments VALUES (?,?,?,?,?)').run(id(91),staff,center,localDate,'ACTIVE');
 sql.prepare('INSERT INTO workforce_running_class_responsibilities VALUES (?,?,?,?,?)').run(id(92),id(91),'TEACHER',runningClass,'ACTIVE');
 sql.prepare('INSERT INTO centers(id) VALUES (?)').run(center);
 sql.prepare('INSERT INTO access_users VALUES (?)').run(user);
 const fixtureTimestamp='2026-11-05T00:00:00.000Z';
 for(const [studentId,personId] of [[student,id(30)],[id(20),id(31)]] as const){
  sql.prepare('INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,?,?,?,1)')
   .run(personId,`Assignment fixture ${studentId}`,fixtureTimestamp,fixtureTimestamp);
  sql.prepare('INSERT INTO student_profiles(id,status) VALUES (?,?)')
   .run(studentId,'ACTIVE');
  sql.prepare('INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,?,?)')
   .run(studentId,personId,'STUDENT_PINORIA_PROVISIONING',fixtureTimestamp);
  sql.prepare('INSERT INTO student_center_affiliations VALUES (?,?)').run(studentId,center);
 }
 sql.prepare('INSERT INTO learning_missions(id,code,name,status,reconciliation_status,path_program_id,prerequisite_mission_id,prerequisite_code_snapshot) VALUES (?,?,?,?,?,?,?,?)').run(mission,'ART-001','Mission','ACTIVE','READY',path,null,null);
 sql.exec("CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,path_program_id TEXT,lifecycle TEXT,service_starts_on TEXT,contractual_ends_on TEXT);"+
  "CREATE TABLE learning_specialties_v2(id TEXT PRIMARY KEY,path_program_id TEXT,status TEXT);"+
  "CREATE TABLE learning_specialty_v2_mission_links(specialty_id TEXT,mission_id TEXT);"+
  "CREATE TABLE learning_specialty_v2_prerequisites(specialty_id TEXT,prerequisite_specialty_id TEXT);"+
  "CREATE TABLE subscription_specialty_grants(subscription_id TEXT,specialty_id TEXT,effective_from_local_date TEXT,completed INTEGER,completed_at TEXT)");
 sql.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,'ACTIVE','2026-10-01',NULL)").run(id(71),center,student,path);
 sql.prepare("INSERT INTO learning_specialties_v2 VALUES(?,?,'ACTIVE')").run(id(72),path);
 sql.prepare('INSERT INTO learning_specialty_v2_mission_links VALUES(?,?)').run(id(72),mission);
 sql.prepare("INSERT INTO subscription_specialty_grants VALUES(?,?,'2026-10-01',0,NULL)").run(id(71),id(72));
 class Stmt{
  constructor(readonly query:string,readonly args:unknown[]=[] ){}
  bind(...args:unknown[]){return new Stmt(this.query,args);}
  first(){return Promise.resolve(sql.prepare(this.query).get(...this.args as [])??null);}
  all(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args as [])});}
  run(){return Promise.resolve(sql.prepare(this.query).run(...this.args as []));}
 }
 let beforeBatch:(()=>void)|undefined;
 const db={prepare:(q:string)=>new Stmt(q),batch:async(items:Stmt[])=>{
  const hook=beforeBatch;beforeBatch=undefined;hook?.();
  sql.exec('BEGIN');try{for(const item of items)await item.run();sql.exec('COMMIT');return [];}
  catch(e){sql.exec('ROLLBACK');throw e;}
 }} as unknown as D1Database;
 let grants=[grant('session.roster.view'),grant('student.mission_assignment.execute')];
 let proof:StaffMemberAccessProof|null={staffMemberId:staff,active:true} as StaffMemberAccessProof;
 let active=true,rosterStatus='CANDIDATE',present=true,projectCalls=0;
 const access={
  validatePrincipal:()=>active?Promise.resolve(principal):Promise.reject(Object.assign(new Error('inactive'),{httpStatus:403})),
  authorizeSurface:(_p:AccessPrincipal,s:'TOS',r:AccessResourceContext,p:StaffMemberAccessProof)=>{
   if(!evaluateSurfaceEntitlement(_p,s,r,grants,p).allowed)denied();return Promise.resolve();
  },
  authorize:(_p:AccessPrincipal,k:string,r:AccessResourceContext)=>{
   if(!evaluateFeatureAuthorization(_p,k,r,grants).allowed)denied();return Promise.resolve();
  },
  getAuthorizedCenterScope:(_p:AccessPrincipal,k:string)=>Promise.resolve({global:false,
   centerIds:grants.filter(g=>g.permissionKey===k&&g.scopeType==='CENTER').map(g=>g.scopeId)}),
 } as unknown as AccessService;
 const projector={projectDay:()=>{projectCalls++;return Promise.resolve({centerId:center,localDate,
  occurrences:present?[{runningClassId:runningClass,teachingContextKey,
   occurrence:{status:'PROJECTED',centerId:center,runningClassId:runningClass,localDate,pathProgramId:path},
   roster:[{studentProfileId:student,status:rosterStatus},{studentProfileId:id(20),status:'CANDIDATE'}]}]:[]});
 }} as unknown as AssignmentClassroomProjector;
 const request=(method:string,suffix='',body:Record<string,unknown>={},key='create',context=ctx,p=principal)=>
  dispatch({DB:db} as Env,context,access,p,{method,path:'learning/mission-assignments'+suffix,
   body:{...scope,...body},idempotencyKey:key},proof,projector);
 const create=(body:Record<string,unknown>={},key='create')=>request('POST','',{missionId:mission,expectedVersion:0,...body},key);
 const row=async()=>((await create())!.body.data as StudentMissionAssignmentRecord);
 return {sql,db,access,request,create,row,beforeBatch:(hook:()=>void)=>{beforeBatch=hook},get projectCalls(){return projectCalls},
  grants:(g:EffectiveGrant[])=>{grants=g},proof:(p:StaffMemberAccessProof|null)=>{proof=p},
  inactive:()=>{active=false},noOccurrence:()=>{present=false},conflict:()=>{rosterStatus='CONFLICT'}};
}
function grant(permissionKey:string,scopeId=center,scopeType='CENTER'):EffectiveGrant{
 return {permissionKey,scopeId,scopeType,roleId:id(10),roleKey:'teacher-explicit',roleType:'custom'} as EffectiveGrant;
}
const status=(n:number)=>(e:unknown)=>Boolean(e&&typeof e==='object'&&'httpStatus' in e&&e.httpStatus===n);

void describe('PAP-1487 / PAP-1188 TOS Assignment transport',()=>{
 void it('registers TOS CENTER_ONLY execute; neither roster nor GLOBAL/BO management grants execute',()=>{
  assert.deepEqual(getPermissionDefinition('student.mission_assignment.execute')?.allowedScopes,['CENTER']);
  assert.equal(getPermissionDefinition('student.mission_assignment.execute')?.surfaceApplicability,'TOS');
  for(const g of [grant('session.roster.view'),grant('student.mission_assignment.manage'),grant('student.mission_assignment.execute',center,'GLOBAL')])
   assert.equal(evaluateFeatureAuthorization(principal,'student.mission_assignment.execute',{centerId:center as never},[g]).allowed,false);
 });
 void it('explicit Teacher grant reuses canonical ID, atomic audit and duplicate retry, preserving terminal history',async()=>{
  const x=setup();try{
   const a=await x.row();assert.equal(a.version,1);assert.equal(a.contextKey,teachingContextKey);
   assert.equal((await x.row()).id,a.id);
   await assert.rejects(x.create({contextLabel:'Changed fingerprint'}),status(409));
   await assert.rejects(x.create({},'different-create'),status(409));
   assert.deepEqual((await x.request('GET'))?.body.data,[a]);
   assert.equal(((await x.request('GET','/'+a.id))?.body.data as StudentMissionAssignmentRecord).id,a.id);
   const boAccess={authorizeSurfaceEntry:()=>Promise.resolve(),authorize:(_p:unknown,key:string,r:AccessResourceContext)=>{
    assert.equal(key,'student.mission_assignment.view');assert.equal(r.centerId,center);return Promise.resolve();
   }} as unknown as AccessService;
   const boRead=await dispatchBo({DB:x.db} as Env,ctx,boAccess,principal,
    {method:'GET',path:'learning/mission-assignments/'+a.id+'?centerId='+center});
   assert.equal((boRead?.body.data as StudentMissionAssignmentRecord).id,a.id);
   const edit={expectedVersion:1,contextLabel:'Teacher context'};
   const b=(await x.request('PUT','/'+a.id+'/context',edit,'edit'))!.body.data as StudentMissionAssignmentRecord;
   assert.equal(b.version,2);assert.equal(b.id,a.id);
   assert.equal(((await x.request('PUT','/'+a.id+'/context',edit,'edit'))!.body.data as StudentMissionAssignmentRecord).version,2);
   await assert.rejects(x.request('PUT','/'+a.id+'/context',edit,'stale'),status(409));
   const cancellation={expectedVersion:2,reason:'Rescheduled'};
   await x.request('POST','/'+a.id+'/cancel',cancellation,'cancel');
   const retry=(await x.request('POST','/'+a.id+'/cancel',cancellation,'cancel'))!.body.data as StudentMissionAssignmentRecord;
   assert.equal(retry.id,a.id);assert.equal(retry.status,'CANCELLED');assert.equal(retry.version,3);
   x.sql.exec("UPDATE learning_missions SET status='INACTIVE'");
   const history=(await x.request('GET'))!.body.data as StudentMissionAssignmentRecord[];
   assert.equal(history[0]?.status,'CANCELLED');
   assert.equal(x.sql.prepare('SELECT count(*) n FROM audit_events').get()?.n,3);
   assert.equal(x.sql.prepare('SELECT count(*) n FROM command_receipts').get()?.n,3);
  }finally{x.sql.close();}
 });
 void it('keeps existing assignment Edit/Cancel available after HO inactivation or eligibility changes',async()=>{
  for(const change of ["status='INACTIVE', prerequisite_mission_id='"+id(50)+"', prerequisite_code_snapshot='ART-000'",
   "reconciliation_status='PENDING'","path_program_id=NULL","path_program_id='"+id(50)+"'",
   "prerequisite_mission_id='"+id(50)+"'","prerequisite_code_snapshot='ART-000'"]){
   const x=setup();try{
    const a=await x.row();
    x.sql.exec('UPDATE learning_missions SET '+change);
    const edit={expectedVersion:1,contextLabel:'Context after catalog change'};
    const b=(await x.request('PUT','/'+a.id+'/context',edit,'edit'))!.body.data as StudentMissionAssignmentRecord;
    assert.equal(b.id,a.id);assert.equal(b.missionId,mission);assert.equal(b.contextKey,teachingContextKey);
    assert.equal(b.contextLabel,edit.contextLabel);assert.equal(b.version,2);assert.equal(b.status,'ASSIGNED');
    assert.deepEqual((await x.request('PUT','/'+a.id+'/context',edit,'edit'))!.body.data,b);
    await assert.rejects(x.request('PUT','/'+a.id+'/context',edit,'stale-edit'),status(409));
    await assert.rejects(x.request('POST','/'+a.id+'/cancel',{expectedVersion:2,reason:''},'empty-reason'),status(400));
    await assert.rejects(x.request('POST','/'+a.id+'/cancel',{expectedVersion:1,reason:'Stale'},'stale-cancel'),status(409));
    const cancellation={expectedVersion:2,reason:'Cancelled after HO archive'};
    const c=(await x.request('POST','/'+a.id+'/cancel',cancellation,'cancel'))!.body.data as StudentMissionAssignmentRecord;
    assert.equal(c.id,a.id);assert.equal(c.status,'CANCELLED');assert.equal(c.version,3);
    assert.ok(Object.values(c).includes(cancellation.reason));assert.equal(c.contextKey,teachingContextKey);
    assert.deepEqual((await x.request('POST','/'+a.id+'/cancel',cancellation,'cancel'))!.body.data,c);
    await assert.rejects(x.create({},'new-after-cancel'),status(403));
    assert.deepEqual((await x.request('GET','/'+a.id))!.body.data,c);
    const audit=x.sql.prepare('SELECT subject_id,actor_id,payload_json FROM audit_events').all();
    assert.equal(audit.length,3);
    for(const event of audit){assert.equal(event.subject_id,a.id);assert.equal(event.actor_id,user);}
    assert.ok(audit.some(event=>String(event.payload_json).includes(cancellation.reason)));
    assert.equal(x.sql.prepare('SELECT count(*) n FROM student_mission_assignments').get()?.n,1);
    assert.equal(x.sql.prepare('SELECT count(*) n FROM command_receipts').get()?.n,3);
   }finally{x.sql.close();}
  }
 });
 void it('roster-only Staff/TA can read but cannot Edit/Cancel an inactive Mission assignment',async()=>{
  for(const roleKey of ['staff','ta']){
   const x=setup();try{
    const a=await x.row();x.sql.exec("UPDATE learning_missions SET status='INACTIVE'");
    x.grants([{...grant('session.roster.view'),roleKey}]);
    assert.deepEqual((await x.request('GET','/'+a.id))!.body.data,a);
    await assert.rejects(x.request('PUT','/'+a.id+'/context',{expectedVersion:1,contextLabel:'Denied'},'deny-edit'),status(403));
    await assert.rejects(x.request('POST','/'+a.id+'/cancel',{expectedVersion:1,reason:'Denied'},'deny-cancel'),status(403));
    await assert.rejects(x.create({},'deny-create'),status(403));
    assert.deepEqual((await x.request('GET','/'+a.id))!.body.data,a);
    assert.equal(x.sql.prepare('SELECT count(*) n FROM audit_events').get()?.n,1);
    assert.equal(x.sql.prepare('SELECT count(*) n FROM command_receipts').get()?.n,1);
   }finally{x.sql.close();}
  }
 });
 void it('denies inactive Staff/User, missing proof, actor mismatch and ungranted Staff/TA before mutation',async()=>{
  for(const variant of ['staff','ta','inactive-staff','inactive-user','no-proof','actor','no-staff','other-proof']){
   const x=setup();try{
    if(variant==='staff'||variant==='ta')x.grants([grant('session.roster.view')]);
    if(variant==='inactive-staff')x.proof({staffMemberId:staff,active:false} as StaffMemberAccessProof);
    if(variant==='inactive-user')x.inactive();
    if(variant==='no-proof')x.proof(null);
    if(variant==='other-proof')x.proof({staffMemberId:id(90),active:true} as StaffMemberAccessProof);
    await assert.rejects(x.request('POST','',{missionId:mission,expectedVersion:0},'deny',
     variant==='actor'?{...ctx,actor:{actorType:'user',actorId:id(90)}} as RequestContext:ctx,
     variant==='no-staff'?{...principal,staffMemberId:null}:principal),status(403));
    assert.equal(x.sql.prepare('SELECT count(*) n FROM student_mission_assignments').get()?.n,0);
   }finally{x.sql.close();}
  }
 });
 void it('denies wrong Center/Student/class/occurrence and conflict roster',async()=>{
  for(const variant of ['center','student','class','date','missing','conflict']){
   const x=setup();try{
    if(variant==='missing')x.noOccurrence();if(variant==='conflict')x.conflict();
    const input=variant==='center'?{centerId:id(30)}:variant==='student'?{studentId:id(30)}:
     variant==='class'?{runningClassId:id(30),teachingContextKey:id(30)+':'+localDate}:
     variant==='date'?{localDate:'2026-11-06',teachingContextKey:runningClass+':2026-11-06'}:{};
    await assert.rejects(x.create(input),status(403));
   }finally{x.sql.close();}
  }
 });
 void it('requires roster read as well as execute and rejects execute at another Center or revoked grants',async()=>{
  for(const grants of [[grant('student.mission_assignment.execute')],
   [grant('session.roster.view'),grant('student.mission_assignment.execute',id(30))],[]]){
   const x=setup();try{x.grants(grants);await assert.rejects(x.create(),status(403));}
   finally{x.sql.close();}
  }
  const x=setup();try{
   const a=await x.row();x.grants([grant('session.roster.view')]);
   await assert.rejects(x.request('POST','/'+a.id+'/cancel',{expectedVersion:1,reason:'No'},'revoked'),status(403));
   await assert.rejects(x.request('GET','',{},'unauth',{...ctx,actor:undefined} as unknown as RequestContext),status(403));
  }finally{x.sql.close();}
 });
 void it('Staging staff create is independent of shift, but not ACL or roster',async()=>{
  for(const kind of ['ta','unassigned','inactive','absent','noGrant','conflict']){
   const x=setup();try{
    x.sql.exec(kind==='ta'?"UPDATE workforce_running_class_responsibilities SET role_type='TEACHING_ASSISTANT'":"DELETE FROM workforce_running_class_responsibilities");
    if(kind==='inactive')x.inactive();
    if(kind==='absent')x.noOccurrence();
    if(kind==='noGrant')x.grants([]);
    if(kind==='conflict')x.conflict();
    const staging={...ctx,environment:'staging' as const};
    const result=x.request('POST','',{missionId:mission,expectedVersion:0},'staff-'+kind,staging);
    if(kind==='ta'||kind==='unassigned'){
     const row=(await result)!.body.data as StudentMissionAssignmentRecord;
     assert.equal(row.status,'ASSIGNED');
     await assert.rejects(x.request('POST','/'+row.id+'/cancel',{expectedVersion:1,reason:'test'},'cancel-staff',staging),status(403));
    }else await assert.rejects(result,status(403),kind);
   }finally{x.sql.close()}
  }
 });
 void it('requires canonical ACTIVE TEACHER responsibility on exact Staff Center RunningClass and date',async()=>{
  const scenarios=[
   ['missing',"DELETE FROM workforce_running_class_responsibilities"],
   ['ta',"UPDATE workforce_running_class_responsibilities SET role_type='TEACHING_ASSISTANT'"],
   ['cancelled-teacher',"UPDATE workforce_running_class_responsibilities SET status='CANCELLED'"],
   ['wrong-class',"UPDATE workforce_running_class_responsibilities SET running_class_id='"+id(90)+"'"],
   ['cancelled-shift',"UPDATE workforce_shift_assignments SET status='CANCELLED'"],
   ['wrong-staff',"UPDATE workforce_shift_assignments SET staff_member_id='"+id(90)+"'"],
   ['wrong-center',"UPDATE workforce_shift_assignments SET center_id='"+id(90)+"'"],
   ['wrong-date',"UPDATE workforce_shift_assignments SET work_date='2026-11-06'"],
  ] as const;
  for(const [label,change] of scenarios){
   const x=setup();try{
    x.sql.exec(change);
    assert.deepEqual((await x.request('GET'))?.body.data,[],label+' read is unaffected');
    await assert.rejects(x.create({},'negative-'+label),status(403),label);
    assert.equal(x.sql.prepare('SELECT COUNT(*) n FROM student_mission_assignments').get()?.n,0);
    assert.equal(x.sql.prepare('SELECT COUNT(*) n FROM audit_events').get()?.n,0);
   }finally{x.sql.close();}
  }
 });
 void it('retains scoped READ but denies EDIT and CANCEL after Teacher responsibility revocation',async()=>{
  const x=setup();try{
   const row=await x.row();
   x.sql.exec("UPDATE workforce_running_class_responsibilities SET status='CANCELLED'");
   assert.equal(((await x.request('GET','/'+row.id))?.body.data as StudentMissionAssignmentRecord).id,row.id);
   await assert.rejects(x.request('PUT','/'+row.id+'/context',{expectedVersion:1,contextLabel:'Denied'},'revoked-edit'),status(403));
   await assert.rejects(x.request('POST','/'+row.id+'/cancel',{expectedVersion:1,reason:'Denied'},'revoked-cancel'),status(403));
   assert.equal(x.sql.prepare('SELECT COUNT(*) n FROM audit_events').get()?.n,1);
  }finally{x.sql.close();}
 });
 void it('denies inactive/PENDING/wrong real Path and any prerequisite Mission',async()=>{
  for(const change of ["status='INACTIVE'","reconciliation_status='PENDING'","path_program_id=NULL",
   "path_program_id='"+id(50)+"'","prerequisite_mission_id='"+id(50)+"'","prerequisite_code_snapshot='ART-000'"]){
   const x=setup();try{x.sql.exec('UPDATE learning_missions SET '+change);await assert.rejects(x.create(),status(403));}
   finally{x.sql.close();}
  }
 });
 void it('never leaks another roster Student detail; mutations cannot use a different Student or occurrence',async()=>{
  const x=setup();try{
   const a=await x.row();
   assert.deepEqual((await x.request('GET','',{studentId:id(20)}))!.body.data,[]);
   await assert.rejects(x.request('GET','/'+a.id,{studentId:id(20)}),status(404));
   await assert.rejects(x.request('POST','/'+a.id+'/cancel',{studentId:id(20),expectedVersion:1,reason:'No'},'other'),status(404));
   const legacy=await new StudentMissionAssignmentService(x.db,{authorize:()=>Promise.resolve()}).create(ctx,{
    centerId:center,studentId:student,missionId:mission,contextKey:'legacy',
    idempotencyKeyHash:'a'.repeat(64),requestFingerprint:'b'.repeat(64)});
   await assert.rejects(x.request('PUT','/'+legacy.id+'/context',{expectedVersion:1,contextLabel:'No'},'context'),status(403));
  }finally{x.sql.close();}
 });
 void it('requires exact explicit scope/version/idempotency; rejects client authority and ambiguous GET input',async()=>{
  const x=setup();try{
   for(const body of [{centerId:undefined},{studentId:undefined},{runningClassId:undefined},{localDate:'2026-02-30'},
    {teachingContextKey:'forged'},{expectedVersion:undefined},{expectedVersion:1},{pathId:path},{roster:[]},{eligibleMissions:[mission]}])
    await assert.rejects(x.create(body),status(400));
   await assert.rejects(x.create({},''),status(400));
   await assert.rejects(x.request('GET','?studentId='+student),status(400));
  }finally{x.sql.close();}
 });
 void it('preserves PAP-1278 Center-student denial before any write, without remediation',async()=>{
  const x=setup();try{
   x.sql.prepare('DELETE FROM student_center_affiliations WHERE student_profile_id=?').run(student);
   await assert.rejects(x.create(),e=>status(403)(e)&&String(e).includes('MISSION_ASSIGNMENT_SPECIALTY_LOCKED'));
   assert.equal(x.sql.prepare('SELECT count(*) n FROM command_receipts').get()?.n,0);
  }finally{x.sql.close();}
 });
});

void it('SPEC-UNLOCK guards new Assignment and preserves same-fingerprint replay after grant removal',async()=>{
 const x=setup();try{
  x.sql.exec("UPDATE subscription_specialty_grants SET effective_from_local_date='2026-11-06'");
  await assert.rejects(x.create(),e=>status(403)(e)&&String(e).includes('MISSION_ASSIGNMENT_SPECIALTY_LOCKED'));
  assert.equal(x.sql.prepare('SELECT count(*) n FROM audit_events').get()?.n,0);
  assert.equal(x.sql.prepare('SELECT count(*) n FROM command_receipts').get()?.n,0);
  x.sql.exec("UPDATE subscription_specialty_grants SET effective_from_local_date='2026-11-05'");
  const row=await x.row();
  x.sql.exec('DELETE FROM subscription_specialty_grants');
  assert.equal((await x.row()).id,row.id);
  await assert.rejects(x.create({},'new-key'),status(403));
  await assert.rejects(x.create({studentId:id(20)},'other-student'),status(403));
  assert.equal(x.sql.prepare('SELECT count(*) n FROM student_mission_assignments').get()?.n,1);
  assert.equal(x.sql.prepare('SELECT count(*) n FROM audit_events').get()?.n,1);
  assert.equal(x.sql.prepare('SELECT count(*) n FROM command_receipts').get()?.n,1);
  const cancelled=await x.request('POST','/'+row.id+'/cancel',{expectedVersion:1,reason:'Historical'},'cancel-history');
  assert.equal((cancelled?.body.data as StudentMissionAssignmentRecord).status,'CANCELLED');
 }finally{x.sql.close()}
});

void it('SPEC-UNLOCK atomically rejects changed evidence between projection and Assignment commit',async()=>{
 for(const change of ["DELETE FROM subscription_specialty_grants",
  "UPDATE subscriptions SET lifecycle='CANCELLED'",
  "UPDATE learning_missions SET prerequisite_code_snapshot='NEW'"]){
  const x=setup();try{
   x.beforeBatch(()=>x.sql.exec(change));
   await assert.rejects(x.create(),status(409));
   for(const table of ['student_mission_assignments','audit_events','command_receipts'])
    assert.equal(x.sql.prepare('SELECT count(*) n FROM '+table).get()?.n,0,table);
  }finally{x.sql.close()}
 }
});
