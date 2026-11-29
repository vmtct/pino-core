import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const sql=readFileSync("ops/pap872-photo-retention-candidate.sql","utf8");
const final="2026-11-01T12:30:40.123Z",due="2026-11-16T12:30:40.123Z";
function dbSetup(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE workforce_timekeeping_sessions(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,work_date TEXT); CREATE TABLE payroll_staff_settlements(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,period_start_date TEXT,period_end_date TEXT,status TEXT,finalized_at TEXT); CREATE TABLE workforce_checkin_photo_evidence(id TEXT PRIMARY KEY,timekeeping_session_id TEXT,staff_member_id TEXT,center_id TEXT,object_key TEXT,status TEXT,delete_after TEXT,bound_at TEXT);");
 db.exec("INSERT INTO workforce_timekeeping_sessions VALUES('s','staff','center','2026-10-30'); INSERT INTO workforce_checkin_photo_evidence VALUES('p','s','staff','center','private/object','BOUND',NULL,'2026-10-30T00:00:00.000Z');");
 return db;
}
function settle(db,{id="f",staff="staff",center="center",start="2026-10-01",end="2026-10-31",status="FINALIZED",at=final}={}){
 db.prepare("INSERT INTO payroll_staff_settlements VALUES(?,?,?,?,?,?,?)").run(id,staff,center,start,end,status,at);
}
const read=(db,now=due)=>db.prepare(sql).all(now,50);
test("PAP-872 only actual finalized settlement plus 15 days; exact inclusive boundary",()=>{
 const db=dbSetup();try{assert.equal(read(db).length,0);settle(db);assert.equal(read(db,"2026-11-16T12:30:40.122Z").length,0);const rows=read(db);assert.equal(rows.length,1);assert.equal(rows[0].due_at,due);assert.equal(rows[0].settlement_id,"f")}finally{db.close()}
});
test("PAP-872 unrelated Staff/Center/date or non-finalized status never authorize deletion",()=>{
 const db=dbSetup();try{settle(db,{id:"a",staff:"other"});settle(db,{id:"b",center:"other"});settle(db,{id:"c",start:"2026-11-01",end:"2026-11-30"});settle(db,{id:"d",status:"DRAFT"});assert.equal(read(db,"2027-01-01T00:00:00.000Z").length,0)}finally{db.close()}
});
test("PAP-872 pending retry eligible only at exact canonical deadline, deleted excluded",()=>{
 const db=dbSetup();try{settle(db);db.prepare("UPDATE workforce_checkin_photo_evidence SET status='DELETE_PENDING',delete_after=?").run(due);assert.equal(read(db).length,1);db.exec("UPDATE workforce_checkin_photo_evidence SET delete_after='2026-11-15T12:30:40.123Z'");assert.equal(read(db).length,0);db.prepare("UPDATE workforce_checkin_photo_evidence SET status='DELETED',delete_after=?").run(due);assert.equal(read(db).length,0)}finally{db.close()}
});
test("PAP-872 fails closed for conflicting settlement, malformed date, inconsistent custody",()=>{
 const db=dbSetup();try{settle(db,{at:"invalid"});assert.equal(read(db).length,0);db.exec("DELETE FROM payroll_staff_settlements");settle(db);settle(db,{id:"duplicate"});assert.equal(read(db).length,0);db.exec("DELETE FROM payroll_staff_settlements WHERE id='duplicate'; UPDATE workforce_checkin_photo_evidence SET center_id='wrong'");assert.equal(read(db).length,0)}finally{db.close()}
});
