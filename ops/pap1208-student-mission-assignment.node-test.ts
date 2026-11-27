import {describe,it} from 'node:test';
import {strict as assert} from 'node:assert';
function expect(actual:unknown){
 return {
  toMatchObject(expected:Record<string,unknown>){
   const row=actual as Record<string,unknown>;
   for(const [key,value] of Object.entries(expected))assert.deepStrictEqual(row[key],value);
  },
  toBe(expected:unknown){assert.strictEqual(actual,expected)},
  not:{toBe(expected:unknown){assert.notStrictEqual(actual,expected)}},
  toEqual(expected:unknown){assert.deepStrictEqual(actual,expected)},
  toHaveLength(expected:number){assert.strictEqual((actual as {length:number}).length,expected)},
  rejects:{async toThrow(message:string){
   await assert.rejects(actual as Promise<unknown>,(error:unknown)=>String(error).includes(message));
  }}
 };
}

import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import {StudentMissionAssignmentService} from '../src/modules/learning-mission/application/student-mission-assignment-service';
import type {RequestContext} from '../src/app/request-context';

function setup(){
 const s=new DatabaseSync(':memory:');
 s.exec('PRAGMA foreign_keys=ON');
 s.exec(`CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'active');
  CREATE TABLE student_profiles(id TEXT PRIMARY KEY);
  CREATE TABLE access_users(id TEXT PRIMARY KEY);
  CREATE TABLE learning_missions(id TEXT PRIMARY KEY,code TEXT UNIQUE,name TEXT,status TEXT);
  CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);`);
 s.exec(readFileSync(new URL('../migrations/0149_student_mission_assignments.sql',import.meta.url),'utf8'));
 s.exec(`CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,
  action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);
  CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,
  request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,
  UNIQUE(command_scope,idempotency_key_hash));`);
 class Stmt{
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args);}
  first<T>(){return Promise.resolve((s.prepare(this.sql).get(...this.args as [])??null) as T|null);}
  all<T>(){return Promise.resolve({results:s.prepare(this.sql).all(...this.args as []) as T[]});}
  run(){return Promise.resolve(s.prepare(this.sql).run(...this.args as []));}
 }
 let raced:(()=>void)|null=null;
 const db={prepare:(sql:string)=>new Stmt(sql),batch:async(items:Stmt[])=>{
  if(raced){const f=raced;raced=null;f();}
  s.exec('BEGIN');try{for(const x of items)await x.run();s.exec('COMMIT');return [];}
  catch(e){s.exec('ROLLBACK');throw e;}
 }};
 const center=createCanonicalId<'center'>(),otherCenter=createCanonicalId<'center'>(),
  student=createCanonicalId<'student_profile'>(),mission=createCanonicalId<'learning_mission'>(),
  actor=createCanonicalId<'access_user'>();
 s.prepare('INSERT INTO centers(id) VALUES(?)').run(center);
 s.prepare('INSERT INTO centers(id) VALUES(?)').run(otherCenter);
 s.prepare('INSERT INTO student_profiles VALUES(?)').run(student);
 s.prepare('INSERT INTO access_users VALUES(?)').run(actor);
 s.prepare('INSERT INTO learning_missions VALUES(?,?,?,?)').run(mission,'ART-001','Line art','ACTIVE');
 s.exec('ALTER TABLE learning_missions ADD COLUMN category TEXT');
 s.prepare('INSERT INTO student_center_affiliations VALUES(?,?)').run(student,center);
 const ctx={requestId:createCanonicalId<'request'>(),environment:'development',
  actor:{actorType:'user',actorId:actor,subject:'qa'}} as RequestContext;
 let allowed=true;
 const access={authorize:(_:string,who:string,which:string)=>{
  if(!allowed||who!==actor||which!==center)return Promise.reject(new Error('DENIED_CENTER'));
  return Promise.resolve();
 }};
 const svc=new StudentMissionAssignmentService(db as unknown as D1Database,access);
 const cmd=(char:string)=>({idempotencyKeyHash:char.repeat(64),requestFingerprint:char.repeat(64)});
 const seed={centerId:center,studentId:student,missionId:mission};
 return {s,db,ctx,svc,center,otherCenter,student,mission,actor,cmd,seed,
  deny:()=>{allowed=false},race:(fn:()=>void)=>{raced=fn;}};
}
void describe('PAP-1208 independent StudentMissionAssignment Core',()=>{
 void it('persists one assignment with atomic audit, receipt and idempotent readback',async()=>{
  const x=setup(),a=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  expect(a).toMatchObject({centerId:x.center,studentId:x.student,status:'ASSIGNED',version:1,missionCodeSnapshot:'ART-001'});
  expect((await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')})).id).toBe(a.id);
  expect(await x.svc.get(x.ctx,x.center,a.id)).toMatchObject({id:a.id});
  expect((await x.svc.list(x.ctx,x.center)).map(y=>y.id)).toEqual([a.id]);
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:1});
  expect(x.s.prepare('SELECT count(*) n FROM command_receipts').get()).toMatchObject({n:1});
 });
 void it('refuses simultaneous duplicate but allows distinct context and after cancellation',async()=>{
  const x=setup(),first=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  await expect(x.svc.create(x.ctx,{...x.seed,...x.cmd('b')})).rejects.toThrow('MISSION_ASSIGNMENT_DUPLICATE_ACTIVE');
  const other=await x.svc.create(x.ctx,{...x.seed,contextKey:'class-2',...x.cmd('c')});
  expect(other.id).not.toBe(first.id);
  const cancelled=await x.svc.cancel(x.ctx,x.center,first.id,{expectedVersion:1,cancelReason:'Rescheduled',...x.cmd('d')});
  expect(cancelled).toMatchObject({status:'CANCELLED',version:2,cancelledReason:'Rescheduled'});
  const repeated=await x.svc.create(x.ctx,{...x.seed,...x.cmd('e')});
  expect(repeated.id).not.toBe(first.id);
  expect((await x.svc.list(x.ctx,x.center,{studentId:x.student}))).toHaveLength(3);
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:4});
 });
 void it('rejects wrong Center, unauthorized actor and inactive Mission',async()=>{
  const x=setup();
  await expect(x.svc.create(x.ctx,{...x.seed,centerId:x.otherCenter,...x.cmd('a')})).rejects.toThrow('DENIED_CENTER');
  x.deny();
  await expect(x.svc.create(x.ctx,{...x.seed,...x.cmd('b')})).rejects.toThrow('DENIED_CENTER');
  expect(x.s.prepare('SELECT count(*) n FROM student_mission_assignments').get()).toMatchObject({n:0});
  const y=setup();y.s.prepare("UPDATE learning_missions SET status='INACTIVE'").run();
  await expect(y.svc.create(y.ctx,{...y.seed,...y.cmd('a')})).rejects.toThrow('MISSION_ASSIGNMENT_MISSION_UNAVAILABLE');
 });
 void it('guards stale version and refuses terminal writes, preserves audit',async()=>{
  const x=setup(),r=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  const updated=await x.svc.update(x.ctx,x.center,r.id,{expectedVersion:1,contextLabel:'Art Wednesday',...x.cmd('b')});
  expect(updated).toMatchObject({version:2,contextLabel:'Art Wednesday'});
  await expect(x.svc.cancel(x.ctx,x.center,r.id,{expectedVersion:1,cancelReason:'Old',...x.cmd('c')}))
   .rejects.toThrow('MISSION_ASSIGNMENT_VERSION_CONFLICT');
  await x.svc.cancel(x.ctx,x.center,r.id,{expectedVersion:2,cancelReason:'Changed',...x.cmd('d')});
  await expect(x.svc.update(x.ctx,x.center,r.id,{expectedVersion:3,contextLabel:'Illegal',...x.cmd('e')}))
   .rejects.toThrow('MISSION_ASSIGNMENT_TERMINAL');
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:3});
 });
 void it('rolls back audit/receipt if another writer races the CAS',async()=>{
  const x=setup(),r=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  x.race(()=>{x.s.prepare('UPDATE student_mission_assignments SET version=2,updated_at=? WHERE id=?')
   .run('2026-10-30T00:00:00.000Z',r.id);});
  await expect(x.svc.update(x.ctx,x.center,r.id,{expectedVersion:1,contextLabel:'Should rollback',...x.cmd('b')}))
   .rejects.toThrow('MISSION_ASSIGNMENT_VERSION_CONFLICT');
  expect(x.s.prepare('SELECT context_label,version FROM student_mission_assignments WHERE id=?').get(r.id))
   .toMatchObject({context_label:null,version:2});
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:1});
  expect(x.s.prepare('SELECT count(*) n FROM command_receipts').get()).toMatchObject({n:1});
 });
});

