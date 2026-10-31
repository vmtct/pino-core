import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const migration=new URL("../migrations/0147_open_studio_walkin_passes.sql",import.meta.url);
const optionalShiftMigration=new URL("../migrations/0154_open_studio_pass_optional_shift.sql",import.meta.url);
const ids={actor:"01999999-0000-7000-8000-000000000001",parent:"01999999-0000-7000-8000-000000000002",parent2:"01999999-0000-7000-8000-000000000003",student:"01999999-0000-7000-8000-000000000004",other:"01999999-0000-7000-8000-000000000005",center:"01999999-0000-7000-8000-000000000006"};
function setup(){
 const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON; CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE workforce_timekeeping_sessions(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY); CREATE TABLE parent_users(id TEXT PRIMARY KEY); CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE guardian_relationships(id TEXT PRIMARY KEY, student_id TEXT,parent_user_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);");
 db.prepare("INSERT INTO access_users VALUES (?)").run(ids.actor);
 db.prepare("INSERT INTO workforce_timekeeping_sessions VALUES (?)").run("SHIFT-1");
 db.prepare("INSERT INTO centers VALUES (?)").run(ids.center);
 db.prepare("INSERT INTO parent_users VALUES (?)").run(ids.parent);
 db.prepare("INSERT INTO parent_users VALUES (?)").run(ids.parent2);
 db.prepare("INSERT INTO student_profiles VALUES (?,?)").run(ids.student,"ACTIVE");
 db.prepare("INSERT INTO student_profiles VALUES (?,?)").run(ids.other,"ACTIVE");
 db.prepare("INSERT INTO guardian_relationships VALUES (?,?,?,?,?,?)").run("gr-1",ids.student,ids.parent,"ACTIVE","2026-01-01T00:00:00.000Z",null);
 db.exec(readFileSync(migration,"utf8"));
 db.exec(readFileSync(optionalShiftMigration,"utf8"));
 db.prepare("INSERT INTO open_studio_walkin_pass_batches(id,name,quantity,created_at,created_by_user_id) VALUES ('batch-1','Batch',3,?,?)").run("2026-10-29T00:00:00.000Z",ids.actor);
 for(let i=1;i<=3;i++)db.prepare("INSERT INTO open_studio_walkin_passes(id,code,batch_id,batch_ordinal,created_at) VALUES(?,?, 'batch-1',?,?)").run("pass-"+i,"PINO-OS-"+String(i).padStart(6,"0"),i,"2026-10-29T00:00:00.000Z");
 return db;
}
const date="2026-10-29T01:00:00.000Z";
function assign(db,id,parent=ids.parent,path="AC"){
 return db.prepare("UPDATE open_studio_walkin_passes SET status='ASSIGNED',parent_user_id=?,center_id=?,path_code=?,assigned_at=?,assigned_by_user_id=?,version=version+1 WHERE id=? AND status='AVAILABLE'").run(parent,ids.center,path,date,ids.actor,id);
}
function consume(db,id,studentId,source,childName){
 return db.prepare("UPDATE open_studio_walkin_passes SET status='CONSUMED',consumed_at=?,consumed_by_user_id=?,student_id=?,child_source=?,child_name=?,shift_id='SHIFT-1',version=version+1 WHERE id=? AND status='ASSIGNED'").run("2026-10-29T02:00:00.000Z",ids.actor,studentId,source,childName,id);
}
test("migration isolates walk-in Pass from legacy member/booking ledger",()=>{
 const db=setup();
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'open_studio_%'").all().map(x=>x.name);
 assert.deepEqual(tables.sort(),["open_studio_walkin_pass_batches","open_studio_walkin_pass_events","open_studio_walkin_passes"]);
 assert.equal(db.prepare("SELECT count(*) n FROM open_studio_walkin_passes").get().n,3);
 db.close();
});
test("requires valid Path/Parent/Center actor at ASSIGNED transition",()=>{
 const db=setup();
 assert.throws(()=>assign(db,"pass-1",ids.parent,null),/CHECK/);
 assert.throws(()=>assign(db,"pass-1",ids.parent,"XYZ"),/CHECK/);
 assert.throws(()=>db.prepare("UPDATE open_studio_walkin_passes SET status='ASSIGNED' WHERE id='pass-1'").run(),/CHECK/);
 assert.equal(assign(db,"pass-1").changes,1);
 db.close();
});
test("atomic partial unique index denies concurrent second assigned Pass for same Parent",()=>{
 const db=setup();
 assign(db,"pass-1");
 assert.throws(()=>assign(db,"pass-2"),/UNIQUE/);
 assert.equal(db.prepare("SELECT status FROM open_studio_walkin_passes WHERE id='pass-2'").get().status,"AVAILABLE");
 db.close();
});
test("linked Student must have real active effective guardian relation",()=>{
 const db=setup();
 assign(db,"pass-1");
 assert.throws(()=>consume(db,"pass-1",ids.other,"LINKED","Unrelated child"),/OS_PASS_STUDENT_NOT_LINKED/);
 assert.equal(consume(db,"pass-1",ids.student,"LINKED","Linked student").changes,1);
 assert.equal(db.prepare("SELECT student_id FROM open_studio_walkin_passes WHERE id='pass-1'").get().student_id,ids.student);
 assert.throws(()=>db.prepare("UPDATE open_studio_walkin_passes SET status='CONSUMED' WHERE id='pass-1'").run(),/OS_PASS_INVALID_TRANSITION/); // direct replay is denied
 assert.throws(()=>db.prepare("UPDATE open_studio_walkin_passes SET status='ASSIGNED' WHERE id='pass-1'").run(),/OS_PASS_INVALID_TRANSITION/);
 assert.equal(assign(db,"pass-2").changes,1); // consumed previous no longer active
 db.close();
});
test("explicit manual fallback must carry name without invented student_id",()=>{
 const db=setup();assign(db,"pass-1");
 assert.throws(()=>consume(db,"pass-1",null,"MANUAL",null),/CHECK/);
 assert.throws(()=>consume(db,"pass-1",ids.student,"MANUAL","bad"),/CHECK/);
 assert.equal(consume(db,"pass-1",null,"MANUAL","Child outside registry").changes,1);
 db.close();
});
test("Pass identity and audit rows are immutable",()=>{
 const db=setup();assign(db,"pass-1");
 assert.throws(()=>db.prepare("UPDATE open_studio_walkin_passes SET path_code='PH' WHERE id='pass-1'").run(),/OS_PASS_IDENTITY_IMMUTABLE/);
 assert.throws(()=>db.prepare("DELETE FROM open_studio_walkin_passes WHERE id='pass-1'").run(),/OS_PASS_HISTORY_IMMUTABLE/);
 db.prepare("INSERT INTO open_studio_walkin_pass_events(id,pass_id,action,actor_user_id,at) VALUES('event-1','pass-1','ASSIGNED',?,?)").run(ids.actor,date);
 assert.throws(()=>db.prepare("DELETE FROM open_studio_walkin_pass_events WHERE id='event-1'").run(),/OS_PASS_AUDIT_IMMUTABLE/);
 db.close();
});
test("revoke can only happen before consumption",()=>{
 const db=setup();assign(db,"pass-1");
 db.prepare("UPDATE open_studio_walkin_passes SET status='REVOKED',revoked_at=?,revoked_by_user_id=?,version=version+1 WHERE id='pass-1'").run(date,ids.actor);
 assert.throws(()=>db.prepare("UPDATE open_studio_walkin_passes SET status='ASSIGNED' WHERE id='pass-1'").run(),/OS_PASS_INVALID_TRANSITION/);
 db.close();
});

