import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {PathDiaryService} from '../src/modules/learning-mission/application/path-diary-service.ts';
function setup(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('PRAGMA foreign_keys=ON');
 sqlite.exec(readFileSync(new URL('../migrations/0152_learning_path_diaries_v18b.sql',import.meta.url),'utf8'));
 sqlite.exec("CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),schema_version INTEGER);"+
 "CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));");
 class Statement{
  constructor(sql,args=[]){this.sql=sql;this.args=args;}
  bind(...args){return new Statement(this.sql,args);}
  first(){return Promise.resolve(sqlite.prepare(this.sql).get(...this.args)??null);}
  all(){return Promise.resolve({results:sqlite.prepare(this.sql).all(...this.args)});}
  run(){return Promise.resolve(sqlite.prepare(this.sql).run(...this.args));}
 }
 let racing=null;
 const db={prepare:sql=>new Statement(sql),batch:async statements=>{
   if(racing){const fn=racing;racing=null;fn(sqlite);}
   sqlite.exec('BEGIN');
   try{for(const st of statements)await st.run();sqlite.exec('COMMIT');return [];}
   catch(e){sqlite.exec('ROLLBACK');throw e;}
 }};
 const ctx={requestId:'request-0001',environment:'development',
  actor:{actorType:'user',actorId:'teacher-01',subject:'local-test'}};
 let deny=false,evidence=0;
 const access={authorize:async()=>{if(deny)throw new Error('FORBIDDEN')},
  resolveMission:async(_ctx,_scope,selection)=>selection,
  countConfirmedEvidence:async()=>evidence};
 const svc=new PathDiaryService(db,access,()=>new Date('2026-10-20T05:00:00.000Z'));
 let idx=0;
 const key=()=>{idx++;return {idempotencyKeyHash:idx.toString(16).padStart(64,'0'),
  requestFingerprint:(idx+100).toString(16).padStart(64,'0')}};
 const registration=()=>({...key(),centerId:'center-01',studentId:'student-01',teachingContextKey:'class-2026-10-20',
  pathKey:'ART',mission:{id:'selected-01',missionId:null,code:'ART-001',name:'First Color'}});
 const count=t=>sqlite.prepare('SELECT count(*) AS n FROM '+t).get().n;
 return {svc,sqlite,ctx,access,key,registration,count,setDenied:v=>{deny=v},
  setEvidence:v=>{evidence=v},beforeNextBatch:fn=>{racing=fn}};
}
test('register, readback, idempotency, scoped center, audited receipt',async()=>{
 const x=setup(),req=x.registration();
 const a=await x.svc.register(x.ctx,req);
 assert.equal(a.status,'REGISTERED');assert.equal(a.version,1);
 assert.equal(a.centerId,'center-01');assert.equal(a.registeredAt,'2026-10-20T05:00:00.000Z');
 assert.equal(a.registeredByUserId,'teacher-01');assert.equal(a.runningClassId,null);
 assert.equal(a.closedAt,null);assert.equal(a.closedByUserId,null);
 assert.equal(a.missions.length,1);assert.equal(a.missions[0].completed,null);
 assert.equal((await x.svc.register(x.ctx,req)).id,a.id);
 assert.equal((await x.svc.get(x.ctx,a.id,'wrong-center')),null);
 assert.equal(x.count('learning_path_diaries'),1);assert.equal(x.count('command_receipts'),1);
 assert.equal(x.count('audit_events'),1);x.sqlite.close();
});
test('PAP-2275 re-register reuses the same open Diary without changing its version or identity',async()=>{
 const x=setup(),firstRequest={...x.registration(),runningClassId:'class-01',teachingContextKey:'class-01:2026-10-20'};
 const first=await x.svc.register(x.ctx,firstRequest);
 const second=await x.svc.register(x.ctx,{...x.registration(),runningClassId:'class-01',teachingContextKey:'class-01:2026-10-20'});
 assert.equal(second.id,first.id);assert.equal(second.version,1);assert.equal(second.registeredAt,first.registeredAt);
 assert.equal(second.registeredByUserId,first.registeredByUserId);
 assert.equal(x.count('learning_path_diaries'),1);assert.equal(x.count('command_receipts'),2);
 assert.equal(x.count('audit_events'),2);
 assert.equal(x.sqlite.prepare("SELECT count(*) n FROM audit_events WHERE action='learning.path_diary_reused'").get().n,1);
 x.sqlite.close();
});
test('PAP-2275 resolve returns exact occurrence state and hides Center mismatch',async()=>{
 const x=setup(),scope={centerId:'center-01',studentId:'student-01',runningClassId:'class-01',
  teachingContextKey:'class-01:2026-10-20',pathKey:'ART'};
 const created=await x.svc.register(x.ctx,{...x.registration(),...scope});
 const open=await x.svc.resolveByOccurrence(x.ctx,scope);
 assert.equal(open.state,'REGISTERED');assert.equal(open.diary.id,created.id);
 const closed=await x.svc.close(x.ctx,created.id,'center-01',
  {...x.key(),expectedVersion:1,interest:3,notes:'Submitted'});
 assert.equal(closed.status,'CLOSED');
 const submitted=await x.svc.resolveByOccurrence(x.ctx,scope);
 assert.equal(submitted.state,'ALREADY_SUBMITTED');assert.equal(submitted.diary.id,created.id);
 assert.deepEqual(await x.svc.resolveByOccurrence(x.ctx,{...scope,centerId:'center-02'}),
  {state:'NOT_FOUND',diary:null});
 x.sqlite.close();
});
test('PAP-2275 separate teaching dates and Paths remain separate Diary identities',async()=>{
 const x=setup(),base={centerId:'center-01',studentId:'student-01',runningClassId:'class-01',pathKey:'ART',
  teachingContextKey:'class-01:2026-10-20'};
 const first=await x.svc.register(x.ctx,{...x.registration(),...base});
 const nextDate=await x.svc.register(x.ctx,{...x.registration(),...base,teachingContextKey:'class-01:2026-10-21'});
 const nextPath=await x.svc.register(x.ctx,{...x.registration(),...base,pathKey:'MUSIC'});
 assert.notEqual(nextDate.id,first.id);assert.notEqual(nextPath.id,first.id);
 assert.notEqual(nextDate.id,nextPath.id);assert.equal(x.count('learning_path_diaries'),3);
 const resolved=await x.svc.resolveByOccurrence(x.ctx,{...base,teachingContextKey:'class-01:2026-10-21'});
 assert.equal(resolved.diary.id,nextDate.id);x.sqlite.close();
});
test('PAP-2275 a different Center cannot learn the Diary identity through register reuse',async()=>{
 const x=setup(),scope={runningClassId:'class-01',teachingContextKey:'class-01:2026-10-20'};
 const first=await x.svc.register(x.ctx,{...x.registration(),...scope});
 await assert.rejects(x.svc.register(x.ctx,{...x.registration(),...scope,centerId:'center-02'}),
  error=>error.code==='DIARY_NOT_FOUND');
 assert.equal(x.count('learning_path_diaries'),1);assert.equal(x.count('command_receipts'),1);
 assert.equal((await x.svc.get(x.ctx,first.id,'center-02')),null);
 x.sqlite.close();
});
test('PAP-2275 race loser rereads and reuses the committed occurrence instead of duplicating it',async()=>{
 const x=setup(),req={...x.registration(),runningClassId:'class-01',teachingContextKey:'class-01:2026-10-20'};
 const winner='winner-diary-001';
 x.beforeNextBatch(db=>db.prepare('INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,running_class_id,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(winner,req.centerId,req.studentId,req.teachingContextKey,req.pathKey.toLowerCase(),req.runningClassId,
   '2026-10-20T05:00:00.000Z','other-teacher','2026-10-20T05:00:00.000Z','2026-10-20T05:00:00.000Z'));
 const reused=await x.svc.register(x.ctx,req);
 assert.equal(reused.id,winner);assert.equal(reused.version,1);
 assert.equal(x.count('learning_path_diaries'),1);assert.equal(x.count('command_receipts'),1);
 assert.equal(x.count('audit_events'),1);
 x.sqlite.close();
});
test('PAP-2275 CLOSED occurrence blocks a new Register command with explicit submitted state',async()=>{
 const x=setup(),scope={runningClassId:'class-01',teachingContextKey:'class-01:2026-10-20'};
 const created=await x.svc.register(x.ctx,{...x.registration(),...scope});
 await x.svc.close(x.ctx,created.id,'center-01',{...x.key(),expectedVersion:1,interest:3,notes:'Submitted'});
 await assert.rejects(x.svc.register(x.ctx,{...x.registration(),...scope}),
  error=>error.code==='DIARY_ALREADY_SUBMITTED');
 assert.equal(x.count('learning_path_diaries'),1);assert.equal(x.count('command_receipts'),2);
 x.sqlite.close();
});
test('PAP-1219 observation-only Diary can register, save and close without Mission or photo',async()=>{
 const x=setup(),req=x.registration();
 delete req.mission;
 const registered=await x.svc.register(x.ctx,req);
 assert.equal(registered.status,'REGISTERED');
 assert.deepEqual(registered.missions,[]);
 assert.equal(x.count('learning_path_diary_missions'),0);
 const saved=await x.svc.saveDraft(x.ctx,registered.id,'center-01',
  {...x.key(),expectedVersion:1,outcomes:{},notes:'Observed practice today'});
 assert.equal(saved.notes,'Observed practice today');
 assert.equal(saved.draftSavedAt,'2026-10-20T05:00:00.000Z');
 assert.equal(saved.draftSavedByUserId,'teacher-01');
 const closed=await x.svc.close(x.ctx,registered.id,'center-01',
  {...x.key(),expectedVersion:saved.version,interest:3,notes:'Observed practice today'});
 assert.equal(closed.status,'CLOSED');
 assert.equal(closed.closedAt,'2026-10-20T05:00:00.000Z');
 assert.equal(closed.closedByUserId,'teacher-01');
 assert.equal(closed.id,registered.id);
 assert.equal(x.count('learning_path_diaries'),1);
 assert.equal(x.count('learning_path_diary_missions'),0);
 x.sqlite.close();
});
test('Save Draft TRUE unlocks append under same Diary; false/null gate and retry-safe',async()=>{
 const x=setup(),a=await x.svc.register(x.ctx,x.registration()),m=a.missions[0];
 await assert.rejects(x.svc.append(x.ctx,a.id,'center-01',
  {...x.key(),expectedVersion:1,mission:{id:'pick-2',missionId:null,code:'ART-002',name:'Color 2'}}),/SAVE_ALL_COMPLETED/);
 const falseReq={...x.key(),expectedVersion:1,outcomes:{[m.id]:false}};
 const first=await x.svc.saveDraft(x.ctx,a.id,'center-01',falseReq);
 assert.equal(first.status,'REGISTERED');assert.equal(first.missions[0].completed,false);
 assert.equal((await x.svc.saveDraft(x.ctx,a.id,'center-01',falseReq)).id,a.id);
 await assert.rejects(x.svc.append(x.ctx,a.id,'center-01',
  {...x.key(),expectedVersion:2,mission:{id:'pick-2',missionId:null,code:'ART-002',name:'Color 2'}}),/SAVE_ALL_COMPLETED/);
 const done=await x.svc.saveDraft(x.ctx,a.id,'center-01',{...x.key(),expectedVersion:2,outcomes:{[m.id]:true}});
 const b=await x.svc.append(x.ctx,a.id,'center-01',
  {...x.key(),expectedVersion:done.version,mission:{id:'pick-2',missionId:null,code:'ART-002',name:'Color 2'}});
 assert.equal(b.id,a.id);assert.equal(b.missions.length,2);assert.equal(b.missions[1].completed,null);
 assert.equal(x.count('learning_path_diaries'),1);assert.equal(x.count('learning_path_diary_missions'),2);
 x.sqlite.close();
});
test('Close does not require private evidence when Diary note and other fields are saved',async()=>{
 const x=setup(),a=await x.svc.register(x.ctx,x.registration());
 const draft=await x.svc.saveDraft(x.ctx,a.id,'center-01',{...x.key(),expectedVersion:1,outcomes:{[a.missions[0].id]:false}});
 const req={...x.key(),expectedVersion:draft.version,interest:1,notes:'Difficult concept',difficulty:'Needs support'};
 const closed=await x.svc.close(x.ctx,a.id,'center-01',req);
 assert.equal(closed.status,'CLOSED');
 assert.equal(closed.closedAt,'2026-10-20T05:00:00.000Z');
 assert.equal(closed.closedByUserId,'teacher-01');assert.equal(closed.missions[0].completed,false);
 assert.equal((await x.svc.close(x.ctx,a.id,'center-01',req)).id,a.id);
 assert.equal(x.count('audit_events'),3);assert.equal(x.count('command_receipts'),3);
 x.sqlite.close();
});
test('denied write/read cannot reveal or mutate Diary',async()=>{
 const x=setup(),req=x.registration();x.setDenied(true);
 await assert.rejects(x.svc.register(x.ctx,req),/FORBIDDEN/);
 assert.equal(x.count('learning_path_diaries'),0);
 x.setDenied(false);const a=await x.svc.register(x.ctx,req);x.setDenied(true);
 await assert.rejects(x.svc.get(x.ctx,a.id,'center-01'),/FORBIDDEN/);
 await assert.rejects(x.svc.saveDraft(x.ctx,a.id,'center-01',{...x.key(),expectedVersion:1,outcomes:{}}),/FORBIDDEN/);
 assert.equal(x.count('command_receipts'),1);x.sqlite.close();
});
test('concurrent CAS losing draft fails closed: no phantom audit, receipt, or child mutation',async()=>{
 const x=setup(),a=await x.svc.register(x.ctx,x.registration());
 x.beforeNextBatch(db=>db.prepare('UPDATE learning_path_diaries SET version=2 WHERE id=?').run(a.id));
 await assert.rejects(x.svc.saveDraft(x.ctx,a.id,'center-01',
  {...x.key(),expectedVersion:1,outcomes:{[a.missions[0].id]:true}}),/DIARY_CONCURRENT_CONFLICT/);
 assert.equal(x.count('command_receipts'),1);assert.equal(x.count('audit_events'),1);
 assert.equal(x.sqlite.prepare('SELECT completed FROM learning_path_diary_missions WHERE diary_id=?').get(a.id).completed,null);
 x.sqlite.close();
});

