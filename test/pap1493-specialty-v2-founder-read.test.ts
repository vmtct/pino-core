import {describe,it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {executeFounderRequest} from '../src/transport/founder/founder-transport';

/** PAP-1493 / SPEC-UNLOCK: in-memory D1-auth simulation, not live Staging E2E. */
const id=(n:number)=>'01a03c6e-cc58-7d81-ac8e-'+n.toString(16).padStart(12,'0');
function setup(){
 const s=new DatabaseSync(':memory:');
 s.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE path_programs(id TEXT PRIMARY KEY,status TEXT NOT NULL);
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
 for(const p of [pathA,pathB])s.prepare("INSERT INTO path_programs VALUES (?,'ACTIVE')").run(p);
 s.prepare("INSERT INTO learning_missions VALUES (?,?,'ACTIVE','READY')").run(id(10),pathA);
 s.exec(readFileSync(new URL('../migrations/0170_specialty_unlock_v2_catalog.sql',import.meta.url),'utf8'));
 const specialty=(n:number,name:string,path:string,status='ACTIVE')=>s.prepare(`INSERT INTO learning_specialties_v2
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
 class Stmt {
  constructor(readonly sql:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.sql,args);}
  first<T>(){return Promise.resolve((s.prepare(this.sql).get(...this.args as [])??null) as T|null);}
  all<T>(){return Promise.resolve({results:s.prepare(this.sql).all(...this.args as []) as T[]});}
  run(){return Promise.resolve(s.prepare(this.sql).run(...this.args as []));}
 }
 const db={prepare:(sql:string)=>new Stmt(sql)};
 const actor={actorType:'founder' as const,subject:actorId};
 const call=(method:string,path:string)=>executeFounderRequest(
  {DB:db,APP_ENV:'development'} as unknown as Env,{method,path},actor);
 return {s,call,actorId,pathA,pathB};
}
describe('PAP-1493 / SPEC-UNLOCK Founder read-only V2 Catalog',()=>{
 it('returns same-Path list, real Mission count and grouped detail without V1 purchase',async()=>{
  const x=setup();
  const list=await x.call('GET',`learning/specialties?pathProgramId=${x.pathA}&status=ACTIVE&limit=10`);
  expect(list.status).toBe(200);
  const rows=(list.body as {data:Array<{id:string;missionCountDistinct:number}>}).data;
  expect(rows.map(r=>r.id)).toEqual([id(20),id(21)]);
  expect(rows[0]?.missionCountDistinct).toBe(1);
  const detail=await x.call('GET',`learning/specialties/${id(20)}`);
  expect(detail.status).toBe(200);
  expect((detail.body as {data:unknown}).data).toMatchObject({
   id:id(20),pathProgramId:x.pathA,tags:['art'],missionCountDistinct:1,
   levels:[{id:id(30),order:1,name:'Cấp 1',missionIds:[id(10)]}],
   prerequisiteIds:[],
  });
  const dependent=await x.call('GET',`learning/specialties/${id(21)}`);
  expect((dependent.body as {data:{prerequisiteIds:string[]}}).data.prerequisiteIds).toEqual([id(20)]);
  expect(x.s.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  x.s.close();
 });
 it('rejects forged/non-Founder and all writers; no mutation before authorized Catalog service',async()=>{
  const x=setup();
  for(const method of ['POST','PUT','PATCH','DELETE']){
   const denial=await x.call(method,'learning/specialties');
   expect(denial.status).toBe(405);
  }
  expect((await x.call('GET','learning/specialties?limit=0')).status).toBe(400);
  expect((await x.call('GET','learning/specialties?limit=1000')).status).toBe(400);
  expect((await x.call('GET','learning/specialties?pathProgramId=forged')).status).toBe(400);
  expect((await x.call('GET',`learning/specialties/${id(999)}`)).status).toBe(404);
  expect((await x.call('GET','learning/specialties?search=%25')).body).toMatchObject({data:[]});
  for(const sql of [
    "UPDATE access_users SET status='suspended'",
    "UPDATE access_role_assignments SET scope_type='CENTER',scope_id='other'",
    "UPDATE access_roles SET role_key='manager'",
  ]){
    const y=setup();y.s.exec(sql);
    expect((await y.call('GET','learning/specialties')).status).toBe(403);
    y.s.close();
  }
  expect(x.s.prepare('SELECT COUNT(*) n FROM learning_specialties_v2').get()).toMatchObject({n:3});
  x.s.close();
 });
});