void describe('PAP-1208 BO transport admission',()=>{
 void it('read route is Center-scoped and never falls back to catalog authoring permission',async()=>{
  const x=setup();const record=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  const {dispatchStudentMissionAssignmentTransport}=await import('../src/transport/bo/student-mission-assignment-transport');
  const principal={userId:x.actor};
  const seen:string[]=[];
  const access={
   authorizeSurfaceEntry:()=>Promise.resolve(),
   authorize:(_principal:unknown,permission:string,resource:{centerId:string})=>{
    assert.equal(resource.centerId,x.center);seen.push(permission);return Promise.resolve();
   },
  };
  const resp=await dispatchStudentMissionAssignmentTransport({DB:x.db} as unknown as Env,
   x.ctx,access as never,principal as never,{method:'GET',path:'learning/mission-assignments?centerId='+x.center});
  assert.equal(resp?.status,200);
  assert.deepStrictEqual((resp?.body.data as Array<{id:string}>).map(r=>r.id),[record.id]);
  assert.deepStrictEqual(seen,['student.mission_assignment.view']);
 });
 void it('BO access denial is fail-closed before service exposes assignments',async()=>{
  const x=setup();const {dispatchStudentMissionAssignmentTransport}=await import('../src/transport/bo/student-mission-assignment-transport');
  const access={authorizeSurfaceEntry:()=>Promise.resolve(),
   authorize:()=>Promise.reject(new Error('DENIED_BY_ROLE_OR_CENTER'))};
  await assert.rejects(dispatchStudentMissionAssignmentTransport({DB:x.db} as unknown as Env,x.ctx,
   access as never,{userId:x.actor} as never,
   {method:'GET',path:'learning/mission-assignments?centerId='+x.center}),
   (error:unknown)=>String(error).includes('DENIED_BY_ROLE_OR_CENTER'));
 });
});

