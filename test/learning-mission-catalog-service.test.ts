import {describe,it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import type {RequestContext} from '../src/app/request-context';
import {MissionCatalogService} from '../src/modules/learning-mission/application/mission-catalog-service';
import {dispatchLearningMissionTransport} from '../src/transport/bo/learning-mission-transport';
function setup(){
 const s=new DatabaseSync(':memory:');
 s.exec(readFileSync(new URL('../migrations/0117_learning_mission_catalog_greenfield.sql',import.meta.url),'utf8'));
 s.exec('CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER); CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));');
 class Stmt{
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args);}
  first<T>(){return Promise.resolve((s.prepare(this.sql).get(...this.args as [])??null) as T|null);}
  all<T>(){return Promise.resolve({results:s.prepare(this.sql).all(...this.args as []) as T[]});}
  run(){return Promise.resolve(s.prepare(this.sql).run(...this.args as []));}
 }
 let beforeCommit:(()=>void)|null=null;
 const db={prepare:(sql:string)=>new Stmt(sql),batch:async(items:Stmt[])=>{if(beforeCommit){const run=beforeCommit;beforeCommit=null;run();}s.exec('BEGIN');try{for(const x of items)await x.run();s.exec('COMMIT');return [];}catch(e){s.exec('ROLLBACK');throw e;}}};
 const ctx={requestId:createCanonicalId<'request'>(),environment:'development',actor:{actorType:'user',actorId:createCanonicalId<'access_user'>(),subject:'test'}} as RequestContext;
 let blocked=false;const access={authorize:()=>blocked?Promise.reject(new Error('DENIED')):Promise.resolve()};
 const svc=new MissionCatalogService(db as unknown as D1Database,access);
 const key=(x:string)=>({idempotencyKeyHash:x.repeat(64),requestFingerprint:x.repeat(64)});
 const mission={code:'M-001',name:'Drawing',level:2,status:'ACTIVE' as const,plsValue:50,...key('a')};
 return {s,db,access,ctx,svc,key,mission,block:()=>{blocked=true;},beforeNextCommit:(fn:()=>void)=>{beforeCommit=fn;}};
}
describe('PAP-723 MissionCatalogService',()=>{
 it('creates durable audited record and replays idempotently',async()=>{
  const x=setup(),r=await x.svc.create(x.ctx,x.mission);
  expect(r).toMatchObject({code:'M-001',version:1,plsValue:50});
  expect((await x.svc.create(x.ctx,x.mission)).id).toBe(r.id);
  expect(x.s.prepare('select count(*) n from learning_missions').get()).toMatchObject({n:1});
  expect(x.s.prepare('select count(*) n from audit_events').get()).toMatchObject({n:1});
  expect(x.s.prepare('select count(*) n from command_receipts').get()).toMatchObject({n:1});
 });
 it('maps duplicate code to domain error, rolls back audit',async()=>{
  const x=setup();await x.svc.create(x.ctx,x.mission);
  await expect(x.svc.create(x.ctx,{...x.mission,...x.key('b'),code:'m-001'})).rejects.toThrow('MISSION_CODE_DUPLICATE');
  expect(x.s.prepare('select count(*) n from audit_events').get()).toMatchObject({n:1});
 });
 it('version-checks change and logs before/after',async()=>{
  const x=setup(),r=await x.svc.create(x.ctx,x.mission);
  const after=await x.svc.update(x.ctx,r.id as never,{...x.mission,...x.key('c'),expectedVersion:1,description:'First try',pathKeySnapshot:'unknown'});
  expect(after).toMatchObject({id:r.id,version:2,description:'First try',reconciliation:'PENDING'});
  await expect(x.svc.update(x.ctx,r.id as never,{...x.mission,...x.key('d'),expectedVersion:1})).rejects.toThrow('MISSION_VERSION_CONFLICT');
  expect(x.s.prepare('select count(*) n from audit_events').get()).toMatchObject({n:2});
 });
 it('requires permission before writing',async()=>{
  const x=setup();x.block();await expect(x.svc.create(x.ctx,x.mission)).rejects.toThrow('DENIED');
  expect(x.s.prepare('select count(*) n from learning_missions').get()).toMatchObject({n:0});
 });
 it('aborts raced update without fabricated audit or receipt',async()=>{
  const x=setup(),r=await x.svc.create(x.ctx,x.mission);
  x.beforeNextCommit(()=>{x.s.prepare('UPDATE learning_missions SET version=version+1 WHERE id=?').run(r.id);});
  await expect(x.svc.update(x.ctx,r.id as never,{...x.mission,...x.key('e'),name:'Race loser',expectedVersion:1})).rejects.toThrow('MISSION_VERSION_CONFLICT');
  expect(x.s.prepare('SELECT name,version FROM learning_missions WHERE id=?').get(r.id)).toMatchObject({name:'Drawing',version:2});
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:1});
  expect(x.s.prepare('SELECT count(*) n FROM command_receipts').get()).toMatchObject({n:1});
 });
});

describe('PAP-723 BO transport guard',()=>{
 it('returns canonical Mission list through authorized BO route',async()=>{
  const x=setup();await x.svc.create(x.ctx,x.mission);
  const principal={userId:(x.ctx.actor as {actorId:string}).actorId};
  const access={authorizeSurface:async()=>{},authorize:async()=>{}};
  const r=await dispatchLearningMissionTransport({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method:'GET',path:'learning/missions?search=M-001'});
  expect(r?.status).toBe(200);
  expect((r?.body.data as Array<{code:string}>)).toHaveLength(1);
 });
 it('returns 403 when actor identity cannot match principal',async()=>{
  const x=setup();const principal={userId:createCanonicalId<'access_user'>()};
  const access={authorizeSurface:async()=>{},authorize:async()=>{}};
  await expect(dispatchLearningMissionTransport({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method:'GET',path:'learning/missions'}))
   .rejects.toMatchObject({httpStatus:403});
 });
 it('returns 404 for a missing canonical Mission',async()=>{
  const x=setup(),principal={userId:(x.ctx.actor as {actorId:string}).actorId};
  const access={authorizeSurface:async()=>{},authorize:async()=>{}};
  await expect(dispatchLearningMissionTransport({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method:'GET',path:'learning/missions/'+createCanonicalId<'learning_mission'>()}))
   .rejects.toMatchObject({httpStatus:404});
 });
});