test("PAP-1250 migration retains historical audit and permits CONSUMED without a timekeeping session",()=>{
 const db=setup();
 assign(db,"pass-1");
 db.prepare("INSERT INTO open_studio_walkin_pass_events(id,pass_id,action,actor_user_id,at) VALUES('old-event','pass-1','ASSIGNED',?,?)").run(ids.actor,date);
 assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM open_studio_walkin_pass_events").get().n,1);
 assert.equal(db.prepare("UPDATE open_studio_walkin_passes SET status='CONSUMED',consumed_at=?,consumed_by_user_id=?,child_source='MANUAL',child_name='Test child',shift_id=NULL,version=version+1 WHERE id='pass-1'").run("2026-10-29T02:00:00.000Z",ids.actor).changes,1);
 assert.equal(db.prepare("SELECT shift_id FROM open_studio_walkin_passes WHERE id='pass-1'").get().shift_id,null);
 assert.throws(()=>db.prepare("DELETE FROM open_studio_walkin_pass_events WHERE id='old-event'").run(),/OS_PASS_AUDIT_IMMUTABLE/);
 assert.throws(()=>db.prepare("UPDATE open_studio_walkin_passes SET status='ASSIGNED' WHERE id='pass-1'").run(),/OS_PASS_INVALID_TRANSITION/);
 assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
 db.close();
});

