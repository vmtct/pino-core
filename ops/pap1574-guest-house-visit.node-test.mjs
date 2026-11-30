/** PAP-1574 storage R1: synthetic narrow SQLite schema; full migrated rehearsal is separate. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const at="2026-11-30T08:00:00.000Z",out="2026-11-30T09:00:00.000Z";
const p=id(1),g=id(2),c=id(3),actor=id(4),student=id(5),other=id(6);
function run(fn){
 const db=new DatabaseSync(":memory:");
 try{
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE persons(id TEXT PRIMARY KEY,version INTEGER NOT NULL);
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE mytime_guest_profiles(id TEXT PRIMARY KEY,person_id TEXT UNIQUE REFERENCES persons(id),center_id TEXT REFERENCES centers(id),category TEXT,guardian_parent_user_id TEXT,guardian_relationship TEXT,version INTEGER);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT REFERENCES student_profiles(id),center_id TEXT REFERENCES centers(id),checked_in_at TEXT,checked_out_at TEXT);
 CREATE UNIQUE INDEX idx_student_visits_one_open ON student_visits(student_profile_id,center_id) WHERE checked_out_at IS NULL;
 CREATE TABLE person_student_profile_links(student_profile_id TEXT PRIMARY KEY REFERENCES student_profiles(id),person_id TEXT UNIQUE REFERENCES persons(id));
 CREATE TABLE person_student_profile_explicit_links(student_profile_id TEXT PRIMARY KEY REFERENCES student_profiles(id),person_id TEXT UNIQUE REFERENCES persons(id));
 CREATE VIEW student_profile_identity_view AS SELECT s.id,s.status,l.person_id FROM student_profiles s JOIN person_student_profile_links l ON l.student_profile_id=s.id UNION ALL SELECT s.id,s.status,l.person_id FROM student_profiles s JOIN person_student_profile_explicit_links l ON l.student_profile_id=s.id;`);
 db.exec(readFileSync(new URL("./pap1574-guest-house-visit.rehearsal.sql",import.meta.url),"utf8"));
 db.prepare("INSERT INTO persons VALUES(?,1)").run(p);
 for(const center of [c,other])db.prepare("INSERT INTO centers VALUES(?,'active')").run(center);
 db.prepare("INSERT INTO access_users VALUES(?)").run(actor);
 db.prepare("INSERT INTO mytime_guest_profiles VALUES(?,?,?,'ADULT',NULL,NULL,1)").run(g,p,c);
 db.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").run(student);
 const enter=(visit=id(10),person=p,guest=g,center=c,gv=1,pv=1,time=at)=>db.prepare("INSERT INTO pinoria_guest_house_visits VALUES(?,?,?,?,?,?,?,?,NULL,NULL,NULL,1)").run(visit,person,guest,center,gv,pv,time,actor);
 const exit=(visit=id(10),time=out)=>db.prepare("UPDATE pinoria_guest_house_visits SET checked_out_at=?,checked_out_by_user_id=?,checkout_reason='Guest departed',version=2 WHERE id=? AND version=1").run(time,actor,visit);
 const link=(explicit=false)=>db.prepare("INSERT INTO "+(explicit?"person_student_profile_explicit_links":"person_student_profile_links")+" VALUES(?,?)").run(student,p);
 const studentEnter=(center=c)=>db.prepare("INSERT INTO student_visits VALUES(?,?,?,?,NULL)").run(id(20),student,center,at);
 fn({db,enter,exit,link,studentEnter});
 }finally{db.close()}
}
test("adult Guest canonical entry, exit and subsequent entry without Student",()=>run(x=>{
 x.enter(); assert.throws(()=>x.enter(id(11)),/UNIQUE/);assert.equal(x.exit().changes,1);assert.equal(x.exit().changes,0);x.enter(id(12));assert.equal(x.db.prepare("SELECT count(*) n FROM pinoria_guest_house_visits").get().n,2);assert.equal(x.db.prepare("SELECT count(*) n FROM student_visits").get().n,0);
}));
test("wrong Center, Person, versions and invalid timestamp denied",()=>run(x=>{
 for(const args of [[id(10),p,g,other],[id(10),other],[id(10),p,g,c,2],[id(10),p,g,c,1,2],[id(10),p,g,c,1,1,"bad"]])assert.throws(()=>x.enter(...args));
 assert.equal(x.db.prepare("SELECT count(*) n FROM pinoria_guest_house_visits").get().n,0);
}));
test("minor, unknown category and inactive Center denied",()=>run(x=>{
 for(const category of ["MINOR","UNKNOWN"]){x.db.prepare("UPDATE mytime_guest_profiles SET category=?").run(category);assert.throws(()=>x.enter(),/ADMISSION_CONFLICT/)}
 x.db.exec("UPDATE mytime_guest_profiles SET category='ADULT'; UPDATE centers SET status='inactive'");assert.throws(()=>x.enter(),/ADMISSION_CONFLICT/);
}));
test("both explicit and legacy active Student links deny ambiguous Guest entry",()=>{for(const explicit of [false,true])run(x=>{x.link(explicit);assert.throws(()=>x.enter(),/ADMISSION_CONFLICT/)})});
test("existing Guest arrival denies linked Student arrival at same Center, but permits nonconflicting link",()=>{for(const explicit of [false,true])run(x=>{x.enter();x.link(explicit);assert.throws(()=>x.studentEnter(),/HOUSE_VISIT_ALREADY_OPEN/);x.exit();x.studentEnter();assert.equal(x.db.prepare("SELECT count(*) n FROM student_visits").get().n,1)})});
test("late linkage cannot create dual open fact in either link table",()=>{for(const explicit of [false,true])run(x=>{x.enter();x.studentEnter();assert.throws(()=>x.link(explicit),/HOUSE_VISIT_ALREADY_OPEN/);x.db.exec("UPDATE student_visits SET checked_out_at='2026-11-30T09:00:00.000Z'");x.link(explicit)})});
test("immutable entry, checkout chronology and history",()=>run(x=>{
 x.enter();assert.throws(()=>x.exit(id(10),at));assert.throws(()=>x.db.exec("UPDATE pinoria_guest_house_visits SET center_id='"+other+"'"));x.exit();assert.throws(()=>x.db.exec("UPDATE pinoria_guest_house_visits SET checkout_reason='changed'"));assert.throws(()=>x.db.exec("DELETE FROM pinoria_guest_house_visits"));
}));
test("unrelated Student visit remains usable while Guest present",()=>run(x=>{x.enter();x.studentEnter();x.db.exec("UPDATE student_visits SET checked_out_at='2026-11-30T09:00:00.000Z'");assert.equal(x.db.prepare("SELECT count(*) n FROM pinoria_guest_house_visits WHERE checked_out_at IS NULL").get().n,1)}));
