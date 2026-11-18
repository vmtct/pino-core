/** PAP-1518 / PAP-1491 SPEC-UNLOCK: synthetic local SQLite transaction proof, never remote D1. */
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import type {RequestContext} from '../src/app/request-context';
import {parseCanonicalId} from '../src/platform/ids/canonical-id';
import {DomainError} from '../src/platform/errors/domain-error';
import {ErrorCode} from '../src/platform/errors/error-codes';
import type {AccessService} from '../src/modules/access-control/application/access-service';
import {dispatchSubscriptionSpecialtyGrantTransport} from '../src/transport/bo/subscription-specialty-grant-transport';
import {createRequestContext} from '../src/app/request-context';
import {SubscriptionSpecialtyGrantService} from '../src/modules/membership/application/subscription-specialty-grant-service';

const id=(i:number)=>`019a0f22-1111-7111-8111-${String(i).padStart(12,'0')}`;
const actor=id(1),center=id(2),student=id(3),path=id(4),subA=id(5),specA=id(6),specB=id(7),subB=id(8);
const clock=()=>new Date('2026-11-10T08:00:00.000Z');
const context:RequestContext={...createRequestContext('staging'),
 actor:{actorType:'user',actorId:parseCanonicalId<'access_user'>(actor),
 subject:'synthetic-test-only',email:'fixture@example.invalid'}};
