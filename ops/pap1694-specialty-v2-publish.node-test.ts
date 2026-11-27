import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {executeFounderRequest} from '../src/transport/founder/founder-transport';

/** PAP-1694 / PAP-1491 SPEC-UNLOCK — isolated synthetic D1 transaction harness. */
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

void describe('PAP-1694 / SPEC-UNLOCK S1P Founder Publish — atomic DRAFT to ACTIVE',()=>{
  void it('publishes valid canonical Mission graph once; readback, immutable audit, replay and DRAFT locks',async()=>{
   const x=setup();
   const create=async(name:string,key:string)=>(await x.call('POST',{name,pathProgramId:x.pathA},key)).body as {data:{id:string;version:number}};
   const ancestor=(await create('Art Foundation Primer','pub-create-prereq')).data;
   const route=(sid:string)=>'learning/specialties/'+sid+'/commands';
   const prepare=async(sid:string,key:string,prerequisites:string[]=[] )=>{
    const plan=await x.call('POST',{type:'SET_OVERVIEW',expectedVersion:1,levelCount:1,prerequisiteIds:prerequisites,tags:[]},key+'-overview',x.actor,route(sid));
    assert.equal(plan.status,200,JSON.stringify(plan.body));
    const level=(plan.body as {data:{levels:Array<{id:string}>}}).data.levels[0]!.id;
    const linked=await x.call('POST',{type:'LINK_MISSION',expectedVersion:2,levelId:level,missionId:id(10)},key+'-link',x.actor,route(sid));
    assert.equal(linked.status,200,JSON.stringify(linked.body));
   };
   await prepare(ancestor.id,'pub-pre');
   const first=await x.call('POST',{type:'PUBLISH',expectedVersion:3},'pub-first',x.actor,route(ancestor.id));
   assert.equal(first.status,200,JSON.stringify(first.body));
   const firstDto=(first.body as {data:{status:string;version:number}}).data;
   assert.equal(firstDto.status,'ACTIVE');assert.equal(firstDto.version,4);
   assert.equal((await x.call('POST',{type:'PUBLISH',expectedVersion:3},'pub-first',x.actor,route(ancestor.id))).status,200);
   assert.equal((await x.call('POST',{type:'PUBLISH',expectedVersion:4},'pub-other',x.actor,route(ancestor.id))).status,409);
   assert.equal((await x.call('PUT',{expectedVersion:4,name:'Changed Name'},'pub-post-edit',x.actor,'learning/specialties/'+ancestor.id)).status,409);
   const target=(await create('Chibi Portrait','pub-create-target')).data;
   await prepare(target.id,'pub-target',[ancestor.id]);
   const result=await x.call('POST',{type:'PUBLISH',expectedVersion:3},'pub-target-send',x.actor,route(target.id));
   assert.equal(result.status,200,JSON.stringify(result.body));
   const dto=(result.body as {data:{version:number;status:string;missionCountDistinct:number;prerequisiteIds:string[]}}).data;
   assert.equal(dto.version,4);assert.equal(dto.status,'ACTIVE');
   assert.equal(dto.missionCountDistinct,1);assert.deepEqual(dto.prerequisiteIds,[ancestor.id]);
   const read=await x.call('GET',undefined,undefined,x.actor,'learning/specialties/'+target.id);
   assert.equal((read.body as {data:{status:string}}).data.status,'ACTIVE');
   const event=x.s.prepare("SELECT action,actor_user_id,resulting_version,payload_json FROM learning_specialty_v2_events WHERE specialty_id=? AND action='PUBLISHED'").get(target.id) as {action:string;actor_user_id:string;resulting_version:number;payload_json:string};
   assert.equal(event.action,'PUBLISHED');assert.equal(event.actor_user_id,x.actorId);
   assert.equal(event.resulting_version,4);
   const payload=JSON.parse(event.payload_json) as {before:{status:string};after:{status:string}};
   assert.equal(payload.before.status,'DRAFT');assert.equal(payload.after.status,'ACTIVE');
   const auditCount=x.count('audit_events');
   assert.equal((await x.call('POST',{type:'PUBLISH',expectedVersion:3},'pub-target-send',x.actor,route(target.id))).status,200);
   assert.equal(x.count('audit_events'),auditCount);
   assert.equal((await x.call('POST',{type:'PUBLISH',expectedVersion:3},'pub-late',x.actor,route(target.id))).status,409);
   assert.equal((await x.call('POST',{type:'SET_OVERVIEW',expectedVersion:4,levelCount:1,prerequisiteIds:[],tags:[]},'pub-graph-locked',x.actor,route(target.id))).status,409);
   assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
   x.s.close();
  });
  void it('rejects unready Level/Mission, inactive Path, invalid bodies and unauthorized role; accepts same-Path DRAFT prerequisite',async()=>{
   const x=setup();
   const sid=( (await x.call('POST',{name:'Chibi Drawing',pathProgramId:x.pathA},'pub-neg-create')).body as {data:{id:string}}).data.id;
   const route='learning/specialties/'+sid+'/commands';
   const pub=(version:number,key:string,body:unknown={type:'PUBLISH',expectedVersion:version})=>x.call('POST',body,key,x.actor,route);
   assert.equal((await pub(1,'pub-empty')).status,400);
   assert.equal((await pub(1,'pub-invalid',{type:'PUBLISH',expectedVersion:1,status:'ACTIVE'})).status,400);
   assert.equal((await pub(1,'pub-missing-version',{type:'PUBLISH'})).status,400);
   assert.equal((await pub(2,'pub-stale')).status,409);
   const overview=await x.call('POST',{type:'SET_OVERVIEW',expectedVersion:1,levelCount:1,prerequisiteIds:[],tags:[]},'pub-set-level',x.actor,route);
   assert.equal(overview.status,200);
   assert.equal((await pub(2,'pub-no-mission')).status,400);
   const level=(overview.body as {data:{levels:Array<{id:string}>}}).data.levels[0]!.id;
   assert.equal((await x.call('POST',{type:'LINK_MISSION',expectedVersion:2,levelId:level,missionId:id(10)},'pub-link',x.actor,route)).status,200);
   for(const category of ['Staff Training','MyTime']){
    x.s.prepare('UPDATE learning_missions SET category=? WHERE id=?').run(category,id(10));
    assert.equal((await pub(3,'pub-category-'+category)).status,400);
   }
   x.s.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").run(id(10));
   const beforeRace={events:x.count('learning_specialty_v2_events'),audit:x.count('audit_events'),receipts:x.count('command_receipts')};
   x.beforeNextCommit(()=>x.s.prepare("UPDATE learning_missions SET category='MyTime' WHERE id=?").run(id(10)));
   assert.equal((await pub(3,'pub-category-race')).status,409);
   assert.deepEqual({events:x.count('learning_specialty_v2_events'),audit:x.count('audit_events'),receipts:x.count('command_receipts')},beforeRace);
   x.s.prepare("UPDATE learning_missions SET category='PINO Afterschool' WHERE id=?").run(id(10));
   x.s.prepare("UPDATE learning_missions SET status='DRAFT' WHERE id=?").run(id(10));
   assert.equal((await pub(3,'pub-mission-inactive')).status,400);
   x.s.prepare("UPDATE learning_missions SET status='ACTIVE' WHERE id=?").run(id(10));
   x.s.prepare("UPDATE path_programs SET status='ARCHIVED' WHERE id=?").run(x.pathA);
   assert.equal((await pub(3,'pub-path-inactive')).status,400);
   x.s.prepare("UPDATE path_programs SET status='ACTIVE' WHERE id=?").run(x.pathA);
   const preceding=( (await x.call('POST',{name:'Draft Prerequisite',pathProgramId:x.pathA},'pub-precreate')).body as {data:{id:string}}).data.id;
   assert.equal((await x.call('POST',{type:'SET_OVERVIEW',expectedVersion:3,levelCount:1,prerequisiteIds:[preceding],tags:[]},'pub-add-prereq',x.actor,route)).status,200);
   // PAP-1694 #45843: inactive prerequisites allowed; reference integrity remains mandatory.
   // Wrong-Path prerequisite rejection is covered by the draft graph command suite; Path is immutable.
   x.s.exec("UPDATE access_roles SET role_key='manager'");
   assert.equal((await pub(4,'pub-manager-role')).status,403);
   x.s.exec("UPDATE access_roles SET role_key='founder'");
   assert.equal(x.count('learning_specialties_v2'),2);
   assert.equal((x.s.prepare('SELECT status FROM learning_specialties_v2 WHERE id=?').get(sid) as {status:string}).status,'DRAFT');
   assert.equal((x.s.prepare("SELECT COUNT(*) n FROM learning_specialty_v2_events WHERE action='PUBLISHED'").get() as {n:number}).n,0);
   const allowed=await pub(4,'pub-prereq-draft-allowed');
   assert.equal(allowed.status,200,JSON.stringify(allowed.body));
   assert.deepEqual((allowed.body as {data:{status:string;version:number;prerequisiteIds:string[]}}).data.prerequisiteIds,[preceding]);
   assert.equal((allowed.body as {data:{status:string;version:number}}).data.status,'ACTIVE');
   assert.equal((allowed.body as {data:{status:string;version:number}}).data.version,5);
   x.s.close();
  });
  void it('rolls back status, event, audit, receipt on audit rejection; succeeds after audit is repaired',async()=>{
   const x=setup();
   const sid=((await x.call('POST',{name:'Portrait Basics',pathProgramId:x.pathA},'pub-atomic-create')).body as {data:{id:string}}).data.id;
   const route='learning/specialties/'+sid+'/commands';
   const lay=await x.call('POST',{type:'SET_OVERVIEW',expectedVersion:1,levelCount:1,prerequisiteIds:[],tags:[]},'pub-atomic-overview',x.actor,route);
   assert.equal(lay.status,200);
   const lid=(lay.body as {data:{levels:Array<{id:string}>}}).data.levels[0]!.id;
   assert.equal((await x.call('POST',{type:'LINK_MISSION',expectedVersion:2,levelId:lid,missionId:id(10)},'pub-atomic-link',x.actor,route)).status,200);
   const before={events:x.count('learning_specialty_v2_events'),audit:x.count('audit_events'),receipts:x.count('command_receipts')};
   x.s.exec("CREATE TRIGGER deny_publish_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_DENIED'); END;");
   assert.equal((await x.call('POST',{type:'PUBLISH',expectedVersion:3},'pub-atomic',x.actor,route)).status,500);
   assert.equal((x.s.prepare('SELECT status,version FROM learning_specialties_v2 WHERE id=?').get(sid) as {status:string;version:number}).status,'DRAFT');
   assert.equal(x.count('learning_specialty_v2_events'),before.events);
   assert.equal(x.count('audit_events'),before.audit);
   assert.equal(x.count('command_receipts'),before.receipts);
   x.s.exec('DROP TRIGGER deny_publish_audit');
   const result=await x.call('POST',{type:'PUBLISH',expectedVersion:3},'pub-atomic',x.actor,route);
   assert.equal(result.status,200,JSON.stringify(result.body));
   assert.equal((result.body as {data:{status:string}}).data.status,'ACTIVE');
   assert.equal(x.count('learning_specialty_v2_events'),before.events+1);
   assert.equal(x.count('audit_events'),before.audit+1);
   assert.equal(x.count('command_receipts'),before.receipts+1);
   x.s.close();
  });
});
