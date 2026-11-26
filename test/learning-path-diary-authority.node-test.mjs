import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {PathDiaryService} from '../src/modules/learning-mission/application/path-diary-service.ts';
import {TosPathDiaryAuthority} from '../src/modules/learning-mission/application/tos-path-diary-authority.ts';
const id='018dfafb-8840-7a22-a95f-785cc68d4f01',center='018dfafb-8840-7a22-a95f-785cc68d4f02',
 path='018dfafb-8840-7a22-a95f-785cc68d4f03',student='018dfafb-8840-7a22-a95f-785cc68d4f04',
 user='018dfafb-8840-7a22-a95f-785cc68d4f05',staff='018dfafb-8840-7a22-a95f-785cc68d4f06',
 mission='018dfafb-8840-7a22-a95f-785cc68d4f07',prior='018dfafb-8840-7a22-a95f-785cc68d4f08';
function setup(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync(new URL('../migrations/0152_learning_path_diaries_v18b.sql',import.meta.url),'utf8'));
 sqlite.exec('CREATE TABLE running_classes(id TEXT,center_id TEXT,path_program_id TEXT,status TEXT);CREATE TABLE learning_missions(id TEXT,code TEXT,name TEXT,status TEXT,path_program_id TEXT,path_key_snapshot TEXT,prerequisite_mission_id TEXT,prerequisite_code_snapshot TEXT);');
 sqlite.prepare('INSERT INTO running_classes VALUES(?,?,?,?)').run(id,center,path,'ACTIVE');
 sqlite.prepare('INSERT INTO learning_missions VALUES(?,?,?,?,?,?,?,?)').run(mission,'ART-01','Drawing','ACTIVE',path,null,null,null);
 sqlite.exec('ALTER TABLE learning_missions ADD COLUMN category TEXT');
 class Stmt{
  constructor(sql,args=[]){this.sql=sql;this.args=args;}
  bind(...args){return new Stmt(this.sql,args);}
  first(){return Promise.resolve(sqlite.prepare(this.sql).get(...this.args)??null);}
  all(){return Promise.resolve({results:sqlite.prepare(this.sql).all(...this.args)});}
  run(){return Promise.resolve(sqlite.prepare(this.sql).run(...this.args));}
 }
 sqlite.exec("CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));");
 let beforeBatch=null;
 const db={prepare:sql=>new Stmt(sql),batch:async statements=>{
  if(beforeBatch){const fn=beforeBatch;beforeBatch=null;fn();}
  sqlite.exec('BEGIN');try{for(const st of statements)await st.run();sqlite.exec('COMMIT');return [];}catch(e){sqlite.exec('ROLLBACK');throw e;}
 }};
 let studentInRoster=true,permissions=true,projectionActive=true;
 let proofStatus='active';let proofCalls=0;
 const proofProvider={getProof:async requested=>{
  proofCalls++;assert.equal(requested,staff);
  if(proofStatus==='missing')return null;
  return {staffMemberId:proofStatus==='wrong' ? prior : staff,active:proofStatus!=='inactive'};
 }};
 const permLog=[];
 const access={
  authorizeSurface:async (_principal,_surface,_resource,verifiedProof)=>{
   assert.deepEqual(verifiedProof,{staffMemberId:staff,active:true});
   if(!permissions)throw new Error('FORBIDDEN')
  },
  authorize:async(_principal,permission,resource)=>{permLog.push({permission,resource});if(!permissions)throw new Error('FORBIDDEN')},
 };
 const projector={projectDay:async()=>({
  occurrences:projectionActive?[{runningClassId:id,teachingContextKey:id+':2026-10-20',
   roster:studentInRoster?[{studentProfileId:student}]:[]}]:[],
 })};
 const principal={userId:user,staffMemberId:staff,externalProvider:'staff_pin',externalSubject:'test',email:'staff@local.invalid'};
 const ctx={actor:{actorType:'user',actorId:user},environment:'development',requestId:'r1'};
 const scope={centerId:center,studentId:student,teachingContextKey:id+':2026-10-20',pathKey:path,runningClassId:id};
 const auth=new TosPathDiaryAuthority(db,access,principal,projector,()=>new Date('2026-10-20T05:00:00Z'),null,null,proofProvider);
 return {sqlite,db,ctx,scope,auth,principal,permLog,beforeNextBatch:fn=>{beforeBatch=fn},disable:()=>{permissions=false},
  proofState:v=>{proofStatus=v},proofReads:()=>proofCalls,
  removeRoster:()=>{studentInRoster=false},cancel:()=>{projectionActive=false}};
}
test('verified roster/class scope authorizes exact TOS resource and not client global flag',async()=>{
 const x=setup();await x.auth.authorize(x.ctx,'WRITE',x.scope);
 assert.equal(x.permLog[0].permission,'session.evidence.submit');
 assert.equal(x.permLog[0].resource.centerId,center);
 assert.equal(x.permLog[0].resource.pathId,path);
 assert.equal(x.permLog[0].resource.runningClassId,id);
 await x.auth.authorize(x.ctx,'READ',x.scope);
 assert.equal(x.permLog[1].permission,'session.roster.view');
 x.sqlite.close();
});
test('forged Center/Path/occurrence and unsupported classroom fail closed',async()=>{
 const x=setup();
 await assert.rejects(x.auth.authorize(x.ctx,'WRITE',{...x.scope,pathKey:prior}),/DIARY_CONTEXT_SCOPE_MISMATCH/);
 await assert.rejects(x.auth.authorize(x.ctx,'WRITE',{...x.scope,centerId:prior}),/DIARY_CONTEXT_SCOPE_MISMATCH/);
 await assert.rejects(x.auth.authorize(x.ctx,'WRITE',{...x.scope,teachingContextKey:id+':2026-10-21'}),/DIARY_OCCURRENCE_NOT_PROJECTED/);
 x.cancel();
 await assert.rejects(x.auth.authorize(x.ctx,'WRITE',x.scope),/DIARY_OCCURRENCE_NOT_PROJECTED/);
 x.sqlite.close();
});
test('must be assigned roster member and authorized staff identity',async()=>{
 const x=setup();x.removeRoster();
 await assert.rejects(x.auth.authorize(x.ctx,'WRITE',x.scope),/DIARY_STUDENT_NOT_IN_ROSTER/);
 const y=setup();y.disable();
 await assert.rejects(y.auth.authorize(y.ctx,'WRITE',y.scope),/FORBIDDEN/);
 await assert.rejects(y.auth.authorize({...y.ctx,actor:{actorType:'user',actorId:prior}},'WRITE',y.scope),/DIARY_TOS_ACTOR_REQUIRED/);
 x.sqlite.close();y.sqlite.close();
});
test('catalog Mission must be active, Path-matching, and fresh server snapshot',async()=>{
 const x=setup();const selected={id:'local-entry',missionId:mission,code:'ART-01',name:'Drawing'};
 assert.deepEqual(await x.auth.resolveMission(x.ctx,x.scope,selected),selected);
 await assert.rejects(x.auth.resolveMission(x.ctx,x.scope,{...selected,name:'Forged'}),/DIARY_MISSION_SNAPSHOT_STALE/);
 x.sqlite.prepare("UPDATE learning_missions SET path_program_id=? WHERE id=?").run(prior,mission);
 await assert.rejects(x.auth.resolveMission(x.ctx,x.scope,selected),/DIARY_MISSION_WRONG_PATH/);
 x.sqlite.prepare("UPDATE learning_missions SET path_program_id=?,status='INACTIVE' WHERE id=?").run(path,mission);
 await assert.rejects(x.auth.resolveMission(x.ctx,x.scope,selected),/DIARY_MISSION_NOT_ACTIVE/);
 x.sqlite.close();
});
test('catalog prerequisite requires persisted completed Mission for same learner and Path',async()=>{
 const x=setup();
 x.sqlite.prepare('UPDATE learning_missions SET prerequisite_mission_id=?,prerequisite_code_snapshot=? WHERE id=?').run(prior,'ART-00',mission);
 const selected={id:'local-entry',missionId:mission,code:'ART-01',name:'Drawing'};
 await assert.rejects(x.auth.resolveMission(x.ctx,x.scope,selected),/DIARY_MISSION_PREREQUISITE_UNMET/);
 x.sqlite.prepare('INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
  .run('diary-1',center,student,id+':2026-10-13',path,'now',user,'now','now');
 x.sqlite.prepare('INSERT INTO learning_path_diary_missions(id,diary_id,mission_id,mission_code_snapshot,mission_name_snapshot,ordinal,completed,outcome_saved_at,outcome_saved_by_user_id,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,?,1,1,?,?,?,?)')
  .run('entry-1','diary-1',prior,'ART-00','Previous','now',user,'now',user);
 assert.deepEqual(await x.auth.resolveMission(x.ctx,x.scope,selected),selected);
 x.sqlite.close();
});
test('Close rejects absence of server-confirmed private media until audited R2 integration',async()=>{
 const x=setup();
 assert.equal(await x.auth.countConfirmedEvidence(x.ctx,'diary-1',x.scope),0);
 x.sqlite.close();
});

test('canonical lowercase Path survives a full Diary register/read authorization roundtrip',async()=>{
 const x=setup();
 const {registerPathDiary}=await import('../src/modules/learning-mission/domain/path-diary.ts');
 const item=registerPathDiary({id:'new-diary',studentId:student,
   teachingContextKey:x.scope.teachingContextKey,pathKey:path.toUpperCase(),
   mission:{id:'entry1',missionId:mission,code:'ART-01',name:'Drawing'}});
 assert.equal(item.pathKey,path);
 await x.auth.authorize(x.ctx,'READ',{...x.scope,pathKey:item.pathKey});
 x.sqlite.close();
});

test('PAP-1324: nested Diary surface requires freshly verified active matching Staff proof for READ and WRITE',async()=>{
 for(const badProof of ['missing','inactive','wrong']){
  const x=setup();
  x.proofState(badProof);
  await assert.rejects(x.auth.authorize(x.ctx,'READ',x.scope),/DIARY_TOS_ACTOR_REQUIRED/);
  await assert.rejects(x.auth.authorize(x.ctx,'WRITE',x.scope),/DIARY_TOS_ACTOR_REQUIRED/);
  assert.equal(x.proofReads(),2,'READ and WRITE independently re-resolve authoritative Staff proof');
  assert.equal(x.permLog.length,0,'neither operation reaches feature authorization');
  x.sqlite.close();
 }
 const x=setup();
 await x.auth.authorize(x.ctx,'READ',x.scope);
 await x.auth.authorize(x.ctx,'WRITE',x.scope);
 assert.equal(x.proofReads(),2);
 assert.deepEqual(x.permLog.map(v=>v.permission),['session.roster.view','session.evidence.submit']);
 x.sqlite.close();
});
test('PAP-1324: Staff proof is not reused after revocation',async()=>{
 const x=setup();
 await x.auth.authorize(x.ctx,'READ',x.scope);
 x.proofState('inactive');
 await assert.rejects(x.auth.authorize(x.ctx,'WRITE',x.scope),/DIARY_TOS_ACTOR_REQUIRED/);
 assert.equal(x.proofReads(),2);
 assert.deepEqual(x.permLog.map(v=>v.permission),['session.roster.view']);
 x.sqlite.close();
});

test('PAP-2394 classroom Diary rejects Staff Training and MyTime before new selection',async()=>{
 const x=setup(),selected={id:'local-entry',missionId:mission,code:'ART-01',name:'Drawing'};
 try{
  for(const category of ['Staff Training','MyTime']){
   x.sqlite.prepare('UPDATE learning_missions SET category=?').run(category);
   await assert.rejects(x.auth.resolveMission(x.ctx,x.scope,selected),/DIARY_MISSION_NOT_ACTIVE/);
  }
  x.sqlite.prepare("UPDATE learning_missions SET category='PINO Afterschool'").run();
  assert.deepEqual(await x.auth.resolveMission(x.ctx,x.scope,selected),selected);
 }finally{x.sqlite.close()}
});

test('PAP-2394 actual TOS Diary register and append fence category changes at commit',async()=>{
 const x=setup();
 try{
  const svc=new PathDiaryService(x.db,x.auth,()=>new Date('2026-10-20T05:00:00Z'));
  let seq=0;const key=()=>({idempotencyKeyHash:(++seq).toString(16).padStart(64,'0'),requestFingerprint:(100+seq).toString(16).padStart(64,'0')});
  const selected={id:'local-entry',missionId:mission,code:'ART-01',name:'Drawing'};
  const req={...x.scope,...key(),mission:selected};
  const count=t=>x.sqlite.prepare('SELECT count(*) n FROM '+t).get().n;
  x.beforeNextBatch(()=>x.sqlite.prepare("UPDATE learning_missions SET category='MyTime' WHERE id=?").run(mission));
  await assert.rejects(svc.register(x.ctx,req),/DIARY_CONCURRENT_CONFLICT/);
  for(const table of ['learning_path_diaries','learning_path_diary_missions','audit_events','command_receipts'])assert.equal(count(table),0);
  x.sqlite.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").run(mission);
  const first=await svc.register(x.ctx,req);
  x.sqlite.prepare("UPDATE learning_missions SET category='Staff Training' WHERE id=?").run(mission);
  assert.equal((await svc.register(x.ctx,req)).id,first.id);
  x.sqlite.prepare('INSERT INTO learning_missions(id,code,name,status,path_program_id,category) VALUES(?,?,?,?,?,?)').run(prior,'ART-02','Second','ACTIVE',path,'PINO Afterschool');
  const draft=await svc.saveDraft(x.ctx,first.id,center,{...key(),expectedVersion:1,outcomes:{[first.missions[0].id]:true}});assert.equal(draft.version,2);
  const append={...key(),expectedVersion:2,mission:{id:'second-entry',missionId:prior,code:'ART-02',name:'Second'}};
  x.beforeNextBatch(()=>x.sqlite.prepare("UPDATE learning_missions SET category='Staff Training' WHERE id=?").run(prior));
  await assert.rejects(svc.append(x.ctx,first.id,center,append),/DIARY_CONCURRENT_CONFLICT/);
  assert.equal(count('learning_path_diary_missions'),1);assert.equal(count('audit_events'),2);assert.equal(count('command_receipts'),2);
  const saved=await svc.get(x.ctx,first.id,center);assert.equal(saved.version,2);assert.equal(saved.missions[0].missionId,mission);
  x.sqlite.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").run(prior);
  const appended=await svc.append(x.ctx,first.id,center,append);assert.equal(appended.version,3);
  x.sqlite.prepare("UPDATE learning_missions SET category='MyTime' WHERE id=?").run(prior);
  assert.equal((await svc.append(x.ctx,first.id,center,append)).missions.length,2);
 }finally{x.sqlite.close();}
});