function fixture(){
 const s=new DatabaseSync(':memory:');
 s.exec(`
  PRAGMA foreign_keys=ON;
  CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT);
  CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT NOT NULL);
  CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT NOT NULL);
  CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT,
     PRIMARY KEY(student_profile_id,center_id));
  CREATE TABLE path_programs(id TEXT PRIMARY KEY);
  CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT NOT NULL,
     path_program_id TEXT NOT NULL,lifecycle TEXT NOT NULL,
     service_starts_on TEXT,contractual_ends_on TEXT);
  CREATE TABLE learning_specialties_v2(id TEXT PRIMARY KEY,path_program_id TEXT NOT NULL,
     status TEXT NOT NULL,name TEXT NOT NULL,description TEXT,tags_json TEXT NOT NULL DEFAULT '[]',
     version INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
  CREATE TABLE learning_specialty_v2_levels(id TEXT PRIMARY KEY,specialty_id TEXT,sort_order INTEGER,name TEXT);
  CREATE TABLE learning_specialty_v2_mission_links(specialty_id TEXT,mission_id TEXT,level_id TEXT);
  CREATE TABLE learning_specialty_v2_prerequisites(specialty_id TEXT,prerequisite_specialty_id TEXT,
     PRIMARY KEY(specialty_id,prerequisite_specialty_id));
  CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT NOT NULL,
     idempotency_key_hash TEXT NOT NULL,request_fingerprint TEXT NOT NULL,
     subject_id TEXT NOT NULL,result_json TEXT NOT NULL,completed_at TEXT NOT NULL,
     UNIQUE(command_scope,idempotency_key_hash));
  CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,
     actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,
     outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);
 `);
 s.exec(readFileSync(new URL('../migrations/0177_subscription_specialty_grant_completion.sql',import.meta.url),'utf8'));
 s.prepare("INSERT INTO access_users VALUES(?,'active')").run(actor);
 s.prepare("INSERT INTO centers VALUES(?,'active')").run(center);
 s.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").run(student);
 s.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);
 s.prepare('INSERT INTO path_programs VALUES(?)').run(path);
 s.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,'ACTIVE','2026-11-10','2027-11-10')").run(subA,center,student,path);
 s.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,'ACTIVE','2026-11-10','2027-11-10')").run(subB,center,student,path);
 for(const [i,name] of [[specA,'Art Intro'],[specB,'Art Advanced']] as const)
  s.prepare("INSERT INTO learning_specialties_v2 (id,path_program_id,status,name,tags_json,created_at,updated_at) VALUES(?,?,'ACTIVE',?,'[]',?,?)")
   .run(i,path,name,clock().toISOString(),clock().toISOString());
 class Stmt {
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args);}
  first<T>(){return Promise.resolve((s.prepare(this.sql).get(...this.args as [])??null) as T|null);}
  all<T>(){return Promise.resolve({results:s.prepare(this.sql).all(...this.args as []) as T[]});}
  run(){return Promise.resolve(s.prepare(this.sql).run(...this.args as []));}
 }
 const db={prepare:(sql:string)=>new Stmt(sql),
  async batch(statements:Stmt[]){
   s.exec('BEGIN');
   try{const values=[];for(const statement of statements)values.push(await statement.run());
    s.exec('COMMIT');return values;
   }catch(error){s.exec('ROLLBACK');throw error;}
  }} as unknown as D1Database;
 const service=new SubscriptionSpecialtyGrantService(db,clock);
 const count=(table:string)=>(s.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {n:number}).n;
 return {s,db,service,count};
}
const proof=(key:string,fp='b')=>({idempotencyKeyHash:key.repeat(64),requestFingerprint:fp.repeat(64)});
const grant=(specialtyId:string)=>({specialtyId,effectiveFrom:'2026-11-10',expectedVersion:0});
void test('PAP-1518 selected Center must equal durable Subscription Center; NULL legacy denied',async()=>{
 const x=fixture();
 await assert.rejects(x.service.subject(subA,id(99)),(e:unknown)=>e instanceof DomainError && e.httpStatus===404);
 x.s.prepare('UPDATE subscriptions SET center_id=NULL WHERE id=?').run(subA);
 await assert.rejects(x.service.subject(subA,center),(e:unknown)=>e instanceof DomainError && e.httpStatus===404);
 assert.equal(x.count('subscription_specialty_grants'),0);
 x.s.close();
});
void test('PAP-1518 atomic Grant+event+audit+receipt, same-key replay is exactly one row',async()=>{
 const x=fixture(),subject=await x.service.subject(subA,center);
 const first=await x.service.grant(context,actor,subject,grant(specA),proof('a'));
 assert.equal(first.subscriptionId,subA);
 assert.equal(first.version,1);assert.equal(first.completed,false);
 assert.deepEqual(await x.service.grant(context,actor,subject,grant(specA),proof('a')),first);
 assert.equal(x.count('subscription_specialty_grants'),1);
 assert.equal(x.count('subscription_specialty_grant_events'),1);
 assert.equal(x.count('audit_events'),1);
 assert.equal(x.count('command_receipts'),1);
 const read=await x.service.read(subject);
 assert.equal(read.grants[0]?.id,first.id);
 assert.equal(read.catalog.find(v=>v.id===specA)?.alreadyGranted,true);
 await assert.rejects(x.service.grant(context,actor,subject,grant(specA),proof('a','c')),(e:unknown)=>e instanceof DomainError && e.httpStatus===409);
 assert.equal(x.count('command_receipts'),1);
 x.s.close();
});
void test('PAP-1518 same-Subscription prerequisites and no cross-Subscription inheritance',async()=>{
 const x=fixture();
 x.s.prepare('INSERT INTO learning_specialty_v2_prerequisites VALUES(?,?)').run(specB,specA);
 const a=await x.service.subject(subA,center),b=await x.service.subject(subB,center);
 await assert.rejects(x.service.grant(context,actor,a,grant(specB),proof('c')),(e:unknown)=>e instanceof DomainError && e.httpStatus===409);
 assert.equal(x.count('audit_events'),0);
 const g=await x.service.grant(context,actor,a,grant(specA),proof('d'));
 await assert.rejects(x.service.grant(context,actor,a,grant(specB),proof('e')),(e:unknown)=>e instanceof DomainError && e.httpStatus===409);
 x.s.prepare('UPDATE subscription_specialty_grants SET completed=1,completed_at=?,completed_by_user_id=?,version=2,updated_at=?,updated_by_user_id=? WHERE id=?')
  .run('2026-11-10T09:00:00.000Z',actor,'2026-11-10T09:00:00.000Z',actor,g.id);
 await x.service.grant(context,actor,a,grant(specB),proof('f'));
 await assert.rejects(x.service.grant(context,actor,b,grant(specB),proof('1')),(e:unknown)=>e instanceof DomainError && e.httpStatus===409);
 assert.equal(x.count('subscription_specialty_grants'),2);
 assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
 x.s.close();
});
void test('PAP-1518 rejects backdates, extra fields, DRAFT subject and wrong Path',async()=>{
 const x=fixture(),subject=await x.service.subject(subA,center);
 await assert.rejects(x.service.grant(context,actor,subject,{...grant(specA),effectiveFrom:'2026-11-09'},proof('2')),(e:unknown)=>e instanceof DomainError && e.httpStatus===400);
 await assert.rejects(x.service.grant(context,actor,subject,{...grant(specA),studentId:student},proof('3')),(e:unknown)=>e instanceof DomainError && e.httpStatus===400);
 x.s.prepare("UPDATE subscriptions SET lifecycle='DRAFT' WHERE id=?").run(subA);
 await assert.rejects(x.service.grant(context,actor,await x.service.subject(subA,center),grant(specA),proof('4')),(e:unknown)=>e instanceof DomainError && e.httpStatus===409);
 x.s.prepare("UPDATE subscriptions SET lifecycle='ACTIVE' WHERE id=?").run(subA);
 x.s.prepare("UPDATE learning_specialties_v2 SET path_program_id=? WHERE id=?").run(id(99),specA);
 await assert.rejects(x.service.grant(context,actor,await x.service.subject(subA,center),grant(specA),proof('5')),(e:unknown)=>e instanceof DomainError && e.httpStatus===409);
 assert.equal(x.count('subscription_specialty_grants'),0);
 x.s.close();
});

