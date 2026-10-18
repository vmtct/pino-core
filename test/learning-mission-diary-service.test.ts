import {describe,it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import type {RequestContext} from '../src/app/request-context';
import {MissionDiaryService} from '../src/modules/learning-mission/application/mission-diary-service';
function setup(){
 const s=new DatabaseSync(':memory:');
 s.exec(readFileSync(new URL('../migrations/0119_learning_mission_diaries_greenfield.sql',import.meta.url),'utf8'));
 s.exec('CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER); CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));');
 class Stmt{
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args);}
  async first<T>(){return (s.prepare(this.sql).get(...this.args as [])??null) as T|null;}
  async all<T>(){return {results:s.prepare(this.sql).all(...this.args as []) as T[]};}
  async run(){return s.prepare(this.sql).run(...this.args as []);}
 }
 let beforeCommit:(()=>void)|null=null;
 const db={prepare:(sql:string)=>new Stmt(sql),batch:async(items:Stmt[])=>{if(beforeCommit){const cb=beforeCommit;beforeCommit=null;cb();}s.exec('BEGIN');try{for(const x of items)await x.run();s.exec('COMMIT');return [];}catch(e){s.exec('ROLLBACK');throw e;}}};
 const ctx={requestId:createCanonicalId<'request'>(),environment:'development',actor:{actorType:'user',actorId:createCanonicalId<'access_user'>(),subject:'teacher'}} as RequestContext;
 let denied=false;const authority={authorize:async()=>{if(denied)throw Error('FORBIDDEN');}};
 const svc=new MissionDiaryService(db as unknown as D1Database,authority,()=>new Date('2026-10-18T09:41:00.000Z'));
 const key=(x:string)=>({idempotencyKeyHash:x.repeat(64),requestFingerprint:x.repeat(64)});
 const input={studentId:'student-1',teachingContextKey:'session-1',missionCodeSnapshot:'ART_01',missionNameSnapshot:'Line Study',...key('a')};
 return {s,ctx,svc,key,input,deny:()=>{denied=true;},beforeCommit:(fn:()=>void)=>{beforeCommit=fn;}};
}
describe('PAP-724 two-phase Diary',()=>{
 it('registers once and replays without duplicate audit',async()=>{
  const x=setup(),r=await x.svc.register(x.ctx,x.input);
  expect(r).toMatchObject({status:'REGISTERED',mission_completed:null,version:1});
  expect((await x.svc.register(x.ctx,x.input)).id).toBe(r.id);
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:1});
 });
 it.each([true,false])('closes same row with completed=%s',async completed=>{
  const x=setup(),r=await x.svc.register(x.ctx,x.input);
  const result=await x.svc.close(x.ctx,r.id,{...x.key('b'),expectedVersion:1,missionCompleted:completed});
  expect(result).toMatchObject({id:r.id,status:'CLOSED',mission_completed:completed?1:0,version:2});
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:2});
 });
 it('rejects duplicate logical registration atomically',async()=>{
  const x=setup();await x.svc.register(x.ctx,x.input);
  await expect(x.svc.register(x.ctx,{...x.input,...x.key('c')})).rejects.toThrow('DIARY_ALREADY_REGISTERED');
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:1});
 });
 it('rejects wrong version, missing outcome, and denied write',async()=>{
  const x=setup(),r=await x.svc.register(x.ctx,x.input);
  await expect(x.svc.close(x.ctx,r.id,{...x.key('d'),expectedVersion:1,missionCompleted:null as never})).rejects.toThrow('DIARY_OUTCOME_REQUIRED');
  await expect(x.svc.close(x.ctx,r.id,{...x.key('e'),expectedVersion:7,missionCompleted:true})).rejects.toThrow('DIARY_VERSION_CONFLICT');
  x.deny();await expect(x.svc.register(x.ctx,{...x.input,...x.key('f'),teachingContextKey:'session-2'})).rejects.toThrow('FORBIDDEN');
 });
});
