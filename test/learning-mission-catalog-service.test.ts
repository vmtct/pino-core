import {describe,it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import type {RequestContext} from '../src/app/request-context';
import {MissionCatalogService} from '../src/modules/learning-mission/application/mission-catalog-service';
import {dispatchLearningMissionTransport} from '../src/transport/bo/learning-mission-transport';
import {executeFounderRequest} from '../src/transport/founder/founder-transport';
import {dispatchTosMissionRead} from '../src/transport/tos/learning-mission-transport';
import {getPermissionDefinition} from '../src/modules/access-control/domain/permission-registry';
import {evaluateFeatureAuthorization} from '../src/modules/access-control/domain/authorization';
function setup(){
 const s=new DatabaseSync(':memory:');
 s.exec("CREATE TABLE path_programs(id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE,status TEXT NOT NULL CHECK(status IN ('ACTIVE','INACTIVE','ARCHIVED')));");
 s.exec(readFileSync(new URL('../migrations/0117_learning_mission_catalog_greenfield.sql',import.meta.url),'utf8'));
 s.exec(readFileSync(new URL('../migrations/0212_learning_mission_category_metadata.sql',import.meta.url),'utf8'));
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
 const mission={code:'M-001',name:'Drawing',level:2,status:'ACTIVE' as const,plsValue:50,category:'PINO Afterschool' as const,...key('a')};
 return {s,db,access,ctx,svc,key,mission,block:()=>{blocked=true;},beforeNextCommit:(fn:()=>void)=>{beforeCommit=fn;}};
}
describe('PAP-1493 / SPEC-UNLOCK Founder Mission search',()=>{
 it('matches Vietnamese names/code without diacritics, preserving filters and stable offset',async()=>{
  const x=setup();
  for(let i=0;i<103;i++){
   const hash=i.toString(16).padStart(64,'0');
   await x.svc.create(x.ctx,{...x.mission,code:'AA-'+String(i).padStart(3,'0'),name:'Khác '+i,idempotencyKeyHash:hash,requestFingerprint:hash});
  }
  const first=await x.svc.create(x.ctx,{...x.mission,code:'ZZ-100',name:'Vẽ vật thể 3D',...x.key('f')});
  const second=await x.svc.create(x.ctx,{...x.mission,code:'ZZ-101',name:'VẼ chân dung',...x.key('e')});
  const third=await x.svc.create(x.ctx,{...x.mission,code:'ZZ-102',name:'Đồ họa',...x.key('d')});
  await x.svc.create(x.ctx,{...x.mission,code:'ZZ-103',name:'Vẽ nháp',status:'INACTIVE',...x.key('c')});
  expect((await x.svc.list(x.ctx,10,0,{search:'ve',status:'ACTIVE'})).map(r=>r.id)).toEqual([first.id,second.id]);
  expect((await x.svc.list(x.ctx,1,1,{search:'VẼ',status:'ACTIVE'})).map(r=>r.id)).toEqual([second.id]);
  expect((await x.svc.list(x.ctx,10,0,{search:'do',status:'ACTIVE'})).map(r=>r.id)).toEqual([third.id]);
  expect((await x.svc.list(x.ctx,10,0,{search:'zz-102'})).map(r=>r.id)).toEqual([third.id]);
  expect((await x.svc.list(x.ctx,10,0,{search:'ve',status:'INACTIVE'})).map(r=>r.code)).toEqual(['ZZ-103']);
  expect(await x.svc.list(x.ctx,10,0,{search:'%'})).toEqual([]);
  expect(await x.svc.list(x.ctx,10,0,{search:'khong co'})).toEqual([]);
 });
});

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

function hoSetup(){
 const x=setup(),userId=(x.ctx.actor as {actorId:string}).actorId,roleId=createCanonicalId<'access_role'>();
 x.s.exec(`CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);`);
 x.s.prepare("INSERT INTO access_users VALUES(?,NULL,'active')").run(userId);
 x.s.prepare("INSERT INTO access_roles VALUES(?,'founder','system','active')").run(roleId);
 x.s.prepare("INSERT INTO access_role_assignments VALUES(?,?,?,'GLOBAL',NULL,'active','2020-01-01T00:00:00.000Z',NULL)").run(createCanonicalId(),userId,roleId);
 const actor={actorType:'founder' as const,subject:userId};
 const call=(method:string,path='learning/missions',body?:unknown,idempotencyKey='ho-create')=>executeFounderRequest({DB:x.db,APP_ENV:'development'} as unknown as Env,{method,path,...(body===undefined?{}:{body}),idempotencyKey},actor);
 return {...x,userId,roleId,actor,call};
}

describe('PAP-1206 HO MissionDefinition writer and read-only consumers',()=>{
 it('uses real Founder dispatch for create, replay, filtered list/get and versioned Archive',async()=>{
  const x=hoSetup(),created=await x.call('POST','learning/missions',x.mission);
  expect(created.status).toBe(201);
  const r=(created.body as {data:{id:string;version:number}}).data;
  expect(((await x.call('POST','learning/missions',x.mission)).body as {data:{id:string}}).data.id).toBe(r.id);
  const list=await x.call('GET','learning/missions?search=M-001&level=2&status=ACTIVE');
  expect((list.body as {data:unknown[]}).data).toHaveLength(1);
  expect((await x.call('GET',`learning/missions/${r.id}`)).status).toBe(200);
  const archived=await x.call('PUT',`learning/missions/${r.id}`,{...x.mission,status:'INACTIVE',expectedVersion:1},'archive');
  expect(archived.status).toBe(200);
  expect((archived.body as {data:unknown}).data).toMatchObject({id:r.id,version:2,status:'INACTIVE'});
  expect((await x.call('PUT',`learning/missions/${r.id}`,{...x.mission,expectedVersion:1},'stale')).status).toBe(409);
  expect((await x.call('DELETE',`learning/missions/${r.id}`)).status).toBe(405);
  expect(()=>x.s.prepare('DELETE FROM learning_missions WHERE id=?').run(r.id)).toThrow('MISSION_DELETE_NOT_ALLOWED');
  expect(x.s.prepare('SELECT created_by_user_id,updated_by_user_id FROM learning_missions').get()).toMatchObject({created_by_user_id:x.userId,updated_by_user_id:x.userId});
  const audit=x.s.prepare('SELECT actor_type,actor_id,action,payload_json FROM audit_events ORDER BY rowid').all();
  expect(audit).toHaveLength(2);
  expect(audit[1]).toMatchObject({actor_type:'user',actor_id:x.userId,action:'learning.mission_updated'});
  expect(JSON.parse(String(audit[1]!.payload_json))).toMatchObject({after:{status:'INACTIVE'}});
  expect(x.s.prepare('SELECT count(*) n FROM command_receipts').get()).toMatchObject({n:2});
 });
 it('returns 400/404/409 with no invalid writes and preserves soft refs',async()=>{
  const x=hoSetup();
  for(const patch of [{code:'?'},{level:0},{plsValue:-1},{paperSize:'A5'},{expectedVersion:0}]){
   const isVersion='expectedVersion' in patch;
   const r=await x.call(isVersion?'PUT':'POST',isVersion?`learning/missions/${createCanonicalId()}`:'learning/missions',{...x.mission,...patch},JSON.stringify(patch));
   expect(r.status).toBe(400);
  }
  for(const key of ['', '   '])expect((await x.call('POST','learning/missions',x.mission,key)).status).toBe(400);
  expect((await x.call('GET',`learning/missions/${createCanonicalId()}`)).status).toBe(404);
  expect((await x.call('GET','learning/missions/00000000-0000-0000-0000-000000000000')).status).toBe(400);
  expect((await x.call('POST','learning/missions',{...x.mission,pathKeySnapshot:'missing',prerequisiteCodeSnapshot:'missing'})).status).toBe(201);
  expect((await x.call('POST','learning/missions',{...x.mission,name:'changed'})).status).toBe(409);
  expect((await x.call('POST','learning/missions',x.mission,'duplicate')).status).toBe(409);
  expect(x.s.prepare('SELECT count(*) n FROM learning_missions').get()).toMatchObject({n:1});
 });
 it.each([
  "UPDATE access_users SET status='suspended'",
  "UPDATE access_roles SET role_key='manager',role_type='custom'",
  "UPDATE access_roles SET role_key='staff',role_type='custom'",
  "UPDATE access_roles SET status='archived'",
  "UPDATE access_role_assignments SET scope_type='CENTER',scope_id='another-center'",
  "UPDATE access_role_assignments SET status='removed'",
  "UPDATE access_role_assignments SET effective_until='2020-01-02T00:00:00.000Z'",
  "UPDATE access_role_assignments SET effective_from='2099-01-01T00:00:00.000Z'",
 ])('denies current non-Founder/inactive/out-of-scope access: %s',async(sql)=>{
  const x=hoSetup();
  // Even an explicit GLOBAL action grant cannot replace protected Founder admission.
  x.s.exec("INSERT INTO access_permissions VALUES('manage','learning.mission.manage')");
  x.s.prepare("INSERT INTO access_role_permissions VALUES(?,'manage')").run(x.roleId);
  x.s.exec(sql);
  for(const method of ['GET','POST','PUT','DELETE'])expect((await x.call(method,'learning/missions',x.mission)).status).toBe(403);
  expect(x.s.prepare('SELECT count(*) n FROM learning_missions').get()).toMatchObject({n:0});
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:0});
 });
 it('denies all BO writes even with catalog manage and retains authorized BO/TOS reads',async()=>{
  const x=hoSetup();await x.call('POST','learning/missions',x.mission);
  const principal={userId:x.userId,staffMemberId:null};
  const calls:string[]=[];
  const access={authorizeSurfaceEntry:async()=>{},authorizeSurface:async()=>{},authorize:(_p:unknown,key:string)=>{calls.push(key);return Promise.resolve();}};
  for(const method of ['POST','PUT','PATCH','DELETE']){
   await expect(dispatchLearningMissionTransport({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method,path:'learning/missions',body:x.mission})).rejects.toMatchObject({httpStatus:403});
  }
  const bo=await dispatchLearningMissionTransport({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method:'GET',path:'learning/missions'});
  const tos=await dispatchTosMissionRead({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method:'GET',path:'learning/missions'});
  expect(bo?.status).toBe(200);expect(tos?.status).toBe(200);
  expect(calls).toEqual(['catalog.learning.view','catalog.learning.view']);
  expect(getPermissionDefinition('learning.mission.manage')?.allowedScopes).toEqual(['GLOBAL']);
  expect(getPermissionDefinition('catalog.learning.manage')?.allowedScopes).toEqual(['GLOBAL','CENTER','PATH']);
 });
 it('enforces the registered GLOBAL action permission independently of surface and other catalog grants',()=>{
  const principal={userId:createCanonicalId<'access_user'>(),staffMemberId:null,externalProvider:'local_password' as const,externalSubject:'test',email:'test@example.invalid'};
  const grant={roleId:createCanonicalId<'access_role'>(),roleKey:'custom',roleType:'custom' as const,scopeType:'GLOBAL' as const,scopeId:null,permissionKey:'learning.mission.manage',surfaceApplicability:'BO' as const,contextualPolicy:null};
  expect(evaluateFeatureAuthorization(principal,'learning.mission.manage',{},[]).allowed).toBe(false);
  expect(evaluateFeatureAuthorization(principal,'learning.mission.manage',{},[{...grant,permissionKey:'catalog.learning.manage'}]).allowed).toBe(false);
  expect(evaluateFeatureAuthorization(principal,'learning.mission.manage',{},[grant]).allowed).toBe(true);
  for(const scopeType of ['CENTER','PATH','RUNNING_CLASS'] as const){
   expect(evaluateFeatureAuthorization(principal,'learning.mission.manage',{},[{...grant,scopeType,scopeId:createCanonicalId()}]).allowed).toBe(false);
  }
 });
});

