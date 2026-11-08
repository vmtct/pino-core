import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {executeFounderRequest} from '../src/transport/founder/founder-transport';

/** PAP-1493 / SPEC-UNLOCK: in-memory D1-auth simulation, not live Staging E2E. */
const id=(n:number)=>'01a03c6e-cc58-7d81-ac8e-'+n.toString(16).padStart(12,'0');
function setup(){
 const s=new DatabaseSync(':memory:');
 s.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE path_programs(id TEXT PRIMARY KEY,code TEXT NOT NULL,display_name TEXT NOT NULL,status TEXT NOT NULL);
 CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_role_assignments(
 id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,
 status TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);
 CREATE TABLE learning_missions(
 id TEXT PRIMARY KEY, path_program_id TEXT,status TEXT,reconciliation_status TEXT);`);
 const actorId=id(1),roleId=id(2),pathA=id(3),pathB=id(4);
 s.prepare("INSERT INTO access_users VALUES (?,NULL,'active')").run(actorId);
 s.prepare("INSERT INTO access_roles VALUES (?,'founder','system','active')").run(roleId);
 s.prepare("INSERT INTO access_role_assignments VALUES (?,?,?,'GLOBAL',NULL,'active','2020-01-01T00:00:00.000Z',NULL)").run(id(5),actorId,roleId);
 const canonicalPaths=[
  [pathA,'little-piner-art','Little Piner Art'],
  [pathB,'little-piner-piano','Little Piner Piano'],
  [id(6),'artchitect','Artchitect'],
  [id(7),'pianohouse','PianoHouse'],
 ] as const;
 for(const [pathId,code,label] of canonicalPaths)s.prepare("INSERT INTO path_programs VALUES (?,?,?,'ACTIVE')").run(pathId,code,label);
 s.prepare("INSERT INTO path_programs VALUES (?,'staging-fixture','Fixture Only','ACTIVE')").run(id(8));
 s.prepare("INSERT INTO learning_missions VALUES (?,?,'ACTIVE','READY')").run(id(10),pathA);
 s.exec(readFileSync(new URL('../migrations/0170_specialty_unlock_v2_catalog.sql',import.meta.url),'utf8'));
 const specialty=(n:number,name:string,path:string,status='DRAFT')=>s.prepare(`INSERT INTO learning_specialties_v2
 (id,path_program_id,name,status,tags_json,created_at,updated_at,created_by_user_id,updated_by_user_id)
 VALUES (?,?,?,?,?,'2026-11-05','2026-11-05',?,?)`).run(id(n),path,name,status,'["art"]',actorId,actorId);
 specialty(20,'Vẽ chân dung',pathA);
 specialty(21,'Vẽ vật thể',pathA);
 specialty(22,'Piano nhạc lý',pathB);
 s.prepare(`INSERT INTO learning_specialty_v2_levels
 (id,specialty_id,sort_order,name,created_at,updated_at)
 VALUES (?,?,1,'Cấp 1','2026-11-05','2026-11-05')`).run(id(30),id(20));
 s.prepare(`INSERT INTO learning_specialty_v2_mission_links
 (specialty_id,level_id,mission_id,created_at,created_by_user_id)
 VALUES (?,?,?,'2026-11-05',?)`).run(id(20),id(30),id(10),actorId);
 s.prepare(`INSERT INTO learning_specialty_v2_prerequisites
 (specialty_id,prerequisite_specialty_id,created_at,created_by_user_id)
 VALUES (?,?,'2026-11-05',?)`).run(id(21),id(20),actorId);
 // Publish only after building catalog membership while it is still DRAFT.
 s.exec("UPDATE learning_specialties_v2 SET status='ACTIVE'");
 class Stmt {
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args);}
  first<T>(){return Promise.resolve((s.prepare(this.sql).get(...this.args as [])??null) as T|null);}
  all<T>(){return Promise.resolve({results:s.prepare(this.sql).all(...this.args as []) as T[]});}
  run(){return Promise.resolve(s.prepare(this.sql).run(...this.args as []));}
 }
 const db={prepare:(sql:string)=>new Stmt(sql)};
 const actor={actorType:'founder' as const,subject:actorId};
 // Transport integration fixture deliberately implements only the accessed Env properties.
 const fixtureEnv:unknown={DB:db,APP_ENV:'development'};
 const call=(method:string,path:string)=>executeFounderRequest(
  fixtureEnv as Env,{method,path},actor);
 return {s,call,actorId,pathA,pathB};
}
void describe('PAP-1493 / SPEC-UNLOCK Founder read-only V2 Catalog',()=>{
 void it('exposes precisely four active canonical Path IDs, excludes fixture and fails closed on missing Path',async()=>{
  const x=setup();
  const options=await x.call('GET','learning/specialties/path-options');
  assert.equal(options.status,200);
  assert.deepEqual((options.body as {data:Array<{id:string;code:string;label:string}>}).data,[
   {id:x.pathA,code:'little-piner-art',label:'Little Piner Art'},
   {id:x.pathB,code:'little-piner-piano',label:'Little Piner Piano'},
   {id:id(6),code:'artchitect',label:'Artchitect'},
   {id:id(7),code:'pianohouse',label:'PianoHouse'},
  ]);
  assert.equal((await x.call('GET','learning/specialties/path-options?all=1')).status,400);
  x.s.exec("UPDATE path_programs SET status='INACTIVE' WHERE code='pianohouse'");
  assert.equal((await x.call('GET','learning/specialties/path-options')).status,503);
  x.s.close();
 });
 void it('returns same-Path list, real Mission count and grouped detail without V1 purchase',async()=>{
  const x=setup();
  const list=await x.call('GET',`learning/specialties?pathProgramId=${x.pathA}&status=ACTIVE&limit=10`);
  assert.equal(list.status,200);
  const rows=(list.body as {data:Array<{id:string;missionCountDistinct:number}>}).data;
  assert.deepEqual(rows.map(r=>r.id),[id(20),id(21)]);
  assert.equal(rows[0]?.missionCountDistinct,1);
  const detail=await x.call('GET',`learning/specialties/${id(20)}`);
  assert.equal(detail.status,200);
  assert.partialDeepStrictEqual((detail.body as {data:unknown}).data,{
   id:id(20),pathProgramId:x.pathA,tags:['art'],missionCountDistinct:1,
   levels:[{id:id(30),order:1,name:'Cấp 1',missionIds:[id(10)]}],
   prerequisiteIds:[],
  });
  const dependent=await x.call('GET',`learning/specialties/${id(21)}`);
  assert.deepEqual((dependent.body as {data:{prerequisiteIds:string[]}}).data.prerequisiteIds,[id(20)]);
  assert.deepEqual(x.s.prepare('PRAGMA foreign_key_check').all(),[]);
  x.s.close();
 });
 void it('rejects forged/non-Founder and unsupported writers; DRAFT create requires idempotency',async()=>{
  const x=setup();
  assert.equal((await x.call('POST','learning/specialties')).status,400);
  for(const method of ['PUT','PATCH','DELETE']){
   const denial=await x.call(method,'learning/specialties');
   assert.equal(denial.status,405);
  }
  assert.equal((await x.call('GET','learning/specialties?limit=0')).status,400);
  assert.equal((await x.call('GET','learning/specialties?limit=1000')).status,400);
  assert.equal((await x.call('GET','learning/specialties?pathProgramId=forged')).status,400);
  assert.equal((await x.call('GET',`learning/specialties/${id(999)}`)).status,404);
  assert.partialDeepStrictEqual((await x.call('GET','learning/specialties?search=%25')).body,{data:[]});
  for(const sql of [
    "UPDATE access_users SET status='suspended'",
    "UPDATE access_role_assignments SET scope_type='CENTER',scope_id='other'",
    "UPDATE access_roles SET role_key='manager'",
  ]){
    const y=setup();y.s.exec(sql);
    assert.equal((await y.call('GET','learning/specialties')).status,403);
    y.s.close();
  }
  assert.equal((x.s.prepare('SELECT COUNT(*) n FROM learning_specialties_v2').get() as {n:number}).n,3);
  x.s.close();
 });
});
