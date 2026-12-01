/** PAP-1574/PAP-2474: populated actual migration rehearsal, isolated SQLite only. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const at="2026-11-30T08:00:00.000Z",out="2026-11-30T09:00:00.000Z";
const actor=id(1),center=id(2),person=id(3),guest=id(4),student=id(5),learnerPerson=id(6),studentVisit=id(7),guestVisit=id(8);
const key="a".repeat(64),fingerprint="b".repeat(64);
test("PAP-1574 populated current schema: additive Guest Visit and receipts preserve Student and canonical identity facts",()=>{
 const db=new DatabaseSync(":memory:");
 try{
 db.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../migrations/",import.meta.url);
 const files=readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)&&n<"0218_pinoria_guest_house_visit.sql").sort();
 for(const f of files){try{db.exec(readFileSync(new URL(f,dir),"utf8"))}catch(e){throw new Error("actual migration failed: "+f,{cause:e})}}
 assert.equal(files.at(-1),"0217_delivery_opening_checklist.sql");
 db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(actor,at,at);
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").run(center,center,at,at);
 db.prepare("INSERT INTO persons(id,full_name,gender,mobile,created_at,updated_at,version) VALUES(?,'Synthetic Guest','FEMALE','+84900000091',?,?,1)").run(person,at,at);
 db.prepare("INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,'Synthetic Student',?,?,1)").run(learnerPerson,at,at);
 db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").run(student,at,at);
 db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").run(student,learnerPerson,at);
 db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").run(student,center,student,at,actor);
 db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,category,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'ADULT',?,?,?,?,?)").run(guest,person,center,at,actor,at,actor,id(20));
 db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,check_in_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,'Synthetic Student arrival',?,?,1)").run(studentVisit,student,center,at,actor,at,at);
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
 const counts=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT count(*) n FROM "'+t.replaceAll('"','""')+'"').get().n]));
 const original=counts();
 const studentBefore=db.prepare("SELECT * FROM student_visits WHERE id=?").get(studentVisit);
 const personBefore=db.prepare("SELECT * FROM persons WHERE id=?").get(person);
 const guestBefore=db.prepare("SELECT * FROM mytime_guest_profiles WHERE id=?").get(guest);
 db.exec(readFileSync(new URL("../migrations/0218_pinoria_guest_house_visit.sql",import.meta.url),"utf8"));
 assert.deepEqual(counts(),original);
 const enter=()=>db.prepare("INSERT INTO pinoria_guest_house_visits VALUES(?,?,?,?,?,?,?,?,NULL,NULL,NULL,1)").run(guestVisit,person,guest,center,1,1,at,actor);
 const audit=(action,aid,version,when,patch={})=>db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,?,'pinoria_guest_house_visit',?,'succeeded','development',?,1)").run(aid,when,id(21+version),actor,action==="CHECK_IN"?"PINORIA_GUEST_HOUSE_CHECKED_IN":"PINORIA_GUEST_HOUSE_CHECKED_OUT",guestVisit,JSON.stringify({personId:person,guestId:guest,centerId:center,visitVersion:version,visitOccurredAt:when,...patch}));
 const receipt=(action,aid,version,when)=>db.prepare("INSERT INTO pinoria_guest_house_visit_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(actor,center,action,key,fingerprint,guestVisit,person,guest,version,when,aid);
 const tx=fn=>{db.exec("BEGIN IMMEDIATE");try{fn();db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}};
 assert.throws(()=>tx(()=>{enter();audit("CHECK_IN",id(30),1,at,{personId:learnerPerson});receipt("CHECK_IN",id(30),1,at)}),/RECEIPT_MISMATCH/);
 assert.deepEqual(counts(),original);
 assert.equal(db.prepare("SELECT count(*) n FROM pinoria_guest_house_visits").get().n,0);
 tx(()=>{enter();audit("CHECK_IN",id(30),1,at);receipt("CHECK_IN",id(30),1,at)});
 assert.throws(()=>db.prepare("INSERT INTO pinoria_guest_house_visits VALUES(?,?,?,?,?,?,?,?,NULL,NULL,NULL,1)").run(id(9),person,guest,center,1,1,at,actor),/UNIQUE/);
 tx(()=>{assert.equal(db.prepare("UPDATE pinoria_guest_house_visits SET checked_out_at=?,checked_out_by_user_id=?,checkout_reason='Synthetic departure',version=2 WHERE id=? AND version=1").run(out,actor,guestVisit).changes,1);audit("CHECK_OUT",id(31),2,out);receipt("CHECK_OUT",id(31),2,out)});
 assert.equal(db.prepare("SELECT version FROM pinoria_guest_house_visits WHERE id=?").get(guestVisit).version,2);
 assert.equal(db.prepare("SELECT count(*) n FROM pinoria_guest_house_visit_receipts").get().n,2);
 assert.deepEqual(db.prepare("SELECT * FROM student_visits WHERE id=?").get(studentVisit),studentBefore);
 assert.deepEqual(db.prepare("SELECT * FROM persons WHERE id=?").get(person),personBefore);
 assert.deepEqual(db.prepare("SELECT * FROM mytime_guest_profiles WHERE id=?").get(guest),guestBefore);
 const after=counts();for(const [t,n] of Object.entries(original))assert.equal(after[t],n+(t==="audit_events"?2:0),t);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 console.log("POPULATED_MIGRATIONS="+files.length+" EXISTING_TABLES="+tables.length+" NO_UNRELATED_ROWS_CHANGED");
 }finally{db.close()}
});
