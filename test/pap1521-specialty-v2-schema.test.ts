import {describe,it,expect} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

/** PAP-1521 / SPEC-UNLOCK: isolated DDL contract; NOT a populated Staging clone rehearsal. */
const id=(n:number)=>'01a03c6e-cc58-7d81-ac8e-'+n.toString(16).padStart(12,'0');
function schema(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE path_programs(id TEXT PRIMARY KEY,status TEXT NOT NULL);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE learning_missions(
   id TEXT PRIMARY KEY, path_program_id TEXT, status TEXT,reconciliation_status TEXT
 );
 CREATE TABLE specialty_families(id TEXT PRIMARY KEY,legacy_name TEXT NOT NULL);`);
 const pathA=id(1),pathB=id(2),actor=id(3);
 db.prepare('INSERT INTO path_programs VALUES (?,?)').run(pathA,'ACTIVE');
 db.prepare('INSERT INTO path_programs VALUES (?,?)').run(pathB,'ACTIVE');
 db.prepare('INSERT INTO access_users VALUES (?)').run(actor);
 db.prepare('INSERT INTO learning_missions VALUES (?,?,?,?)').run(id(101),pathA,'ACTIVE','READY');
 db.prepare('INSERT INTO learning_missions VALUES (?,?,?,?)').run(id(102),pathB,'ACTIVE','READY');
 db.prepare('INSERT INTO specialty_families VALUES (?,?)').run(id(40),'Commercial V1 immutable');
 db.exec(readFileSync(new URL('../migrations/0170_specialty_unlock_v2_catalog.sql',import.meta.url),'utf8'));
 const addSpecialty=(which:number,path:string)=>{
   db.prepare(`INSERT INTO learning_specialties_v2
     (id,path_program_id,name,status,created_at,updated_at,created_by_user_id,updated_by_user_id)
     VALUES (?,?,'Art Journey','DRAFT','2026-11-05','2026-11-05',?,?)`)
    .run(id(which),path,actor,actor);
 };
 addSpecialty(201,pathA);addSpecialty(202,pathA);addSpecialty(203,pathB);
 const addLevel=(which:number,specialty:number)=>db.prepare(
  `INSERT INTO learning_specialty_v2_levels(id,specialty_id,sort_order,name,created_at,updated_at)
   VALUES (?,?,1,'Cấp 1','2026-11-05','2026-11-05')`).run(id(which),id(specialty));
 addLevel(301,201);addLevel(302,202);
 const link=(specialty:number,level:number,mission:number)=>db.prepare(
  `INSERT INTO learning_specialty_v2_mission_links
   (specialty_id,level_id,mission_id,created_at,created_by_user_id)
   VALUES (?,?,?,'2026-11-05',?)`).run(id(specialty),id(level),id(mission),actor);
 const prereq=(specialty:number,required:number)=>db.prepare(
  `INSERT INTO learning_specialty_v2_prerequisites
   (specialty_id,prerequisite_specialty_id,created_at,created_by_user_id)
   VALUES (?,?,'2026-11-05',?)`).run(id(specialty),id(required),actor);
 return {db,actor,pathA,pathB,link,prereq};
}

describe('PAP-1521 / MIG-0170 V2 Catalog isolated SQLite schema contract',()=>{
 it('keeps V1 untouched, accepts linked Mission, rejects wrong Path, wrong Level and duplicate',()=>{
  const x=schema();
  x.link(201,301,101);
  expect(()=>x.link(201,301,101)).toThrow(/UNIQUE/);
  expect(()=>x.link(201,301,102)).toThrow(/SPECIALTY_V2_MISSION_PATH_OR_STATE/);
  expect(()=>x.link(201,302,101)).toThrow(/FOREIGN KEY|UNIQUE/);
  expect(()=>x.db.prepare('DELETE FROM learning_specialty_v2_levels WHERE id=?').run(id(301))).toThrow(/FOREIGN KEY/);
  expect(x.db.prepare('SELECT legacy_name FROM specialty_families WHERE id=?').get(id(40))).toMatchObject({legacy_name:'Commercial V1 immutable'});
  expect(x.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  x.db.close();
 });
 it('rejects self/cyclic/cross-Path prerequisites, freezes published membership and preserves audit',()=>{
  const x=schema();
  x.prereq(201,202);
  expect(()=>x.prereq(202,201)).toThrow(/SPECIALTY_V2_PREREQUISITE_CYCLE/);
  expect(()=>x.prereq(201,201)).toThrow(/CHECK constraint/);
  expect(()=>x.prereq(201,203)).toThrow(/SPECIALTY_V2_PREREQUISITE_PATH_MISMATCH/);
  x.link(201,301,101);
  x.db.prepare("UPDATE learning_specialties_v2 SET status='ACTIVE' WHERE id=?").run(id(201));
  expect(()=>x.db.prepare('DELETE FROM learning_specialty_v2_mission_links WHERE specialty_id=?').run(id(201)))
   .toThrow(/SPECIALTY_V2_PUBLISHED_MEMBERSHIP_POLICY_PENDING/);
  expect(()=>x.db.prepare('UPDATE learning_specialties_v2 SET path_program_id=? WHERE id=?').run(x.pathB,id(201)))
   .toThrow(/SPECIALTY_V2_PATH_IMMUTABLE/);
  x.db.prepare(`INSERT INTO learning_specialty_v2_events
    (id,specialty_id,action,actor_user_id,resulting_version,payload_json,occurred_at)
    VALUES (?,?, 'CREATE', ?,1,'{}','2026-11-05')`).run(id(401),id(201),x.actor);
  expect(()=>x.db.prepare('DELETE FROM learning_specialty_v2_events').run()).toThrow(/SPECIALTY_V2_AUDIT_IMMUTABLE/);
  expect(()=>x.db.prepare('UPDATE learning_specialty_v2_events SET action=?').run('X')).toThrow(/SPECIALTY_V2_AUDIT_IMMUTABLE/);
  expect(x.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  x.db.close();
 });
});