test('PAP-1359 read-only Register receipt lookup recovers same Diary after lost ACK',async()=>{
 const x=setup(),req=x.registration();const created=await x.svc.register(x.ctx,req);
 const recovered=await x.svc.findRegisterReceipt(x.ctx,req);
 assert.equal(recovered.id,created.id);assert.equal(recovered.centerId,created.centerId);
 assert.equal(recovered.registeredByUserId,'teacher-01');
 assert.equal(x.count('learning_path_diaries'),1);
 assert.equal(x.count('command_receipts'),1);
 assert.equal(x.count('audit_events'),1);
 x.sqlite.close();
});
test('PAP-1359 unknown receipt returns null and performs no write',async()=>{
 const x=setup(),req=x.registration();
 assert.equal(await x.svc.findRegisterReceipt(x.ctx,req),null);
 assert.equal(x.count('learning_path_diaries'),0);
 assert.equal(x.count('command_receipts'),0);
 assert.equal(x.count('audit_events'),0);x.sqlite.close();
});
test('PAP-1359 same key with altered Register scope conflicts, never reveals Diary',async()=>{
 const x=setup(),req=x.registration();const created=await x.svc.register(x.ctx,req);
 await assert.rejects(x.svc.findRegisterReceipt(x.ctx,{...req,studentId:'student-other'}),
  /IDEMPOTENCY|different request|CONFLICT|SCOPE_MISMATCH/i);
 assert.equal(x.count('learning_path_diaries'),1);
 assert.notEqual((await x.svc.get(x.ctx,created.id,'wrong-center')),created);
 x.sqlite.close();
});
test('PAP-1359 forbidden source read cannot reveal an existing Register receipt',async()=>{
 const x=setup(),req=x.registration();await x.svc.register(x.ctx,req);x.setDenied(true);
 await assert.rejects(x.svc.findRegisterReceipt(x.ctx,req),/FORBIDDEN/);
 assert.equal(x.count('learning_path_diaries'),1);
 assert.equal(x.count('command_receipts'),1);
 x.sqlite.close();
});