describe('PAP-723 BO transport guard',()=>{
 it('returns canonical Mission list through authorized BO route',async()=>{
  const x=setup();await x.svc.create(x.ctx,x.mission);
  const principal={userId:(x.ctx.actor as {actorId:string}).actorId};
  const access={authorizeSurfaceEntry:async()=>{},authorize:async()=>{}};
  const r=await dispatchLearningMissionTransport({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method:'GET',path:'learning/missions?search=M-001'});
  expect(r?.status).toBe(200);
  expect((r?.body.data as Array<{code:string}>)).toHaveLength(1);
 });
 it('returns 403 when actor identity cannot match principal',async()=>{
  const x=setup();const principal={userId:createCanonicalId<'access_user'>()};
  const access={authorizeSurfaceEntry:async()=>{},authorize:async()=>{}};
  await expect(dispatchLearningMissionTransport({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method:'GET',path:'learning/missions'}))
   .rejects.toMatchObject({httpStatus:403});
 });
 it('returns 404 for a missing canonical Mission',async()=>{
  const x=setup(),principal={userId:(x.ctx.actor as {actorId:string}).actorId};
  const access={authorizeSurfaceEntry:async()=>{},authorize:async()=>{}};
  await expect(dispatchLearningMissionTransport({DB:x.db} as unknown as Env,x.ctx,access as never,principal as never,{method:'GET',path:'learning/missions/'+createCanonicalId<'learning_mission'>()}))
   .rejects.toMatchObject({httpStatus:404});
 });
});

