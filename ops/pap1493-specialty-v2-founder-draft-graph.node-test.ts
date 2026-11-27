import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {executeFounderRequest} from '../src/transport/founder/founder-transport';

/** PAP-1493 / PAP-1491 SPEC-UNLOCK — isolated synthetic D1 transaction harness. */
const id=(n:number)=>'01a03c6e-cc58-7d81-ac8e-'+n.toString(16).padStart(12,'0');
function setup(){
 const s=new DatabaseSync(':memory:');
 s.exec([
  "PRAGMA foreign_keys=ON;",
  "CREATE TABLE path_programs(id TEXT PRIMARY KEY,code TEXT NOT NULL,display_name TEXT NOT NULL,status TEXT NOT NULL);",
  "CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);",
  "CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);",
  "CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);",
  "CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT);",
  "CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);",
  "CREATE TABLE learning_missions(id TEXT PRIMARY KEY,path_program_id TEXT,status TEXT,reconciliation_status TEXT);",
  "CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT NOT NULL,idempotency_key_hash TEXT NOT NULL,request_fingerprint TEXT NOT NULL,subject_id TEXT NOT NULL,result_json TEXT NOT NULL,completed_at TEXT NOT NULL,UNIQUE(command_scope,idempotency_key_hash));",
  "CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);",
 ].join('\n'));
 const actorId=id(1),roleId=id(2),pathA=id(3),pathB=id(4);
 s.prepare("INSERT INTO access_users VALUES (?,NULL,'active')").run(actorId);
 s.prepare("INSERT INTO access_roles VALUES (?,'founder','system','active')").run(roleId);
 s.prepare("INSERT INTO access_role_assignments VALUES (?,?,?,'GLOBAL',NULL,'active','2020-01-01T00:00:00.000Z',NULL)").run(id(5),actorId,roleId);
 for(const [pathId,code,label] of ([[pathA,'little-piner-art','Little Piner Art'],[pathB,'little-piner-piano','Little Piner Piano'],[id(6),'artchitect','Artchitect'],[id(7),'pianohouse','PianoHouse']] as const))
  s.prepare("INSERT INTO path_programs VALUES (?,?,?,'ACTIVE')").run(pathId,code,label);
 s.prepare("INSERT INTO path_programs VALUES (?,'staging-fixture','Staging Fixture','ACTIVE')").run(id(8));
 s.prepare("INSERT INTO learning_missions VALUES (?,?,'ACTIVE','READY')").run(id(10),pathA);
 s.exec('ALTER TABLE learning_missions ADD COLUMN category TEXT');
 s.exec(readFileSync(new URL('../migrations/0170_specialty_unlock_v2_catalog.sql',import.meta.url),'utf8'));
 class Stmt{
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args);}
  first<T>(){return Promise.resolve((s.prepare(this.sql).get(...this.args as [])??null) as T|null);}
  all<T>(){return Promise.resolve({results:s.prepare(this.sql).all(...this.args as []) as T[]});}
  run(){return Promise.resolve(s.prepare(this.sql).run(...this.args as []));}
 }
 let beforeCommit:(()=>void)|null=null;
 const db={
  prepare:(sql:string)=>new Stmt(sql),
  async batch(statements:Stmt[]){
   if(beforeCommit){const fn=beforeCommit;beforeCommit=null;fn();}
   const values:unknown[]=[];
   s.exec('BEGIN');
   try{
    for(const statement of statements)values.push(await statement.run());
    s.exec('COMMIT');return values;
   }catch(error){s.exec('ROLLBACK');throw error;}
  },
 };
 const actor={actorType:'founder' as const,subject:actorId};
 const env={DB:db,APP_ENV:'development'} as unknown as Env;
 const call=(method:string,body?:unknown,key?:string,acting:unknown=actor,path='learning/specialties')=>
  executeFounderRequest(env,{method,path,
   ...(body!==undefined?{body}:{}),...(key?{idempotencyKey:key}:{})},acting as typeof actor);
 const count=(table:string)=>(s.prepare('SELECT COUNT(*) n FROM '+table).get() as {n:number}).n;
 return {s,call,count,actor,actorId,pathA,pathB,beforeNextCommit:(fn:()=>void)=>{beforeCommit=fn;}};
}

