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
 const db={
  prepare:(sql:string)=>new Stmt(sql),
  async batch(statements:Stmt[]){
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
 return {s,call,count,actor,actorId,pathA,pathB};
}

void describe('PAP-1731 / SPEC-UNLOCK S1L-U zero-prep Unpublish',()=>{
 async function activated(x:ReturnType<typeof setup>,name:string,stem:string,prerequisiteIds:string[]=[]){
  const draft=await x.call('POST',{name,pathProgramId:x.pathA},stem+'-create');
  assert.equal(draft.status,201,JSON.stringify(draft.body));
  const sid=(draft.body as {data:{id:string}}).data.id;
  const route='learning/specialties/'+sid+'/commands';
  const overview=await x.call('POST',{type:'SET_OVERVIEW',expectedVersion:1,levelCount:1,prerequisiteIds,tags:[]},stem+'-overview',x.actor,route);
  assert.equal(overview.status,200,JSON.stringify(overview.body));
  const level=(overview.body as {data:{levels:Array<{id:string}>}}).data.levels[0]!.id;
  assert.equal((await x.call('POST',{type:'LINK_MISSION',expectedVersion:2,levelId:level,missionId:id(10)},stem+'-link',x.actor,route)).status,200);
  const pub=await x.call('POST',{type:'PUBLISH',expectedVersion:3},stem+'-publish',x.actor,route);
  assert.equal(pub.status,200,JSON.stringify(pub.body));
  return {sid,route};
 }
 void it('one command zero prep: keeps published snapshot, synthetic existing rights and ACTIVE dependents; blocks new ACTIVE catalog admissions',async()=>{
  const x=setup();
  const ancestor=await activated(x,'Foundational Art','u-a');
  const dependent=await activated(x,'Dependent Artwork','u-b',[ancestor.sid]);
  // This is a synthetic read-only grant projection; real S2 Grant writer remains a separate delivery.
  x.s.exec("CREATE TABLE synthetic_existing_grants(id TEXT PRIMARY KEY,specialty_id TEXT NOT NULL,published_event_version INTEGER NOT NULL,progress_json TEXT NOT NULL)");
  x.s.prepare("INSERT INTO synthetic_existing_grants VALUES (?,?,4,?)").run(id(900),ancestor.sid,'{"completedMissionIds":["a"],"progress":60}');
  x.s.prepare("INSERT INTO synthetic_existing_grants VALUES (?,?,4,?)").run(id(901),ancestor.sid,'{"completedMissionIds":[],"progress":10}');
  const publishedBefore=x.s.prepare("SELECT payload_json FROM learning_specialty_v2_events WHERE specialty_id=? AND action='PUBLISHED'").get(ancestor.sid) as {payload_json:string};
  const grantsBefore=x.s.prepare("SELECT * FROM synthetic_existing_grants ORDER BY id").all();
  const counts={events:x.count('learning_specialty_v2_events'),audits:x.count('audit_events'),receipts:x.count('command_receipts')};
  const result=await x.call('POST',{type:'UNPUBLISH',expectedVersion:4},'u-one',x.actor,ancestor.route);
  assert.equal(result.status,200,JSON.stringify(result.body));
  const dto=(result.body as {data:{status:string;version:number;levels:unknown[]}}).data;
  assert.equal(dto.status,'DRAFT');assert.equal(dto.version,5);assert.equal(dto.levels.length,1);
  assert.equal(x.count('learning_specialty_v2_events'),counts.events+1);
  assert.equal(x.count('audit_events'),counts.audits+1);
  assert.equal(x.count('command_receipts'),counts.receipts+1);
  assert.deepEqual(x.s.prepare("SELECT * FROM synthetic_existing_grants ORDER BY id").all(),grantsBefore);
  const publishedAfter=x.s.prepare("SELECT payload_json FROM learning_specialty_v2_events WHERE specialty_id=? AND action='PUBLISHED'").get(ancestor.sid) as {payload_json:string};
  assert.equal(publishedAfter.payload_json,publishedBefore.payload_json,'Published version immutable');
  const unpublishEvent=x.s.prepare("SELECT action,resulting_version,payload_json FROM learning_specialty_v2_events WHERE specialty_id=? AND action='UNPUBLISHED'").get(ancestor.sid) as {action:string;resulting_version:number;payload_json:string};
  assert.equal(unpublishEvent.action,'UNPUBLISHED');assert.equal(unpublishEvent.resulting_version,5);
  const payload=JSON.parse(unpublishEvent.payload_json) as {before:{status:string;levels:unknown[]};after:{status:string}};
  assert.equal(payload.before.status,'ACTIVE');assert.equal(payload.after.status,'DRAFT');assert.equal(payload.before.levels.length,1);
  assert.equal((x.s.prepare("SELECT status FROM learning_specialties_v2 WHERE id=?").get(dependent.sid) as {status:string}).status,'ACTIVE');
  assert.equal((x.s.prepare("SELECT COUNT(*) AS n FROM learning_specialty_v2_prerequisites WHERE specialty_id=? AND prerequisite_specialty_id=?").get(dependent.sid,ancestor.sid) as {n:number}).n,1);
  assert.equal((await x.call('POST',{type:'UNPUBLISH',expectedVersion:4},'u-one',x.actor,ancestor.route)).status,200,'idempotent replay');
  assert.equal(x.count('audit_events'),counts.audits+1,'one audit only');
  assert.equal((await x.call('POST',{type:'UNPUBLISH',expectedVersion:4},'u-stale',x.actor,ancestor.route)).status,409);
  assert.equal((await x.call('POST',{type:'UNPUBLISH',expectedVersion:5},'u-already',x.actor,ancestor.route)).status,409);
  const active=await x.call('GET',undefined,undefined,x.actor,'learning/specialties?status=ACTIVE');
  assert.equal((active.body as {data:Array<{id:string}>}).data.some(s=>s.id===ancestor.sid),false,'new admission must not see DRAFT');
  assert.equal((active.body as {data:Array<{id:string}>}).data.some(s=>s.id===dependent.sid),true);
  assert.equal((await x.call('PUT',{expectedVersion:5,name:'Updated Draft Name'},'u-new-draft',x.actor,'learning/specialties/'+ancestor.sid)).status,200,'DRAFT editable');
  assert.equal((x.s.prepare("SELECT payload_json FROM learning_specialty_v2_events WHERE specialty_id=? AND action='PUBLISHED'").get(ancestor.sid) as {payload_json:string}).payload_json,publishedBefore.payload_json,'DRAFT mutation cannot rewrite Published');
  assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
  x.s.close();
 });
 void it('rejects non-Founder actor, invalid bodies, DRAFT and stale version without altering events',async()=>{
  const x=setup(),v=await activated(x,'Ocean Painting','u-neg');
  const bad=[
   {type:'UNPUBLISH',expectedVersion:0},{type:'UNPUBLISH',expectedVersion:4,status:'DRAFT'},
   {type:'UNPUBLISH',expectedVersion:'4'},{type:'UNPUBLISH'},{type:'DELETE',expectedVersion:4}
  ];
  for(const [i,body] of bad.entries())assert.equal((await x.call('POST',body,'u-invalid-'+i,x.actor,v.route)).status,400);
  assert.equal((await x.call('POST',{type:'UNPUBLISH',expectedVersion:3},'u-version',x.actor,v.route)).status,409);
  x.s.exec("UPDATE access_roles SET role_key='manager'");
  assert.equal((await x.call('POST',{type:'UNPUBLISH',expectedVersion:4},'u-not-founder',x.actor,v.route)).status,403);
  x.s.exec("UPDATE access_roles SET role_key='founder'");
  assert.equal((x.s.prepare("SELECT status FROM learning_specialties_v2 WHERE id=?").get(v.sid) as {status:string}).status,'ACTIVE');
  assert.equal((x.s.prepare("SELECT COUNT(*) n FROM learning_specialty_v2_events WHERE action='UNPUBLISHED'").get() as {n:number}).n,0);
  x.s.close();
 });
 void it('atomic rollback on audit failure and safe retry with same idempotency key',async()=>{
  const x=setup(),v=await activated(x,'No Manual Prep','u-race');
  const before={events:x.count('learning_specialty_v2_events'),audit:x.count('audit_events'),receipts:x.count('command_receipts')};
  x.s.exec("CREATE TRIGGER deny_unpublish_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_DENIED'); END;");
  assert.equal((await x.call('POST',{type:'UNPUBLISH',expectedVersion:4},'u-retry',x.actor,v.route)).status,500);
  assert.equal((x.s.prepare("SELECT status FROM learning_specialties_v2 WHERE id=?").get(v.sid) as {status:string}).status,'ACTIVE');
  assert.equal(x.count('learning_specialty_v2_events'),before.events);
  assert.equal(x.count('audit_events'),before.audit);
  assert.equal(x.count('command_receipts'),before.receipts);
  x.s.exec('DROP TRIGGER deny_unpublish_audit');
  const success=await x.call('POST',{type:'UNPUBLISH',expectedVersion:4},'u-retry',x.actor,v.route);
  assert.equal(success.status,200,JSON.stringify(success.body));
  assert.equal(x.count('learning_specialty_v2_events'),before.events+1);
  assert.equal(x.count('audit_events'),before.audit+1);
  assert.equal(x.count('command_receipts'),before.receipts+1);
  x.s.close();
 });
});

void describe('PAP-1731 / PAP-1491 SPEC-UNLOCK S1L-A Archive/Restore fail-closed',()=>{
 async function draft(x:ReturnType<typeof setup>,name:string,stem:string){
  const r=await x.call('POST',{name,pathProgramId:x.pathA},stem+'-draft');
  assert.equal(r.status,201,JSON.stringify(r.body));
  const sid=(r.body as {data:{id:string}}).data.id;
  return {sid,route:'learning/specialties/'+sid+'/commands'};
 }
 async function active(x:ReturnType<typeof setup>,name:string,stem:string){
  const d=await draft(x,name,stem);
  const ov=await x.call('POST',{type:'SET_OVERVIEW',expectedVersion:1,levelCount:1,prerequisiteIds:[],tags:[]},stem+'-ov',x.actor,d.route);
  assert.equal(ov.status,200);
  const level=(ov.body as {data:{levels:Array<{id:string}>}}).data.levels[0]!.id;
  assert.equal((await x.call('POST',{type:'LINK_MISSION',expectedVersion:2,levelId:level,missionId:id(10)},stem+'-link',x.actor,d.route)).status,200);
  assert.equal((await x.call('POST',{type:'PUBLISH',expectedVersion:3},stem+'-pub',x.actor,d.route)).status,200);
  return d;
 }
 void it('DRAFT never published: Archive→Restore preserves id, graph and audit; replay, stale and list filter',async()=>{
  const x=setup(),d=await draft(x,'Never Published Archive','a-1');
  const base={events:x.count('learning_specialty_v2_events'),audits:x.count('audit_events'),receipts:x.count('command_receipts')};
  const archive=await x.call('POST',{type:'ARCHIVE',expectedVersion:1},'a-one',x.actor,d.route);
  assert.equal(archive.status,200,JSON.stringify(archive.body));
  const a=(archive.body as {data:{id:string;status:string;version:number}}).data;
  assert.equal(a.id,d.sid);assert.equal(a.status,'ARCHIVED');assert.equal(a.version,2);
  const filtered=await x.call('GET',undefined,undefined,x.actor,'learning/specialties?status=ARCHIVED');
  assert.equal((filtered.body as {data:Array<{id:string}>}).data.some(v=>v.id===d.sid),true);
  const activeList=await x.call('GET',undefined,undefined,x.actor,'learning/specialties?status=ACTIVE');
  assert.equal((activeList.body as {data:Array<{id:string}>}).data.some(v=>v.id===d.sid),false);
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:1},'a-one',x.actor,d.route)).status,200);
  assert.equal(x.count('learning_specialty_v2_events'),base.events+1);
  assert.equal(x.count('audit_events'),base.audits+1);
  assert.equal(x.count('command_receipts'),base.receipts+1);
  const restore=await x.call('POST',{type:'RESTORE',expectedVersion:2},'r-one',x.actor,d.route);
  assert.equal(restore.status,200,JSON.stringify(restore.body));
  const restored=(restore.body as {data:{status:string;version:number}}).data;
  assert.equal(restored.status,'DRAFT');assert.equal(restored.version,3);
  assert.equal((await x.call('POST',{type:'RESTORE',expectedVersion:2},'r-one',x.actor,d.route)).status,200);
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:1},'a-stale',x.actor,d.route)).status,409);
  assert.equal((await x.call('POST',{type:'RESTORE',expectedVersion:3},'r-again',x.actor,d.route)).status,409);
  assert.deepEqual(JSON.parse(JSON.stringify(x.s.prepare("SELECT action,resulting_version FROM learning_specialty_v2_events WHERE specialty_id=? ORDER BY resulting_version").all(d.sid))),
   [{action:'DRAFT_CREATED',resulting_version:1},{action:'ARCHIVED',resulting_version:2},{action:'RESTORED',resulting_version:3}]);
  assert.equal(x.count('audit_events'),base.audits+2);
  assert.equal(x.count('command_receipts'),base.receipts+2);
  assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
  x.s.close();
 });
 void it('published ACTIVE and formerly published DRAFT fail closed without durable Grant proof; Unpublish remains zero-prep',async()=>{
  const x=setup(),v=await active(x,'Historic Right Guard','a-2');
  const before=x.s.prepare("SELECT payload_json FROM learning_specialty_v2_events WHERE specialty_id=? AND action='PUBLISHED'").get(v.sid) as {payload_json:string};
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:4},'a-active',x.actor,v.route)).status,409);
  assert.equal((await x.call('POST',{type:'UNPUBLISH',expectedVersion:4},'u-unchanged',x.actor,v.route)).status,200);
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:5},'a-former',x.actor,v.route)).status,409);
  assert.equal((x.s.prepare("SELECT payload_json FROM learning_specialty_v2_events WHERE specialty_id=? AND action='PUBLISHED'").get(v.sid) as {payload_json:string}).payload_json,before.payload_json);
  assert.equal((x.s.prepare("SELECT status FROM learning_specialties_v2 WHERE id=?").get(v.sid) as {status:string}).status,'DRAFT');
  x.s.close();
 });
 void it('ACTIVE dependent blocks never-published DRAFT; roles, bad bodies, and wrong-state Restore fail',async()=>{
  const x=setup(),parent=await draft(x,'Dependent Guard Target','a-3'),dep=await active(x,'Dependent Active','a-4');
  x.s.prepare('INSERT INTO learning_specialty_v2_prerequisites VALUES (?,?,?,?)').run(dep.sid,parent.sid,'2026-11-09T00:00:00.000Z',x.actorId);
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:1},'a-dependent',x.actor,parent.route)).status,409);
  assert.equal((await x.call('POST',{type:'RESTORE',expectedVersion:1},'r-bad-state',x.actor,parent.route)).status,409);
  for(const [i,body] of [{type:'ARCHIVE',expectedVersion:0},{type:'RESTORE',expectedVersion:'1'},{type:'ARCHIVE',expectedVersion:1,role:'founder'},{type:'DELETE',expectedVersion:1}].entries())
   assert.equal((await x.call('POST',body,'bad-'+i,x.actor,parent.route)).status,400);
  x.s.exec("UPDATE access_roles SET role_key='manager'");
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:1},'a-manager',x.actor,parent.route)).status,403);
  x.s.close();
 });
 void it('audit failure rolls back Archive + event + receipt and permits same-key retry',async()=>{
  const x=setup(),v=await draft(x,'Atomic Archive Retry','a-5');
  const base={e:x.count('learning_specialty_v2_events'),a:x.count('audit_events'),r:x.count('command_receipts')};
  x.s.exec("CREATE TRIGGER deny_archive_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_DENIED'); END;");
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:1},'a-retry',x.actor,v.route)).status,500);
  assert.equal((x.s.prepare("SELECT status FROM learning_specialties_v2 WHERE id=?").get(v.sid) as {status:string}).status,'DRAFT');
  assert.equal(x.count('learning_specialty_v2_events'),base.e);
  assert.equal(x.count('audit_events'),base.a);
  assert.equal(x.count('command_receipts'),base.r);
  x.s.exec('DROP TRIGGER deny_archive_audit');
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:1},'a-retry',x.actor,v.route)).status,200);
  assert.equal(x.count('learning_specialty_v2_events'),base.e+1);
  assert.equal(x.count('audit_events'),base.a+1);
  assert.equal(x.count('command_receipts'),base.r+1);
  x.s.close();
 });
});