describe('PAP-2394 Mission category — actual native service and Founder transport',()=>{
 it('requires explicit exact category on new writes; preserves audit and PLS',async()=>{
  const x=hoSetup();
  const {category:omitted,...without}=x.mission;
  expect(omitted).toBe('PINO Afterschool');
  expect((await x.call('POST','learning/missions',without,'missing')).status).toBe(400);
  for(const [i,category] of [null,'','Other','staff training',' Staff Training',12].entries()){
   expect((await x.call('POST','learning/missions',{...x.mission,category},'invalid-'+i)).status).toBe(400);
  }
  expect(x.s.prepare('SELECT COUNT(*) n FROM learning_missions').get()).toMatchObject({n:0});
  const body={...x.mission,category:'Staff Training',plsValue:75};
  const first=await x.call('POST','learning/missions',body,'staff-create');
  expect(first.status).toBe(201);
  const r=(first.body as {data:{id:string;version:number}}).data;
  expect(r).toMatchObject({category:'Staff Training',plsValue:75,version:1});
  expect((await x.call('POST','learning/missions',body,'staff-create')).body).toEqual(first.body);
  expect((await x.call('POST','learning/missions',{...body,category:'MyTime'},'staff-create')).status).toBe(409);
  const detail='learning/missions/'+r.id;
  expect((await x.call('PUT',detail,{...without,plsValue:75,expectedVersion:1,category:null},'clear')).status).toBe(400);
  const updated=await x.call('PUT',detail,{...body,category:'MyTime',expectedVersion:1},'classify');
  expect(updated.status).toBe(200);
  expect((updated.body as {data:unknown}).data).toMatchObject({category:'MyTime',plsValue:75,version:2});
  const archived=await x.call('PUT',detail,{...without,plsValue:75,status:'INACTIVE',expectedVersion:2},'legacy-archive');
  expect(archived.status).toBe(200);
  expect((archived.body as {data:unknown}).data).toMatchObject({category:'MyTime',plsValue:75,status:'INACTIVE',version:3});
  expect((await x.call('PUT',detail,{...body,category:'PINO Afterschool',expectedVersion:2},'stale-category')).status).toBe(409);
  const audit=x.s.prepare('SELECT payload_json FROM audit_events ORDER BY rowid').all();
  expect(audit).toHaveLength(3);
  expect(JSON.parse(String(audit[1]!.payload_json))).toMatchObject({before:{category:'Staff Training',plsValue:75},after:{category:'MyTime',plsValue:75}});
  expect(x.s.prepare('SELECT COUNT(*) n FROM command_receipts').get()).toMatchObject({n:3});
 });
 it('filters category with existing search/status/pagination and rejects unknown or repeated filter',async()=>{
  const x=hoSetup();
  for(const [i,category] of ['Staff Training','PINO Afterschool','MyTime','Staff Training'].entries()){
   expect((await x.call('POST','learning/missions',{...x.mission,code:'QA-'+i,category},'create-'+i)).status).toBe(201);
  }
  const filtered=await x.call('GET','learning/missions?category=Staff%20Training&search=QA&status=ACTIVE&limit=1&offset=1');
  expect(filtered.status).toBe(200);
  expect((filtered.body as {data:unknown[]}).data).toMatchObject([{code:'QA-3',category:'Staff Training'}]);
  for(const q of ['category=','category=Other','category=MyTime&category=MyTime']){
   expect((await x.call('GET','learning/missions?'+q)).status).toBe(400);
  }
 });
 it('keeps historical null until explicit classification and preserves it on omission',async()=>{
  const x=setup(),id=createCanonicalId<'learning_mission'>();
  x.s.prepare("INSERT INTO learning_missions(id,code,name,level,status,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,2,'ACTIVE',50,'2026-01-01','2026-01-01','a','a')").run(id,'HIST-01','Historical Mission');
  const {category:omitted,...input}=x.mission;
  expect(omitted).toBe('PINO Afterschool');
  expect(await x.svc.get(x.ctx,id)).toMatchObject({category:null,plsValue:50});
  expect(await x.svc.update(x.ctx,id,{...input,code:'HIST-01',expectedVersion:1,...x.key('c')})).toMatchObject({category:null,version:2,plsValue:50});
  expect(await x.svc.update(x.ctx,id,{...input,code:'HIST-01',category:'Staff Training',expectedVersion:2,...x.key('d')})).toMatchObject({category:'Staff Training',version:3,plsValue:50});
 });
});