test("PAP-1250 transactional migration preserves pre-existing CONSUMED Pass and immutable ASSIGNED event",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE access_users(id TEXT PRIMARY KEY);CREATE TABLE workforce_timekeeping_sessions(id TEXT PRIMARY KEY);CREATE TABLE centers(id TEXT PRIMARY KEY);CREATE TABLE parent_users(id TEXT PRIMARY KEY);CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT);CREATE TABLE guardian_relationships(id TEXT PRIMARY KEY,student_id TEXT,parent_user_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);");
 db.prepare("INSERT INTO access_users VALUES(?)").run(ids.actor);db.prepare("INSERT INTO workforce_timekeeping_sessions VALUES(?)").run("SHIFT-1");db.prepare("INSERT INTO centers VALUES(?)").run(ids.center);db.prepare("INSERT INTO parent_users VALUES(?)").run(ids.parent);
 db.exec(readFileSync(migration,"utf8"));
 db.prepare("INSERT INTO open_studio_walkin_pass_batches(id,name,quantity,created_at,created_by_user_id) VALUES(?,?,?,?,?)").run("batch-old","History",1,date,ids.actor);
 db.prepare("INSERT INTO open_studio_walkin_passes(id,code,batch_id,batch_ordinal,created_at) VALUES(?,?,?,?,?)").run("pass-old","PINO-OS-000049","batch-old",1,date);
 db.prepare("UPDATE open_studio_walkin_passes SET status='ASSIGNED',parent_user_id=?,center_id=?,path_code='AC',assigned_at=?,assigned_by_user_id=? WHERE id='pass-old'").run(ids.parent,ids.center,date,ids.actor);
 db.prepare("INSERT INTO open_studio_walkin_pass_events(id,pass_id,action,actor_user_id,center_id,parent_user_id,path_code,at) VALUES('event-old','pass-old','ASSIGNED',?,?,?,'AC',?)").run(ids.actor,ids.center,ids.parent,date);
 db.prepare("UPDATE open_studio_walkin_passes SET status='CONSUMED',consumed_at=?,consumed_by_user_id=?,child_source='MANUAL',child_name='History child',shift_id='SHIFT-1' WHERE id='pass-old'").run(date,ids.actor);
 const before=db.prepare("SELECT * FROM open_studio_walkin_passes WHERE id='pass-old'").get();const eventBefore=db.prepare("SELECT * FROM open_studio_walkin_pass_events WHERE id='event-old'").get();
 db.exec("BEGIN IMMEDIATE");db.exec(readFileSync(optionalShiftMigration,"utf8"));db.exec("COMMIT");
 const after=db.prepare("SELECT * FROM open_studio_walkin_passes WHERE id='pass-old'").get();const eventAfter=db.prepare("SELECT * FROM open_studio_walkin_pass_events WHERE id='event-old'").get();
 assert.deepEqual(after,before);assert.deepEqual(eventAfter,eventBefore);assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
 assert.throws(()=>db.prepare("DELETE FROM open_studio_walkin_pass_events WHERE id='event-old'").run(),/OS_PASS_AUDIT_IMMUTABLE/);
 db.close();
});
