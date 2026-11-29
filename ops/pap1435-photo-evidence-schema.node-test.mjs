import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
const id=n=>"019d9881-1025-7000-8000-"+String(n).padStart(12,"0");
const s=id(1),staff=id(2),center=id(3),other=id(4),otherCenter=id(5),s2=id(6);
const at="2026-11-29T08:00:00.000Z";
function setup(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY); CREATE TABLE payroll_staff_settlements(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,period_start_date TEXT,period_end_date TEXT,status TEXT,finalized_at TEXT); CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,status TEXT,staff_member_id TEXT,center_id TEXT,work_date TEXT);");
 for(const v of [staff,other])db.prepare("INSERT INTO workforce_staff_members VALUES(?)").run(v);
 for(const v of [center,otherCenter])db.prepare("INSERT INTO centers VALUES(?)").run(v);
 db.exec(readFileSync("migrations/0014_workforce_timekeeping.sql","utf8"));
 for(const [session,person,c] of [[s,staff,center],[s2,other,otherCenter]])db.prepare("INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,work_date,status,check_in_at,created_at,updated_at) VALUES(?,?,?,'2026-11-29','OPEN',?,?,?)").run(session,person,c,at,at,at);
 db.exec(readFileSync("migrations/0215_workforce_checkin_photo_evidence.sql","utf8"));return db;
}
function photo(db,{n=10,session=s,person=staff,c=center,key="photo-retry-key-0001",size=256,hash="a".repeat(64)}={}){
 return db.prepare("INSERT INTO workforce_checkin_photo_evidence(id,timekeeping_session_id,staff_member_id,center_id,client_upload_key,object_key,mime_type,byte_size,sha256,bound_at,status) VALUES(?,?,?,?,?,?,'image/jpeg',?,?,?,'BOUND')").run(id(n),session,person,c,key,"private/"+id(n),size,hash,at);
}
function missing(db,{n=20,session=s,person=staff,c=center,key="missing-retry-key-01",reason="CAMERA_DENIED"}={}){
 return db.prepare("INSERT INTO workforce_checkin_photo_missing_events VALUES(?,?,?,?,?,?,?)").run(id(n),session,person,c,key,reason,at);
}
test("PAP-1435 optional missing evidence and later photo never rewrite canonical attendance",()=>{
 const db=setup();try{const before=db.prepare("SELECT * FROM workforce_timekeeping_sessions WHERE id=?").get(s);missing(db);photo(db);assert.deepEqual(db.prepare("SELECT * FROM workforce_timekeeping_sessions WHERE id=?").get(s),before);assert.equal(db.prepare("SELECT count(*) n FROM workforce_checkin_photo_evidence").get().n,1);assert.equal(db.prepare("SELECT reason FROM workforce_checkin_photo_missing_events").get().reason,"CAMERA_DENIED")}finally{db.close()}
});
test("PAP-1435 exact Staff Center Session and one receipt per session",()=>{
 const db=setup();try{assert.throws(()=>photo(db,{person:other}),/PHOTO_SESSION_SCOPE/);assert.throws(()=>photo(db,{c:otherCenter}),/PHOTO_SESSION_SCOPE/);assert.throws(()=>missing(db,{person:other}),/PHOTO_MISSING_SCOPE/);assert.throws(()=>missing(db,{c:otherCenter}),/PHOTO_MISSING_SCOPE/);photo(db);assert.throws(()=>photo(db,{n:11,key:"photo-retry-key-0002"}),/UNIQUE/);missing(db);assert.throws(()=>missing(db,{n:21}),/UNIQUE/);assert.throws(()=>photo(db,{session:s2,person:other,c:otherCenter,n:12,size:358401}),/CHECK/);assert.throws(()=>photo(db,{session:s2,person:other,c:otherCenter,n:13,hash:"z".repeat(64)}),/CHECK/)}finally{db.close()}
});
test("PAP-1435 immutable receipt metadata and missing event; no premature tombstone",()=>{
 const db=setup();try{photo(db);missing(db);assert.throws(()=>db.exec("UPDATE workforce_checkin_photo_evidence SET object_key='another'"),/PHOTO_RECEIPT_IMMUTABLE/);assert.throws(()=>db.exec("DELETE FROM workforce_checkin_photo_evidence"),/PHOTO_RECEIPT_DELETE_FORBIDDEN/);assert.throws(()=>db.exec("UPDATE workforce_checkin_photo_missing_events SET reason='UPLOAD_FAILED'"),/PHOTO_MISSING_IMMUTABLE/);assert.throws(()=>db.exec("DELETE FROM workforce_checkin_photo_missing_events"),/PHOTO_MISSING_IMMUTABLE/);assert.throws(()=>db.exec("UPDATE workforce_checkin_photo_evidence SET status='DELETE_PENDING'"),/PHOTO_RECEIPT_IMMUTABLE/);db.exec("UPDATE workforce_checkin_photo_evidence SET delete_after='2026-12-14T08:00:00.000Z',status='DELETE_PENDING'");assert.throws(()=>db.exec("UPDATE workforce_checkin_photo_evidence SET status='DELETED',deleted_at='2026-12-13T08:00:00.000Z'"),/CHECK/);db.exec("UPDATE workforce_checkin_photo_evidence SET status='DELETED',deleted_at='2026-12-14T08:00:00.000Z'");assert.throws(()=>db.exec("UPDATE workforce_checkin_photo_evidence SET status='BOUND',deleted_at=NULL"),/PHOTO_RECEIPT_IMMUTABLE/)}finally{db.close()}
});

test("PAP-1435 rejects a stale receipt if settlement finalizes between upload and bind",()=>{
 const db=setup();try{
  const finalized="2026-11-29T08:00:00.000Z",due="2026-12-14T08:00:00.000Z";
  db.prepare("INSERT INTO payroll_staff_settlements VALUES(?,?,?,'2026-11-29','2026-11-29','FINALIZED',?)").run(id(90),staff,center,finalized);
  assert.throws(()=>photo(db),/PHOTO_RETENTION_STALE/);
  const insert=(bound,deadline)=>db.prepare("INSERT INTO workforce_checkin_photo_evidence(id,timekeeping_session_id,staff_member_id,center_id,client_upload_key,object_key,mime_type,byte_size,sha256,bound_at,delete_after) VALUES(?,?,?,?,?,?,'image/jpeg',256,?,?,?)").run(id(10),s,staff,center,"photo-retry-key-0001","private/"+id(10),"a".repeat(64),bound,deadline);
  assert.throws(()=>insert(at,"2026-12-15T08:00:00.000Z"),/PHOTO_RETENTION_STALE/);
  assert.throws(()=>insert(due,due),/PHOTO_RETENTION_STALE/);
  insert("2026-12-14T07:59:59.999Z",due);
  assert.equal(db.prepare("SELECT delete_after FROM workforce_checkin_photo_evidence").get().delete_after,due);
 }finally{db.close()}
});