void describe('PAP-1493 / PAP-1491 S5 DRAFT graph — real SQLite constraints, atomic audit and replay',()=>{
 void it('sets levels/tags/prerequisites; links/unlinks real canonical Mission; CAS, replay, audit',async()=>{
  const x=setup();
  const created=await x.call('POST',{name:'Anime Sơn Vực',pathProgramId:x.pathA},'s5-create');
  const specialtyId=(created.body as {data:{id:string}}).data.id;
  const other=await x.call('POST',{name:'Mỹ thuật nền tảng',pathProgramId:x.pathA},'s5-other');
  const otherId=(other.body as {data:{id:string}}).data.id;
  const endpoint='learning/specialties/'+specialtyId+'/commands';
  const layout={type:'SET_OVERVIEW',expectedVersion:1,levelCount:2,prerequisiteIds:[otherId],tags:['Anime','Hình khối']};
  const result=await x.call('POST',layout,'s5-structure',x.actor,endpoint);
  assert.equal(result.status,200,JSON.stringify(result.body));
  const data=(result.body as {data:{levels:Array<{id:string;order:number;name:string;missionIds:string[]}>;tags:string[];prerequisiteIds:string[];version:number}}).data;
  assert.equal(data.version,2);
  assert.equal(data.levels.length,2);
  assert.deepEqual(data.levels.map(l=>l.order),[1,2]);
  assert.deepEqual(data.tags,['Anime','Hình khối']);
  assert.deepEqual(data.prerequisiteIds,[otherId]);
  assert.deepEqual((await x.call('POST',layout,'s5-structure',x.actor,endpoint)).body,result.body);
  assert.equal(x.count('learning_specialty_v2_levels'),2);
  assert.equal(x.count('learning_specialty_v2_prerequisites'),1);
  assert.equal((await x.call('POST',{...layout,tags:['Modified']},'s5-structure',x.actor,endpoint)).status,409);
  const link={type:'LINK_MISSION',expectedVersion:2,levelId:data.levels[1]!.id,missionId:id(10)};
  for(const category of ['Staff Training','MyTime']){
   x.s.prepare('UPDATE learning_missions SET category=? WHERE id=?').run(category,id(10));
   assert.equal((await x.call('POST',link,'s5-deny-'+category,x.actor,endpoint)).status,409);
  }
  x.s.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").run(id(10));
  const beforeRace={events:x.count('learning_specialty_v2_events'),audit:x.count('audit_events'),receipts:x.count('command_receipts')};
  x.beforeNextCommit(()=>x.s.prepare("UPDATE learning_missions SET category='MyTime' WHERE id=?").run(id(10)));
  assert.equal((await x.call('POST',link,'s5-category-race',x.actor,endpoint)).status,409);
  assert.equal(x.count('learning_specialty_v2_mission_links'),0);
  assert.deepEqual({events:x.count('learning_specialty_v2_events'),audit:x.count('audit_events'),receipts:x.count('command_receipts')},beforeRace);
  x.s.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").run(id(10));
  const linked=await x.call('POST',link,'s5-link',x.actor,endpoint);
  assert.equal(linked.status,200,JSON.stringify(linked.body));
  assert.equal((linked.body as {data:{version:number;missionCountDistinct:number}}).data.version,3);
  assert.equal((linked.body as {data:{missionCountDistinct:number}}).data.missionCountDistinct,1);
  assert.equal(x.count('learning_specialty_v2_mission_links'),1);
  x.s.prepare("UPDATE learning_missions SET category='Staff Training' WHERE id=?").run(id(10));
  assert.equal((await x.call('POST',link,'s5-link',x.actor,endpoint)).status,200);
  assert.equal((await x.call('POST',{...link,expectedVersion:3},'s5-duplicate',x.actor,endpoint)).status,409);
  const invalidRemove={type:'SET_OVERVIEW',expectedVersion:3,levelCount:1,prerequisiteIds:[],tags:[]};
  assert.equal((await x.call('POST',invalidRemove,'s5-nonempty',x.actor,endpoint)).status,409);
  const unlink={type:'UNLINK_MISSION',expectedVersion:3,levelId:data.levels[1]!.id,missionId:id(10)};
  const unlinked=await x.call('POST',unlink,'s5-unlink',x.actor,endpoint);
  assert.equal(unlinked.status,200);
  assert.equal((unlinked.body as {data:{missionCountDistinct:number;version:number}}).data.missionCountDistinct,0);
  assert.equal((unlinked.body as {data:{version:number}}).data.version,4);
  assert.equal(x.count('learning_specialty_v2_mission_links'),0);
  const resized=await x.call('POST',{...invalidRemove,expectedVersion:4},'s5-shrink',x.actor,endpoint);
  assert.equal(resized.status,200,JSON.stringify(resized.body));
  assert.equal((resized.body as {data:{levels:unknown[];tags:string[];prerequisiteIds:string[];version:number}}).data.levels.length,1);
  assert.equal(x.count('learning_specialty_v2_levels'),1);
  assert.equal(x.count('learning_specialty_v2_prerequisites'),0);
  assert.equal(x.count('learning_specialty_v2_events'),6); // 2 create + 4 successful versioned graph actions
  assert.equal(x.count('audit_events'),6);
  assert.equal(x.count('command_receipts'),6);
  assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
  x.s.close();
 });
 void it('rejects cycles, wrong-Path prerequisites, fabricated Mission ids and unauthorized actor',async()=>{
  const x=setup();
  const a=await x.call('POST',{name:'Chuyên đề màu sắc',pathProgramId:x.pathA},'s5-a');
  const b=await x.call('POST',{name:'Chuyên đề vẽ nét',pathProgramId:x.pathA},'s5-b');
  const c=await x.call('POST',{name:'Chuyên đề âm nhạc',pathProgramId:x.pathB},'s5-c');
  const ids=[a,b,c].map(r=>(r.body as {data:{id:string}}).data.id);
  const route=(id:string)=>'learning/specialties/'+id+'/commands';
  const overview=(prereqs:string[],version=1)=>({type:'SET_OVERVIEW',expectedVersion:version,levelCount:1,prerequisiteIds:prereqs,tags:['Hội họa']});
  assert.equal((await x.call('POST',overview([ids[1]!] ),'graph-a',x.actor,route(ids[0]!))).status,200);
  assert.equal((await x.call('POST',overview([ids[0]!]),'cycle-b',x.actor,route(ids[1]!))).status,409);
  assert.equal((await x.call('POST',overview([ids[2]!]),'crosspath-b',x.actor,route(ids[1]!))).status,409);
  assert.equal((await x.call('POST',overview([ids[1]!,ids[1]!]),'duplicate-b',x.actor,route(ids[1]!))).status,400);
  assert.equal((await x.call('POST',overview([ids[1]!]),undefined,x.actor,route(ids[1]!))).status,400);
  assert.equal((await x.call('POST',{...overview([]),status:'ACTIVE'},'status-b',x.actor,route(ids[1]!))).status,400);
  assert.equal((await x.call('POST',{...overview([]),levelCount:0},'zero-level',x.actor,route(ids[1]!))).status,400);
  assert.equal((await x.call('POST',{...overview([]),levelCount:13},'over-limit',x.actor,route(ids[1]!))).status,400);
  const approvedMaximum=await x.call('POST',{...overview([]),levelCount:12},'twelve-levels',x.actor,route(ids[1]!));
  assert.equal(approvedMaximum.status,200);
  assert.equal((approvedMaximum.body as {data:{levels:unknown[]}}).data.levels.length,12);
  const aRead=await x.call('GET',undefined,undefined,x.actor,'learning/specialties/'+ids[0]);
  const aLevel=(aRead.body as {data:{levels:Array<{id:string}>}}).data.levels[0]!.id;
  assert.equal((await x.call('POST',{type:'LINK_MISSION',expectedVersion:2,levelId:aLevel,missionId:id(999)},'missing-mission',x.actor,route(ids[0]!))).status,409);
  assert.equal((await x.call('POST',{type:'LINK_MISSION',expectedVersion:2,levelId:id(777),missionId:id(10)},'wrong-level',x.actor,route(ids[0]!))).status,409);
  x.s.exec("UPDATE access_roles SET role_key='manager'");
  assert.equal((await x.call('POST',overview([]),'manager-write',x.actor,route(ids[1]!))).status,403);
  x.s.exec("UPDATE access_roles SET role_key='founder'");
  x.s.prepare("UPDATE learning_specialties_v2 SET status='ACTIVE' WHERE id=?").run(ids[0]!);
  assert.equal((await x.call('POST',overview([],2),'published-write',x.actor,route(ids[0]!))).status,409);
  assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
  x.s.close();
 });
 void it('rolls back CAS, Levels, Prerequisites, events and receipts on downstream audit failure',async()=>{
  const x=setup();
  const a=await x.call('POST',{name:'Chuyên đề chân dung',pathProgramId:x.pathA},'rollback-graph');
  const sid=(a.body as {data:{id:string}}).data.id;
  const route='learning/specialties/'+sid+'/commands';
  const layout={type:'SET_OVERVIEW',expectedVersion:1,levelCount:2,prerequisiteIds:[],tags:['Portrait']};
  x.s.exec("CREATE TRIGGER audit_deny_graph BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_DENIED'); END;");
  assert.equal((await x.call('POST',layout,'graph-failed',x.actor,route)).status,500);
  assert.equal(x.count('learning_specialty_v2_levels'),0);
  assert.equal(x.count('learning_specialty_v2_events'),1);
  assert.equal(x.count('audit_events'),1);
  assert.equal(x.count('command_receipts'),1);
  const detail=await x.call('GET',undefined,undefined,x.actor,'learning/specialties/'+sid);
  assert.equal((detail.body as {data:{version:number}}).data.version,1);
  x.s.exec('DROP TRIGGER audit_deny_graph');
  const saved=await x.call('POST',layout,'graph-failed',x.actor,route);
  assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.equal(x.count('learning_specialty_v2_levels'),2);
  assert.equal(x.count('learning_specialty_v2_events'),2);
  assert.equal(x.count('command_receipts'),2);
  x.s.close();
 });
});
