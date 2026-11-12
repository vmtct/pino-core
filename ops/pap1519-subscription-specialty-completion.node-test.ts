/** PAP-1519 / PAP-1491 SPEC-UNLOCK: synthetic local SQLite transaction proof, never remote D1. */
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
import {SubscriptionSpecialtyCompletionService} from '../src/modules/membership/application/subscription-specialty-completion-service';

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
  CREATE TABLE learning_specialty_v2_mission_links(specialty_id TEXT,mission_id TEXT);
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
 const completion=new SubscriptionSpecialtyCompletionService(db,()=>new Date('2026-11-10T09:00:00.000Z'));
 const count=(table:string)=>(s.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {n:number}).n;
 return {s,db,service,completion,count};
}
const proof=(key:string,fp='b')=>({idempotencyKeyHash:key.repeat(64),requestFingerprint:fp.repeat(64)});
const grant=(specialtyId:string)=>({specialtyId,effectiveFrom:'2026-11-10',expectedVersion:0});
void test('PAP-1519 Completion tick writes exactly one CAS state, immutable event, audit, replay',async()=>{
 const x=fixture(),subject=await x.service.subject(subA,center);
 const g=await x.service.grant(context,actor,subject,grant(specA),proof('a'));
 const updated=await x.completion.complete(context,actor,subject,g.id,
  {completed:true,expectedVersion:1},proof('c'));
 assert.equal(updated.completed,true);
 assert.equal(updated.version,2);
 assert.equal(updated.completedByUserId,actor);
 assert.equal(updated.completedAt,'2026-11-10T09:00:00.000Z');
 assert.deepEqual(await x.completion.complete(context,actor,subject,g.id,
  {completed:true,expectedVersion:1},proof('c')),updated);
 const read=await x.service.read(subject);
 assert.equal(read.grants[0]?.completed,true);
 assert.equal(x.count('subscription_specialty_grants'),1);
 assert.equal(x.count('subscription_specialty_grant_events'),2);
 assert.equal(x.count('audit_events'),2);
 assert.equal(x.count('command_receipts'),2);
 await assert.rejects(x.completion.complete(context,actor,subject,g.id,
  {completed:true,expectedVersion:1},proof('d')),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===409);
 assert.equal(x.count('subscription_specialty_grant_events'),2);
 x.s.close();
});
void test('PAP-1519 uncheck allowed before dependent grant; CAS and next-grant policy remain bounded',async()=>{
 const x=fixture(),subject=await x.service.subject(subA,center);
 const g=await x.service.grant(context,actor,subject,grant(specA),proof('a'));
 await x.completion.complete(context,actor,subject,g.id,{completed:true,expectedVersion:1},proof('c'));
 const later=new SubscriptionSpecialtyCompletionService(x.db,()=>new Date('2026-11-10T10:00:00.000Z'));
 const corrected=await later.complete(context,actor,subject,g.id,
  {completed:false,expectedVersion:2},proof('d'));
 assert.equal(corrected.completed,false);
 assert.equal(corrected.completedAt,null);
 assert.equal(corrected.completedByUserId,null);
 assert.equal(corrected.version,3);
 assert.equal(x.count('subscription_specialty_grant_events'),3);
 x.s.close();
});
void test('PAP-1519 refuses uncheck after dependent Grant and protects other Subscriptions',async()=>{
 const x=fixture(),subject=await x.service.subject(subA,center);
 x.s.prepare('INSERT INTO learning_specialty_v2_prerequisites VALUES(?,?)').run(specB,specA);
 const g=await x.service.grant(context,actor,subject,grant(specA),proof('a'));
 await x.completion.complete(context,actor,subject,g.id,{completed:true,expectedVersion:1},proof('c'));
 await x.service.grant(context,actor,subject,grant(specB),proof('d'));
 const later=new SubscriptionSpecialtyCompletionService(x.db,()=>new Date('2026-11-10T10:00:00.000Z'));
 await assert.rejects(later.complete(context,actor,subject,g.id,
  {completed:false,expectedVersion:2},proof('e')),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===409);
 const final=await x.service.read(subject);
 assert.equal(final.grants.find(g=>g.specialtyId===specA)?.completed,true);
 assert.equal(x.count('subscription_specialty_grant_events'),3);
 assert.equal(x.count('command_receipts'),3);
 await assert.rejects(x.service.grant(context,actor,await x.service.subject(subB,center),
  grant(specB),proof('f')),(e:unknown)=>e instanceof DomainError&&e.httpStatus===409);
 x.s.close();
});
void test('PAP-1519 denies future Grants, invalid payload, inactive subscription, Center and stale CAS',async()=>{
 const x=fixture(),subject=await x.service.subject(subA,center);
 const g=await x.service.grant(context,actor,subject,grant(specA),proof('a'));
 await assert.rejects(x.completion.complete(context,actor,subject,g.id,
  {completed:1,expectedVersion:1},proof('c')),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===400);
 await assert.rejects(x.completion.complete(context,actor,subject,g.id,
  {completed:true,expectedVersion:3},proof('d')),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===409);
 await assert.rejects(x.completion.complete(context,actor,subject,g.id,
  {completed:true,expectedVersion:1,missionProgress:100},proof('e')),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===400);
 await assert.rejects(x.service.subject(subA,id(99)),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===404);
 x.s.prepare("UPDATE subscriptions SET lifecycle='DRAFT' WHERE id=?").run(subA);
 await assert.rejects(x.completion.complete(context,actor,await x.service.subject(subA,center),
  g.id,{completed:true,expectedVersion:1},proof('f')),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===409);
 x.s.prepare("UPDATE subscriptions SET lifecycle='ACTIVE' WHERE id=?").run(subA);
 const future=await x.service.grant(context,actor,subject,
  {specialtyId:specB,effectiveFrom:'2026-11-16',expectedVersion:0},proof('1'));
 await assert.rejects(x.completion.complete(context,actor,subject,future.id,
  {completed:true,expectedVersion:1},proof('2')),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===409);
 assert.equal(x.count('audit_events'),2);
 x.s.close();
});
void test('PAP-1519 BO PATCH demands real Manager/Founder authorized Center before mutate',async()=>{
 const x=fixture(),subject=await x.service.subject(subA,center);
 const g=await x.service.grant(context,actor,subject,grant(specA),proof('a'));
 const principal={userId:parseCanonicalId<'access_user'>(actor),staffMemberId:null,
  externalProvider:'local_password' as const,externalSubject:'synthetic-only',email:'fixture@example.invalid'};
 const env={DB:x.db} as unknown as Env;
 const path=`subscriptions/${subA}/specialty-grants/${g.id}/completion`;
 const request={method:'PATCH',path,resource:{centerId:center},body:{completed:true,expectedVersion:1},idempotencyKey:'key-1'};
 const denying={
  hasFounderCenterAuthority:()=>Promise.resolve(false),
  authorizeSurface:()=>Promise.resolve(),
  authorize:()=>Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,
   message:'no mutation entitlement',category:'forbidden',httpStatus:403}))
 } as unknown as AccessService;
 await assert.rejects(dispatchSubscriptionSpecialtyGrantTransport(env,context,denying,principal,request),
  (e:unknown)=>e instanceof DomainError&&e.httpStatus===403);
 assert.equal(x.count('subscription_specialty_grant_events'),1);
 const founder={
  hasFounderCenterAuthority:()=>Promise.resolve(true),
  authorizeSurface:()=>Promise.reject(new Error('Founder must not inherit Manager grant')),
  authorize:()=>Promise.reject(new Error('Founder must not require Manager permission'))
 } as unknown as AccessService;
 const positive=await dispatchSubscriptionSpecialtyGrantTransport(env,context,founder,principal,request);
 assert.equal(positive?.status,200);
 assert.equal(x.count('subscription_specialty_grant_events'),2);
 assert.equal(x.count('command_receipts'),2);
 x.s.close();
});