void test('PAP-1518 BO transport denies wrong Center/role and keeps Founder real-Center read capability',async()=>{
 const x=fixture();
 const env={DB:x.db} as unknown as Env;
 const principal={userId:parseCanonicalId<'access_user'>(actor),staffMemberId:null,
  externalProvider:'local_password' as const,externalSubject:'synthetic-only',email:'fixture@example.invalid'};
 const request={method:'GET',path:`subscriptions/${subA}/specialties`,resource:{centerId:center}};
 const forbiddenAccess={
  hasFounderCenterAuthority:()=>Promise.resolve(false),
  authorizeSurface:()=>Promise.resolve(),
  authorize:()=>Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,
   message:'denied',category:'forbidden',httpStatus:403}))
 } as unknown as AccessService;
 await assert.rejects(dispatchSubscriptionSpecialtyGrantTransport(env,context,forbiddenAccess,principal,request),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===403);
 await assert.rejects(dispatchSubscriptionSpecialtyGrantTransport(env,context,forbiddenAccess,principal,{
  ...request,resource:{centerId:id(99)}
 }),(e:unknown)=>e instanceof DomainError&&e.httpStatus===404);
 const checked:string[]=[];
 const managerAccess={
  hasFounderCenterAuthority:()=>Promise.resolve(false),
  authorizeSurface:()=>{checked.push('BO');return Promise.resolve();},
  authorize:(_principal:unknown,permission:string)=>{checked.push(permission);return Promise.resolve();}
 } as unknown as AccessService;
 const read=await dispatchSubscriptionSpecialtyGrantTransport(env,context,managerAccess,principal,request);
 assert.equal(read?.status,200);
 assert.deepEqual(checked,['BO','membership.subscription.view']);
 const founderAccess={
  hasFounderCenterAuthority:()=>Promise.resolve(true),
  authorizeSurface:()=>Promise.reject(new Error('Founder incorrectly requires Manager grant')),
  authorize:()=>Promise.reject(new Error('Founder incorrectly requires Manager permission'))
 } as unknown as AccessService;
 assert.equal((await dispatchSubscriptionSpecialtyGrantTransport(env,context,founderAccess,principal,request))?.status,200);
 assert.equal(x.count('subscription_specialty_grants'),0);
 x.s.close();
});

void test('PAP-1496 linked canonical detail is read-only, published and Center/Path-scoped',async()=>{
 const x=fixture(),env={DB:x.db} as unknown as Env;
 const principal={userId:parseCanonicalId<'access_user'>(actor),staffMemberId:null,
  externalProvider:'local_password' as const,externalSubject:'synthetic-only',email:'fixture@example.invalid'};
 const checked:string[]=[];
 const access={hasFounderCenterAuthority:()=>Promise.resolve(false),
  authorizeSurface:()=>{checked.push('BO');return Promise.resolve();},
  authorize:(_principal:unknown,permission:string)=>{checked.push(permission);return Promise.resolve();}
 } as unknown as AccessService;
 const deny={...access,authorize:()=>Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,
  message:'denied',category:'forbidden',httpStatus:403}))} as unknown as AccessService;
 const level=id(21),mission=id(22);
 x.s.prepare('INSERT INTO learning_specialty_v2_levels VALUES(?,?,?,?)').run(level,specB,1,'Level');
 x.s.prepare('INSERT INTO learning_specialty_v2_mission_links VALUES(?,?,?)').run(specB,mission,level);
 x.s.prepare('INSERT INTO learning_specialty_v2_prerequisites VALUES(?,?)').run(specB,specA);
 const req={method:'GET',path:'subscriptions/'+subA+'/specialties/'+specB,resource:{centerId:center}};
 const call=(request=req,a=access)=>dispatchSubscriptionSpecialtyGrantTransport(env,context,a,principal,request);
 const status=(n:number)=>(error:unknown)=>error instanceof DomainError&&error.httpStatus===n;
 const result=await call();
 assert.equal(result?.status,200);
 const dto=result?.body.data as {id:string;pathProgramId:string;status:string;prerequisiteIds:string[];levels:unknown[]};
 assert.equal(dto.id,specB);assert.equal(dto.pathProgramId,path);assert.equal(dto.status,'ACTIVE');
 assert.deepEqual(dto.prerequisiteIds,[specA]);assert.deepEqual(dto.levels,[{id:level,order:1,name:'Level',missionIds:[mission]}]);
 assert.deepEqual(checked,['BO','membership.subscription.view']);
 await assert.rejects(call(req,deny),status(403));
 await assert.rejects(call({...req,method:'POST'}),status(400));
 await assert.rejects(call({...req,resource:{centerId:id(99)}}),status(404));
 await assert.rejects(call({...req,path:'subscriptions/'+subA+'/specialties/'+id(99)}),status(404));
 x.s.prepare("UPDATE learning_specialties_v2 SET status='DRAFT' WHERE id=?").run(specB);
 await assert.rejects(call(),status(404));
 x.s.prepare("UPDATE learning_specialties_v2 SET status='ARCHIVED' WHERE id=?").run(specB);
 await assert.rejects(call(),status(404));
 x.s.prepare("UPDATE learning_specialties_v2 SET status='ACTIVE',path_program_id=? WHERE id=?").run(id(99),specB);
 await assert.rejects(call(),status(404));
 assert.equal(x.count('subscription_specialty_grants'),0);assert.equal(x.count('audit_events'),0);
 assert.equal(x.count('command_receipts'),0);
 x.s.close();
});