describe('PAP-2394 supplemental URL — native Founder transport',()=>{
 it('validates optional URL, preserves omission, clears explicitly, and audits/replays the write',async()=>{
  const x=hoSetup(),body={...x.mission,category:'Staff Training',plsValue:75};
  for(const [i,supplementalUrl] of [123,{},'ftp://example.test/guide','https://user:pass@example.test','https://','https://example.test/a b','https://example.test/a'+String.fromCharCode(0)+'b','https://example.test/a'+String.fromCharCode(31)+'b','https://example.test/a'+String.fromCharCode(127)+'b','https://example.test/'+ 'x'.repeat(2048)].entries()){
   expect((await x.call('POST','learning/missions',{...body,supplementalUrl},'bad-url-'+i)).status).toBe(400);
  }
  expect(x.s.prepare('SELECT COUNT(*) n FROM learning_missions').get()).toMatchObject({n:0});
  const initial={...body,supplementalUrl:'  https://example.test/guide  '};
  const created=await x.call('POST','learning/missions',initial,'url-create');
  expect(created.status).toBe(201);
  const data=(created.body as {data:{id:string}}).data;
  expect(data).toMatchObject({supplementalUrl:'https://example.test/guide',category:'Staff Training',plsValue:75,version:1});
  expect((await x.call('POST','learning/missions',initial,'url-create')).body).toEqual(created.body);
  expect((await x.call('POST','learning/missions',{...initial,supplementalUrl:null},'url-create')).status).toBe(409);
  const path='learning/missions/'+data.id;
  expect((await x.call('GET',path)).body).toMatchObject({data:{supplementalUrl:'https://example.test/guide'}});
  const preserved=await x.call('PUT',path,{...body,expectedVersion:1,name:'Updated'},'url-preserve');
  expect(preserved.body).toMatchObject({data:{supplementalUrl:'https://example.test/guide',version:2}});
  const cleared=await x.call('PUT',path,{...body,expectedVersion:2,supplementalUrl:null},'url-clear');
  expect(cleared.body).toMatchObject({data:{supplementalUrl:null,version:3,category:'Staff Training',plsValue:75}});
  expect((await x.call('PUT',path,{...body,expectedVersion:2,supplementalUrl:'https://example.test/stale'},'url-stale')).status).toBe(409);
  const audit=x.s.prepare('SELECT payload_json FROM audit_events ORDER BY rowid').all();
  expect(audit).toHaveLength(3);
  expect(JSON.parse(String(audit[2]!.payload_json))).toMatchObject({before:{supplementalUrl:'https://example.test/guide'},after:{supplementalUrl:null}});
  expect(x.s.prepare('SELECT COUNT(*) n FROM command_receipts').get()).toMatchObject({n:3});
  const omitted=await x.call('POST','learning/missions',{...body,code:'URL-OMITTED'},'url-omitted');
  expect(omitted.body).toMatchObject({data:{supplementalUrl:null}});
 });
});


