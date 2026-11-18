// PAP-2163 / MT-WORKSHOP: unnumbered disposable schema proposal, not runtime or migration admission.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const id=n=>'01a03c6e-cc58-7d81-ac8e-'+n.toString(16).padStart(12,'0');
const at='2026-11-18T12:00:00.000Z', end='2026-11-18T15:00:00.000Z';
const candidate=`
CREATE TABLE mytime_workshop_events (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 start_at TEXT NOT NULL, end_at TEXT NOT NULL CHECK(end_at>start_at),
 specialty_id TEXT REFERENCES learning_specialties_v2(id) ON DELETE RESTRICT,
 capacity INTEGER CHECK(capacity IS NULL OR (typeof(capacity)='integer' AND capacity>0)),
 note TEXT, event_lead_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 academic_lead_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 facebook_url TEXT, status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK(status IN ('SCHEDULED','CANCELLED')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version>=1),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT
);
CREATE INDEX idx_mytime_workshop_center_start ON mytime_workshop_events(center_id,start_at,id);
CREATE TABLE mytime_workshop_missions (
 event_id TEXT NOT NULL REFERENCES mytime_workshop_events(id) ON DELETE RESTRICT,
 mission_id TEXT NOT NULL REFERENCES learning_missions(id) ON DELETE RESTRICT,
 PRIMARY KEY(event_id,mission_id)
);
CREATE TABLE mytime_workshop_other_staff (
 event_id TEXT NOT NULL REFERENCES mytime_workshop_events(id) ON DELETE RESTRICT,
 staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 PRIMARY KEY(event_id,staff_id)
);
CREATE INDEX idx_mytime_workshop_mission_reverse ON mytime_workshop_missions(mission_id,event_id);
CREATE INDEX idx_mytime_workshop_staff_reverse ON mytime_workshop_other_staff(staff_id,event_id);
CREATE TRIGGER mytime_workshop_no_delete BEFORE DELETE ON mytime_workshop_events
BEGIN SELECT RAISE(ABORT,'WORKSHOP_DELETE_NOT_ALLOWED'); END;
CREATE TRIGGER mytime_workshop_cancelled_immutable BEFORE UPDATE ON mytime_workshop_events
WHEN OLD.status='CANCELLED' BEGIN SELECT RAISE(ABORT,'WORKSHOP_CANCELLED'); END;
`;
function open(){
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON; CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE path_programs(id TEXT PRIMARY KEY,status TEXT NOT NULL); CREATE TABLE specialty_families(id TEXT PRIMARY KEY,legacy_name TEXT NOT NULL);');
 for(const m of ['0008_center_identity.sql','0010_workforce_identity_foundation.sql','0117_learning_mission_catalog_greenfield.sql','0170_specialty_unlock_v2_catalog.sql']) db.exec(readFileSync(new URL('../migrations/'+m,import.meta.url),'utf8'));
 db.exec(candidate);
 db.prepare('INSERT INTO access_users VALUES (?)').run(id(1));
 for(const n of [2,3])db.prepare("INSERT INTO centers VALUES (?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").run(id(n),'center'+n,'Center '+n,at,at);
 for(const n of [4,5,6,7])db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES (?,?,'active',?,?)").run(id(n),'Same name',at,at);
 db.prepare("INSERT INTO path_programs VALUES (?,'ACTIVE')").run(id(8));
 for(const n of [9,10])db.prepare("INSERT INTO learning_missions(id,code,name,level,status,path_program_id,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES (?,?,?,1,'ACTIVE',?,?,?,?,?)").run(id(n),'M'+n,'Mission '+n,id(8),at,at,id(1),id(1));
 db.prepare("INSERT INTO learning_specialties_v2(id,path_program_id,name,status,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES (?,?,?,'DRAFT',?,?,?,?)").run(id(11),id(8),'Collection',at,at,id(1),id(1));
 return db;
}
function create(db,n=20,opts={}){
 db.prepare('INSERT INTO mytime_workshop_events(id,name,center_id,start_at,end_at,specialty_id,capacity,event_lead_staff_id,academic_lead_staff_id,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id(n),'Workshop',opts.center??id(2),at,opts.end??end,id(11),opts.capacity??10,opts.lead??id(4),id(5),at,at,id(1),id(1));
}
const link=(db,table,column,e,target)=>db.prepare('INSERT INTO '+table+'(event_id,'+column+') VALUES (?,?)').run(id(e),id(target));
test('repeat event instances reuse canonical references; same-name distinct staff; selected-center filter',()=>{
 const db=open();try{create(db);create(db,21,{center:id(3)});
 link(db,'mytime_workshop_missions','mission_id',20,9);link(db,'mytime_workshop_missions','mission_id',21,9);
 link(db,'mytime_workshop_other_staff','staff_id',20,6);link(db,'mytime_workshop_other_staff','staff_id',20,7);
 assert.equal(db.prepare('SELECT count(*) n FROM mytime_workshop_other_staff WHERE event_id=?').get(id(20)).n,2);
 assert.equal(db.prepare('SELECT count(*) n FROM mytime_workshop_events WHERE center_id=?').get(id(2)).n,1);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});
test('invalid center, staff, time/capacity, missing mission and unique multiselect reject',()=>{
 const db=open();try{
 assert.throws(()=>create(db,20,{center:id(99)}),/FOREIGN KEY/);
 assert.throws(()=>create(db,20,{lead:id(99)}),/FOREIGN KEY/);
 assert.throws(()=>create(db,20,{end:at}),/CHECK/);
 assert.throws(()=>create(db,20,{capacity:0}),/CHECK/);
 create(db);assert.throws(()=>link(db,'mytime_workshop_missions','mission_id',20,99),/FOREIGN KEY/);
 link(db,'mytime_workshop_missions','mission_id',20,9);
 assert.throws(()=>link(db,'mytime_workshop_missions','mission_id',20,9),/UNIQUE/);
 }finally{db.close();}
});
test('atomic relation failure rolls back parent and other writes',()=>{
 const db=open();try{
 db.exec('BEGIN');try{create(db);link(db,'mytime_workshop_missions','mission_id',20,9);link(db,'mytime_workshop_other_staff','staff_id',20,99);assert.fail('expected FK rejection');}catch(e){db.exec('ROLLBACK');assert.match(String(e),/FOREIGN KEY/);}
 assert.equal(db.prepare('SELECT count(*) n FROM mytime_workshop_events').get().n,0);
 assert.equal(db.prepare('SELECT count(*) n FROM mytime_workshop_missions').get().n,0);
 }finally{db.close();}
});
test('cancel retains record and rejects event edits/hard delete; stale version does not update',()=>{
 const db=open();try{create(db);link(db,'mytime_workshop_missions','mission_id',20,9);
 const q=db.prepare("UPDATE mytime_workshop_events SET status='CANCELLED',version=version+1 WHERE id=? AND version=?");
 assert.equal(q.run(id(20),2).changes,0);assert.equal(q.run(id(20),1).changes,1);
 assert.throws(()=>db.prepare("UPDATE mytime_workshop_events SET name='Changed' WHERE id=?").run(id(20)),/WORKSHOP_CANCELLED/);
 assert.throws(()=>db.prepare('DELETE FROM mytime_workshop_events WHERE id=?').run(id(20)),/WORKSHOP_DELETE_NOT_ALLOWED/);
 assert.equal(db.prepare('SELECT count(*) n FROM mytime_workshop_missions').get().n,1);
 }finally{db.close();}
});