void describe('PAP-1731 / PAP-1491 SPEC-UNLOCK S1L-A bounded Founder History',()=>{
 void it('reads only redacted immutable events in descending version, correct cursor and no write',async()=>{
  const x=setup();
  const create=await x.call('POST',{name:'Read-Only History Subject',pathProgramId:x.pathA},'hist-create');
  assert.equal(create.status,201,JSON.stringify(create.body));
  const sid=(create.body as {data:{id:string}}).data.id,route='learning/specialties/'+sid;
  assert.equal((await x.call('POST',{type:'ARCHIVE',expectedVersion:1},'hist-arch',x.actor,route+'/commands')).status,200);
  assert.equal((await x.call('POST',{type:'RESTORE',expectedVersion:2},'hist-rest',x.actor,route+'/commands')).status,200);
  const before={events:x.count('learning_specialty_v2_events'),audit:x.count('audit_events'),receipts:x.count('command_receipts')};
  const first=await x.call('GET',undefined,undefined,x.actor,route+'/history?limit=2');
  assert.equal(first.status,200,JSON.stringify(first.body));
  const dto=(first.body as {data:{events:Array<Record<string,unknown>>;nextCursor:string|null}}).data;
  assert.equal(dto.events.length,2);
  assert.deepEqual(dto.events.map(e=>e.action),['Khôi phục','Lưu trữ']);
  assert.equal(dto.nextCursor,'2');
  assert.equal(dto.events.every(e=>e.redacted===true&&e.actorId===null&&e.actorLabel===null&&
   e.before===null&&e.after===null&&e.description===null&&e.outcome==='succeeded'),true);
  assert.equal(JSON.stringify(dto).includes('payload_json'),false);
  assert.equal(JSON.stringify(dto).includes(x.actorId),false);
  const second=await x.call('GET',undefined,undefined,x.actor,route+'/history?limit=2&beforeVersion=2');
  assert.equal(second.status,200);
  const page=(second.body as {data:{events:Array<{action:string}>;nextCursor:string|null}}).data;
  assert.deepEqual(page.events.map(e=>e.action),['Tạo chuyên đề']);assert.equal(page.nextCursor,null);
  for(const q of ['?limit=0','?limit=51','?beforeVersion=no','?unknown=1','?limit=2&limit=1','?beforeVersion=100'])
   assert.equal((await x.call('GET',undefined,undefined,x.actor,route+'/history'+q)).status,400,q);
  assert.equal((await x.call('POST',{},'fakepost',x.actor,route+'/history')).status,405);
  assert.deepEqual({events:x.count('learning_specialty_v2_events'),audit:x.count('audit_events'),receipts:x.count('command_receipts')},before);
  x.s.exec("UPDATE access_roles SET role_key='manager'");
  assert.equal((await x.call('GET',undefined,undefined,x.actor,route+'/history')).status,403);
  x.s.close();
 });
});