void describe('PAP-1678 / PAP-1676 MISSION-ASSIGNMENT BO writer retirement',()=>{
 void it('denies BO Create/Edit/Cancel before Center/body/record reveal and without SQL mutation',async()=>{
  const x=setup(),record=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  const {dispatchStudentMissionAssignmentTransport:dispatch}=await import('../src/transport/bo/student-mission-assignment-transport');
  let entry=0,manage=0;
  const access={authorizeSurfaceEntry:()=>{entry++;return Promise.resolve()},authorize:()=>{manage++;return Promise.resolve()}};
  const samples=[
   {method:'POST',path:'learning/mission-assignments',body:{...x.seed},idempotencyKey:'pap1678-no-bo-create'},
   {method:'PUT',path:'learning/mission-assignments/'+record.id,body:{centerId:x.center,expectedVersion:1,contextLabel:'Should never persist'},idempotencyKey:'pap1678-no-bo-update'},
   {method:'POST',path:'learning/mission-assignments/'+record.id+'/cancel',body:{centerId:x.center,expectedVersion:1,reason:'Should never persist'},idempotencyKey:'pap1678-no-bo-cancel'},
   {method:'POST',path:'learning/mission-assignments',body:{...x.seed,centerId:x.otherCenter},idempotencyKey:'pap1678-no-foreign-center'},
   {method:'PUT',path:'learning/mission-assignments/'+x.otherCenter,body:{centerId:'forged',expectedVersion:1,contextLabel:'No leak'},idempotencyKey:'pap1678-no-foreign-id'},
   {method:'POST',path:'learning/mission-assignments/'+x.otherCenter+'/cancel',body:{centerId:x.otherCenter,expectedVersion:1,reason:'Do not reveal record'}},
  ];
  const beforeAudit=(x.s.prepare('SELECT count(*) AS n FROM audit_events').get() as {n:number}).n;
  const beforeReceipt=(x.s.prepare('SELECT count(*) AS n FROM command_receipts').get() as {n:number}).n;
  for(const request of samples){
   await assert.rejects(dispatch({DB:x.db} as unknown as Env,x.ctx,access as never,{userId:x.actor} as never,request),
    (e:unknown)=>{const q=e as {httpStatus?:number;message?:string};return q.httpStatus===403&&
     String(q.message).includes('BO_ASSIGNMENT_WRITER_RETIRED_USE_TOS');});
  }
  assert.equal(entry,samples.length);
  assert.equal(manage,0,'BO generic writes denied before any Center/manage service');
  expect(x.s.prepare('SELECT status,version,context_label FROM student_mission_assignments WHERE id=?').get(record.id))
    .toMatchObject({status:'ASSIGNED',version:1,context_label:null});
  assert.equal((x.s.prepare('SELECT count(*) AS n FROM audit_events').get() as {n:number}).n,beforeAudit);
  assert.equal((x.s.prepare('SELECT count(*) AS n FROM command_receipts').get() as {n:number}).n,beforeReceipt);
 });
 void it('preserves authenticated BO read of same historical Assignment and rejects missing BO surface',async()=>{
  const x=setup(),record=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  const {dispatchStudentMissionAssignmentTransport:dispatch}=await import('../src/transport/bo/student-mission-assignment-transport');
  const access={authorizeSurfaceEntry:()=>Promise.resolve(),authorize:(_p:unknown,key:string,res:{centerId:string})=>{
   assert.equal(key,'student.mission_assignment.view');assert.equal(res.centerId,x.center);
   return Promise.resolve();
  }};
  const result=await dispatch({DB:x.db} as unknown as Env,x.ctx,access as never,
   {userId:x.actor} as never,{method:'GET',path:'learning/mission-assignments/'+record.id+'?centerId='+x.center});
  assert.equal(result?.status,200);
  assert.equal((result?.body.data as {id:string}).id,record.id);
  const deny={authorizeSurfaceEntry:()=>Promise.reject(new Error('BO_SURFACE_NOT_ENTITLED'))};
  await assert.rejects(dispatch({DB:x.db} as unknown as Env,x.ctx,deny as never,
   {userId:x.actor} as never,{method:'POST',path:'learning/mission-assignments',body:{...x.seed}}),
    (e:unknown)=>String(e).includes('BO_SURFACE_NOT_ENTITLED'));
 });
});

