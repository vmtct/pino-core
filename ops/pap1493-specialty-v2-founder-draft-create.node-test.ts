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
void describe('PAP-1493 / SPEC-UNLOCK — Founder DRAFT create (no publish or grant)',()=>{
 void it('creates exactly one DRAFT with atomic V2 event, system audit and immutable replay receipt',async()=>{
  const x=setup();
  const body={pathProgramId:x.pathA,name:'Anime căn bản',description:'Khởi đầu'};
  const first=await x.call('POST',body,'create-a');
  assert.equal(first.status,201);
  const dto=(first.body as {data:{id:string;version:number;status:string;missionCountDistinct:number;tags:string[]}}).data;
  assert.match(dto.id,/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  assert.equal(dto.version,1);assert.equal(dto.status,'DRAFT');
  assert.equal(dto.missionCountDistinct,0);assert.deepEqual(dto.tags,[]);
  assert.equal(x.count('learning_specialties_v2'),1);
  assert.equal(x.count('learning_specialty_v2_events'),1);
  assert.equal(x.count('audit_events'),1);
  assert.equal(x.count('command_receipts'),1);
  const again=await x.call('POST',body,'create-a');
  assert.equal(again.status,201);assert.deepEqual(again.body,first.body);
  assert.equal(x.count('learning_specialties_v2'),1);
  assert.equal(x.count('learning_specialty_v2_events'),1);
  assert.equal(x.count('command_receipts'),1);
  assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
  x.s.close();
 });
 void it('fails closed on replay mismatch, missing key, unauthorized actor and forbidden publish',async()=>{
  const x=setup(),body={pathProgramId:x.pathA,name:'Chuyên đề chân dung'};
  assert.equal((await x.call('POST',body)).status,400);
  assert.equal((await x.call('POST',body,'   ')).status,400);
  assert.equal((await x.call('POST',{...body,status:'ACTIVE'},'publish')).status,400);
  assert.equal((await x.call('POST',{...body,studentId:x.actorId},'invalid')).status,400);
  assert.equal((await x.call('POST',{...body,tags:['Art','art']},'duplicate-tags')).status,400);
  assert.equal((await x.call('POST',{...body,pathProgramId:id(900)},'missing-path')).status,400);
  assert.equal((await x.call('POST',{...body,pathProgramId:id(8)},'staging-fixture')).status,400);
  assert.equal((await x.call('POST',{...body,status:'DRAFT'},'status-overwrite')).status,400);
  assert.equal((await x.call('POST',body,'valid')).status,201);
  assert.equal((await x.call('POST',{...body,name:'Changed'},'valid')).status,409);
  x.s.exec("UPDATE access_roles SET role_key='manager'");
  assert.equal((await x.call('POST',body,'manager-attempt')).status,403);
  assert.equal(x.count('learning_specialties_v2'),1);
  assert.equal(x.count('learning_specialty_v2_events'),1);
  x.s.close();
 });
 void it('rolls back all rows if system audit insertion fails and allows legitimate retry',async()=>{
  const x=setup(),body={pathProgramId:x.pathB,name:'DRAFT melody'};
  x.s.exec("CREATE TRIGGER audit_deny BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_DENIED'); END;");
  const failed=await x.call('POST',body,'transaction-key');
  assert.equal(failed.status,500);
  for(const table of ['learning_specialties_v2','learning_specialty_v2_events','audit_events','command_receipts'])
   assert.equal(x.count(table),0,table+' was not rolled back');
  x.s.exec('DROP TRIGGER audit_deny');
  const saved=await x.call('POST',body,'transaction-key');
  assert.equal(saved.status,201);
  assert.equal(x.count('learning_specialty_v2_events'),1);
  assert.equal(x.count('command_receipts'),1);
  x.s.close();
 });
 void it('updates only DRAFT metadata with expectedVersion CAS, append-only audit and stable idempotent replay',async()=>{
  const x=setup(),created=await x.call('POST',{pathProgramId:x.pathA,name:'Bút chì'},'create-edit');
  assert.equal(created.status,201);
  const specialtyId=(created.body as {data:{id:string}}).data.id;
  const route='learning/specialties/'+specialtyId;
  const change={expectedVersion:1,name:'Bút chì nâng cao',tags:['Art']};
  const updated=await x.call('PUT',change,'edit-one',x.actor,route);
  assert.equal(updated.status,200);
  const dto=(updated.body as {data:{name:string;version:number;tags:string[]}}).data;
  assert.equal(dto.name,'Bút chì nâng cao');
  assert.equal(dto.version,2);assert.deepEqual(dto.tags,['Art']);
  assert.equal(x.count('learning_specialties_v2'),1);
  assert.equal(x.count('learning_specialty_v2_events'),2);
  assert.equal(x.count('audit_events'),2);
  assert.equal(x.count('command_receipts'),2);
  assert.deepEqual((await x.call('PUT',change,'edit-one',x.actor,route)).body,updated.body);
  assert.equal((await x.call('PUT',{...change,name:'Different'},'edit-one',x.actor,route)).status,409);
  assert.equal((await x.call('PUT',change,'edit-two',x.actor,route)).status,409);
  assert.equal((await x.call('PUT',{...change,pathProgramId:x.pathB},'invalid-path',x.actor,route)).status,400);
  assert.equal((await x.call('PUT',{...change,status:'ACTIVE'},'publish',x.actor,route)).status,400);
  assert.equal((await x.call('PUT',{...change,expectedVersion:2,tags:['ART','art']},'tags-duplicate',x.actor,route)).status,400);
  assert.equal(x.count('learning_specialty_v2_events'),2);
  const readback=await x.call('GET',undefined,undefined,x.actor,route);
  assert.equal((readback.body as {data:{version:number}}).data.version,2);
  x.s.prepare("UPDATE learning_specialties_v2 SET status='ACTIVE' WHERE id=?").run(specialtyId);
  assert.equal((await x.call('PUT',{expectedVersion:2,name:'No historical rewrite'},'published-attempt',x.actor,route)).status,409);
  assert.equal(x.count('learning_specialty_v2_events'),2);
  x.s.exec("UPDATE access_roles SET role_key='manager'");
  assert.equal((await x.call('PUT',{expectedVersion:2,name:'Forbidden edit'},'manager-edit',x.actor,route)).status,403);
  assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
  x.s.close();
 });
 void it('fails closed with rollback when versioned UPDATE affects zero rows',async()=>{
  const x=setup(),created=await x.call('POST',{pathProgramId:x.pathA,name:'Nhạc Film'},'new-draft');
  const specialtyId=(created.body as {data:{id:string}}).data.id;
  const route='learning/specialties/'+specialtyId;
  x.s.exec("CREATE TRIGGER update_deny BEFORE UPDATE ON learning_specialties_v2 BEGIN SELECT RAISE(IGNORE); END;");
  assert.equal((await x.call('PUT',{expectedVersion:1,name:'Nhạc Film 2'},'edit-trigger',x.actor,route)).status,409);
  assert.equal(x.count('learning_specialty_v2_events'),1);
  assert.equal(x.count('command_receipts'),1);
  assert.equal(x.count('audit_events'),1);
  x.s.exec('DROP TRIGGER update_deny');
  assert.equal((await x.call('PUT',{expectedVersion:1,name:'Nhạc Film 2'},'edit-trigger',x.actor,route)).status,200);
  assert.equal(x.count('learning_specialty_v2_events'),2);
  assert.equal(x.count('command_receipts'),2);
  x.s.close();
 });
 void it('PAP-1493 S5: normalized Vietnamese Name unique per Path on create and edit',async()=>{
  const x=setup();
  const first=await x.call('POST',{pathProgramId:x.pathA,name:'Vẽ   Chibi'},'unique-a');
  assert.equal(first.status,201);
  const firstId=(first.body as {data:{id:string}}).data.id;
  assert.equal((await x.call('POST',{pathProgramId:x.pathA,name:'  ve chibi '},'unique-dup')).status,409);
  assert.equal((await x.call('POST',{pathProgramId:x.pathB,name:'VE CHIBI'},'other-path')).status,201);
  const second=await x.call('POST',{pathProgramId:x.pathA,name:'Chân dung'},'unique-b');
  assert.equal(second.status,201);
  const secondId=(second.body as {data:{id:string}}).data.id;
  const route='learning/specialties/'+secondId;
  assert.equal((await x.call('PUT',{expectedVersion:1,name:' vE    CHIBI '},'collision',x.actor,route)).status,409);
  assert.equal((await x.call('PUT',{expectedVersion:1,description:'Giữ nguyên tên'},'valid-desc',x.actor,route)).status,200);
  assert.equal(((await x.call('GET',undefined,undefined,x.actor,route)).body as {data:{name:string}}).data.name,'Chân dung');
  assert.equal(x.count('learning_specialties_v2'),3);
  assert.equal(x.count('command_receipts'),4);
  assert.equal(x.count('learning_specialty_v2_events'),4);
  assert.equal((await x.call('GET',undefined,undefined,x.actor,'learning/specialties/'+firstId)).status,200);
  assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
  x.s.close();
 });

});