describe('PAP-1206 exact canonical Path reconciliation',()=>{
 function seedPath(x:ReturnType<typeof setup>,status:'ACTIVE'|'INACTIVE'|'ARCHIVED'='ACTIVE',code='artchitect'){
  const id=createCanonicalId<'path_program'>();
  x.s.prepare('INSERT INTO path_programs(id,code,status) VALUES(?,?,?)').run(id,code,status);
  return id;
 }
 it('creates READY only after exact active Path proof; persists audit and replays the same identity',async()=>{
  const x=setup(),pathId=seedPath(x);
  const input={...x.mission,plsValue:0,pathProgramId:pathId,pathKeySnapshot:'artchitect'};
  const r=await x.svc.create(x.ctx,input);
  expect(r).toMatchObject({pathProgramId:pathId,pathKeySnapshot:'artchitect',reconciliation:'READY',diagnostics:[],version:1,plsValue:0});
  expect((await x.svc.create(x.ctx,input)).id).toBe(r.id);
  expect(x.s.prepare('SELECT reconciliation_status,reconciliation_diagnostics_json FROM learning_missions WHERE id=?').get(r.id)).toMatchObject({reconciliation_status:'READY',reconciliation_diagnostics_json:'[]'});
  const a=x.s.prepare('SELECT payload_json FROM audit_events').get()!;
  expect(JSON.parse(String(a.payload_json))).toMatchObject({after:{reconciliation:'READY',diagnostics:[],pathProgramId:pathId}});
  expect(x.s.prepare('SELECT count(*) n FROM command_receipts').get()).toMatchObject({n:1});
 });
 it('accepts an exact active Path ID with no optional snapshot without inventing a snapshot',async()=>{
  const x=setup(),pathId=seedPath(x);
  expect(await x.svc.create(x.ctx,{...x.mission,pathProgramId:pathId})).toMatchObject({pathProgramId:pathId,pathKeySnapshot:null,reconciliation:'READY',diagnostics:[]});
 });
 it.each(['INACTIVE','ARCHIVED'] as const)('persists %s Path as unresolved',async(status)=>{
  const x=setup(),pathId=seedPath(x,status);
  expect(await x.svc.create(x.ctx,{...x.mission,pathProgramId:pathId,pathKeySnapshot:'artchitect'})).toMatchObject({reconciliation:'PENDING',diagnostics:['PATH_UNRESOLVED']});
 });
 it('does not bind snapshot-only, unknown or mismatched Paths',async()=>{
  const x=setup(),pathId=seedPath(x);
  const wrong=seedPath(x,'ACTIVE','pianohouse');
  const variants=[
   {pathKeySnapshot:'artchitect'},
   {pathProgramId:createCanonicalId<'path_program'>(),pathKeySnapshot:'artchitect'},
   {pathProgramId:pathId,pathKeySnapshot:'pianohouse'},
   {pathProgramId:wrong,pathKeySnapshot:'artchitect'},
  ];
  for(let i=0;i<variants.length;i++){
   const r=await x.svc.create(x.ctx,{...x.mission,...x.key(String(i+1)),code:'QA-PATH-'+i,...variants[i]});
   expect(r).toMatchObject({reconciliation:'PENDING',diagnostics:['PATH_UNRESOLVED']});
  }
 });
 it('preserves unresolved prerequisite and self-prerequisite checks after valid Path proof',async()=>{
  const x=setup(),pathId=seedPath(x);
  const r=await x.svc.create(x.ctx,{...x.mission,pathProgramId:pathId,pathKeySnapshot:'artchitect',prerequisiteCodeSnapshot:'M-001'});
  expect(r).toMatchObject({reconciliation:'PENDING',diagnostics:['PREREQUISITE_UNRESOLVED','SELF_PREREQUISITE_SUSPECTED']});
 });
 it('keeps write-first behavior if Path lookup is unavailable',async()=>{
  const x=setup(),pathId=seedPath(x);
  x.s.exec('DROP TABLE path_programs');
  expect(await x.svc.create(x.ctx,{...x.mission,pathProgramId:pathId,pathKeySnapshot:'artchitect'})).toMatchObject({reconciliation:'PENDING',diagnostics:['PATH_UNRESOLVED'],version:1});
 });
 it('reconciles via authorized versioned update, preserves identity and reverts readiness when Path becomes invalid',async()=>{
  const x=setup(),pathId=seedPath(x,'INACTIVE');
  const input={...x.mission,pathProgramId:pathId,pathKeySnapshot:'artchitect'};
  const r=await x.svc.create(x.ctx,input);
  expect(r.reconciliation).toBe('PENDING');
  x.s.prepare("UPDATE path_programs SET status='ACTIVE' WHERE id=?").run(pathId);
  const ready=await x.svc.update(x.ctx,r.id as never,{...input,...x.key('b'),expectedVersion:1});
  expect(ready).toMatchObject({id:r.id,version:2,reconciliation:'READY',diagnostics:[]});
  x.s.prepare("UPDATE path_programs SET status='ARCHIVED' WHERE id=?").run(pathId);
  const pending=await x.svc.update(x.ctx,r.id as never,{...input,...x.key('c'),expectedVersion:2});
  expect(pending).toMatchObject({id:r.id,version:3,reconciliation:'PENDING',diagnostics:['PATH_UNRESOLVED']});
  expect(x.s.prepare('SELECT count(*) n FROM audit_events').get()).toMatchObject({n:3});
  await expect(x.svc.update(x.ctx,r.id as never,{...input,...x.key('d'),expectedVersion:1})).rejects.toThrow('MISSION_VERSION_CONFLICT');
 });
});