void describe('PAP-1188 / PAP-1208 protected Assignment History transport',()=>{
 void it('returns redacted Create/Edit/Cancel history after real Center + BO reauthorization',async()=>{
  const x=setup(),{dispatchStudentMissionAssignmentTransport}=await import('../src/transport/bo/student-mission-assignment-transport');
  const row=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  await x.svc.update(x.ctx,x.center,row.id,{expectedVersion:1,contextLabel:'new private text',...x.cmd('b')});
  await x.svc.cancel(x.ctx,x.center,row.id,{expectedVersion:2,cancelReason:'private reason',...x.cmd('c')});
  const principal={userId:x.actor};
  let authorized=0;
  const access={
   authorizeSurfaceEntry:()=>{authorized++;return Promise.resolve();},
   authorizeSurface:()=>{authorized++;return Promise.resolve();},
   validatePrincipal:()=>{authorized++;return Promise.resolve();},
   authorize:async(_p:unknown,key:string,res:{centerId:string})=>{
    assert.equal(key,'student.mission_assignment.view');assert.equal(res.centerId,x.center);authorized++;return Promise.resolve();
   },
   getAuthorizedBoFeatureCenterScope:()=>Promise.resolve({global:false,centerIds:[x.center]}),
  };
  const request={method:'GET',path:'learning/mission-assignments/'+row.id+'/history?centerId='+x.center+'&limit=2'};
  const env={DB:x.db,APP_ENV:'development',STAFF_PASSWORD_PEPPER:'pap1188-mission-history-test-secret-32-or-more'} as unknown as Env;
  const first=await dispatchStudentMissionAssignmentTransport(env,x.ctx,access as never,principal as never,request);
  assert.equal(first?.status,200);
  const page=first?.body.data as {events:Array<{id:string;action:string;redacted:boolean}>,nextCursor:string|null};
  assert.equal(page.events.length,2);assert.equal(typeof page.nextCursor,'string');
  assert.equal(new Set(page.events.map(e=>e.id)).size,2,'first keyset page contains unique events');
  assert.equal(JSON.stringify(page).includes('private reason'),false);assert.equal(JSON.stringify(page).includes(x.actor),false);
  const second=await dispatchStudentMissionAssignmentTransport(env,x.ctx,access as never,principal as never,{
   method:'GET',path:request.path+'&cursor='+encodeURIComponent(page.nextCursor!),
  });
  const tail=(second?.body.data as {events:Array<{id:string;action:string}>}).events;
  assert.equal(tail.length,1);
  const events=[...page.events,...tail];
  assert.equal(new Set(events.map(x=>x.id)).size,3,'cursor pages must never duplicate');
  assert.deepStrictEqual(new Set(events.map(x=>x.action)),
   new Set(['Hủy giao nhiệm vụ','Cập nhật giao nhiệm vụ','Giao nhiệm vụ']));
  assert.ok(authorized>=8,'both reads rechecked Center and principal');
 });
 void it('blocks foreign Center, wrong historical provenance and revoked scope before disclosure',async()=>{
  const x=setup(),{dispatchStudentMissionAssignmentTransport}=await import('../src/transport/bo/student-mission-assignment-transport');
  const row=await x.svc.create(x.ctx,{...x.seed,...x.cmd('a')});
  const env={DB:x.db,APP_ENV:'development',STAFF_PASSWORD_PEPPER:'pap1188-mission-history-test-secret-32-or-more'} as unknown as Env;
  const principal={userId:x.actor},path='learning/mission-assignments/'+row.id+'/history?centerId='+x.center;
  let scope=[x.center];
  const access={
   authorizeSurfaceEntry:async()=>{},
   authorizeSurface:async()=>{},
   validatePrincipal:async()=>{},
   authorize:async()=>{},
   getAuthorizedBoFeatureCenterScope:()=>Promise.resolve({global:false,centerIds:scope}),
  };
  await assert.rejects(dispatchStudentMissionAssignmentTransport(env,x.ctx,
   access as never,principal as never,{method:'GET',path:path.replace(x.center,x.otherCenter)}),
   (e:unknown)=>String(e).includes('MISSION_ASSIGNMENT_NOT_FOUND'));
  scope=[];await assert.rejects(dispatchStudentMissionAssignmentTransport(env,x.ctx,access as never,principal as never,{method:'GET',path}),
   (e:unknown)=>String(e).includes('Mission history Center denied'));
  scope=[x.center];
  x.s.prepare("UPDATE audit_events SET payload_json=? WHERE subject_type='student_mission_assignment'").run(JSON.stringify({before:{centerId:x.otherCenter}}));
  await assert.rejects(dispatchStudentMissionAssignmentTransport(env,x.ctx,access as never,principal as never,{method:'GET',path}),
   (e:unknown)=>(e as {httpStatus:number}).httpStatus===409);
 });
});

