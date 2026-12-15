import {strict as assert} from 'node:assert';
import {describe,it} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {dispatchFounderMissionAssignmentRead as read} from '../src/transport/founder/founder-mission-assignment-read';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import {DomainError} from '../src/platform/errors/domain-error';
import {ErrorCode} from '../src/platform/errors/error-codes';
import type {AccessPrincipal} from '../src/modules/access-control/domain/types';

const root='learning/mission-assignments';
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:'denied',category:'forbidden',httpStatus:403});
function setup(){
 const s=new DatabaseSync(':memory:');
 s.exec(`CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT NOT NULL);
 CREATE TABLE student_mission_assignments(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,mission_id TEXT,mission_code_snapshot TEXT,mission_name_snapshot TEXT,context_key TEXT,context_label TEXT,status TEXT,assigned_at TEXT,assigned_by_user_id TEXT,updated_at TEXT,updated_by_user_id TEXT,cancelled_at TEXT,cancelled_reason TEXT,version INTEGER);`);
 const center=createCanonicalId<'center'>(),other=createCanonicalId<'center'>(),inactive=createCanonicalId<'center'>(),student=createCanonicalId(),mission=createCanonicalId(),actor=createCanonicalId<'access_user'>(),id=createCanonicalId(),otherId=createCanonicalId(),at='2026-12-15T12:00:00Z';
 for(const c of [center,other,inactive])s.prepare('INSERT INTO centers VALUES(?,?)').run(c,c===inactive?'inactive':'active');
 for(const [a,c] of [[id,center],[otherId,other]] as const)s.prepare('INSERT INTO student_mission_assignments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(a,c,student,mission,'QA','QA Mission','context',null,'ASSIGNED',at,actor,at,actor,null,null,1);
 let founder=true,view=true;
 const calls:{sql:string;args:unknown[]}[]=[];
 class Stmt{
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args);}
  first<T>(){calls.push({sql:this.sql,args:this.args});return Promise.resolve((s.prepare(this.sql).get(...this.args as [])??null) as T|null);}
  all<T>(){calls.push({sql:this.sql,args:this.args});return Promise.resolve({results:s.prepare(this.sql).all(...this.args as []) as T[]});}
 }
 const db={prepare:(sql:string)=>{assert.match(sql,/^SELECT /);return new Stmt(sql);}};
 const env={APP_ENV:'staging',DB:db} as unknown as Env;
 const principal={userId:actor,externalSubject:'qa-founder',email:'qa@example.invalid'} as AccessPrincipal;
 const checks:string[]=[];
 const access={
  authorizeFounderHo(p:AccessPrincipal){checks.push('founder');assert.equal(p,principal);return founder?Promise.resolve():Promise.reject(denied());},
  authorize(p:AccessPrincipal,k:string,r:{centerId?:string}){checks.push('view:'+r.centerId);assert.equal(p,principal);assert.equal(k,'student.mission_assignment.view');return view?Promise.resolve():Promise.reject(denied());},
 };
 const invoke=(method='GET',path=root,body:unknown={centerId:center})=>read(env,{method,path,body},principal,access);
 return {s,env,center,other,inactive,student,mission,actor,id,otherId,calls,checks,invoke,denyFounder:()=>{founder=false;},denyView:()=>{view=false;}};
}
void describe('PAP-2865 isolated HO Assignment read',()=>{
 void it('returns exact canonical detail and Center list without writes',async()=>{
  const x=setup();
  try{
   const detail=await x.invoke('GET',root+'/'+x.id);
   assert.equal(detail?.status,200);
   const item=(detail?.body as {data:Record<string,unknown>}).data;
   assert.equal(item.id,x.id);assert.equal(item.centerId,x.center);assert.equal(item.studentId,x.student);assert.equal(item.missionId,x.mission);assert.equal(item.status,'ASSIGNED');assert.equal(item.version,1);assert.equal(item.assignedByUserId,x.actor);
   const list=await x.invoke('GET',root,{centerId:x.center,studentId:x.student,missionId:x.mission,status:'ASSIGNED',limit:1,offset:0});
   assert.deepEqual((list?.body as {data:unknown[]}).data,[item]);
   const other=await x.invoke('GET',root,{centerId:x.other});
   assert.equal((other?.body as {data:Record<string,unknown>[]}).data[0]?.id,x.otherId);
   const none=await x.invoke('GET',root,{centerId:x.center,limit:1,offset:1});
   assert.deepEqual((none?.body as {data:unknown[]}).data,[]);
   assert.equal(x.calls.length,8);
   assert.equal((x.s.prepare('SELECT COUNT(*) n FROM student_mission_assignments').get() as {n:number}).n,2);
  }finally{x.s.close();}
 });
 void it('requires Founder and existing permission before Assignment reads',async()=>{
  const x=setup();try{x.denyFounder();await assert.rejects(x.invoke(),{httpStatus:403});assert.deepEqual(x.checks,['founder']);assert.equal(x.calls.length,0);}finally{x.s.close();}
  const y=setup();try{y.denyView();await assert.rejects(y.invoke(),{httpStatus:403});assert.equal(y.calls.length,0);}finally{y.s.close();}
 });
 void it('never reveals assignment in the wrong or inactive selected Center',async()=>{
  const x=setup();try{await assert.rejects(x.invoke('GET',root+'/'+x.id,{centerId:x.other}),{httpStatus:404});await assert.rejects(x.invoke('GET',root,{centerId:x.inactive}),{httpStatus:404});await assert.rejects(x.invoke('GET',root,{centerId:createCanonicalId()}),{httpStatus:404});}finally{x.s.close();}
 });
 void it('fails closed on writes, unknown routes and invalid filters',async()=>{
  const x=setup();try{
   for(const method of ['POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])await assert.rejects(x.invoke(method),{httpStatus:405});
   for(const body of [null,[],{}, {centerId:'invalid'}, {centerId:x.center,limit:0}, {centerId:x.center,limit:101},{centerId:x.center,limit:'1'},{centerId:x.center,offset:10001},{centerId:x.center,status:'COMPLETED'},{centerId:x.center,studentId:'bad'},{centerId:x.center,includePrivate:true}])await assert.rejects(x.invoke('GET',root,body),{httpStatus:400});
   await assert.rejects(x.invoke('GET',root+'/'+x.id,{centerId:x.center,limit:1}),{httpStatus:400});
   for(const path of [root+'/not-an-id',root+'/'+x.id+'/history',root+'?centerId='+x.center,'/'+root])assert.equal(await x.invoke('GET',path),null);
   assert.equal(x.calls.length,0);
  }finally{x.s.close();}
 });
 void it('is not admitted in production',async()=>{
  const x=setup();try{Object.assign(x.env,{APP_ENV:'production'});await assert.rejects(x.invoke(),{httpStatus:404});assert.equal(x.calls.length,0);assert.equal(x.checks.length,0);}finally{x.s.close();}
 });
});