void it('PAP-2394 classroom assignments reject non-Afterschool categories and atomic reclassification races without altering historical replay',async()=>{
 for(const category of ['Staff Training','MyTime']){
  const x=setup();
  try{
   x.s.prepare('UPDATE learning_missions SET category=?').run(category);
   await assert.rejects(x.svc.create(x.ctx,{...x.seed,...x.cmd('a')}),/MISSION_ASSIGNMENT_MISSION_UNAVAILABLE/);
   assert.equal(x.s.prepare('SELECT COUNT(*) n FROM audit_events').get()?.n,0);
   x.s.prepare("UPDATE learning_missions SET category='PINO Afterschool'").run();
   x.race(()=>{x.s.prepare('UPDATE learning_missions SET category=?').run(category)});
   await assert.rejects(x.svc.create(x.ctx,{...x.seed,...x.cmd('a')}),/MISSION_ASSIGNMENT_MISSION_UNAVAILABLE/);
   assert.equal(x.s.prepare('SELECT COUNT(*) n FROM student_mission_assignments').get()?.n,0);
   assert.equal(x.s.prepare('SELECT COUNT(*) n FROM command_receipts').get()?.n,0);
   x.s.prepare("UPDATE learning_missions SET category='PINO Afterschool'").run();
   const first=await x.svc.create(x.ctx,{...x.seed,...x.cmd('b')});
   x.s.prepare('UPDATE learning_missions SET category=?').run(category);
   assert.equal((await x.svc.create(x.ctx,{...x.seed,...x.cmd('b')})).id,first.id);
   assert.equal((await x.svc.get(x.ctx,x.center,first.id))?.id,first.id);
  }finally{x.s.close()}
 }
});
