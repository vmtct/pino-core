import {test} from "node:test";
import {classStationFact,staffStationFact} from "../src/modules/workforce/domain/station-shift-operational-facts.ts";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {learnerCheckoutFact,resolveStationVisitAttribution} from "../src/modules/workforce/domain/station-shift-learner.ts";
import {StationShiftStateReader} from "../src/modules/workforce/application/station-shift-state-reader.ts";
import {StationShiftOperationalProjection} from "../src/modules/workforce/application/station-shift-operational-projection.ts";
import {StationShiftLearnerProjection} from "../src/modules/workforce/application/station-shift-learner-projection.ts";
const uid=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const shift=uid(1),nextShift=uid(2),A=uid(3),B=uid(4),user=uid(5),staff=uid(6),assignment=uid(7),session=uid(8),leader=uid(9);
const day="2026-12-30", openAt="2026-12-30T10:30:00.000Z", closeAt="2026-12-30T14:00:00.000Z";
const scope={centerId:A,shiftTemplateId:shift,workDate:day};
const factList=[["ALL_DUE_CLASSES_OPEN","OPEN"],["ALL_ASSIGNED_STAFF_CHECKED_IN","OPEN"],["ALL_CLASSES_CLOSED","CLOSE"],["ALL_LEARNERS_CHECKED_OUT","CLOSE"],["OTHER_STAFF_CHECKED_OUT","CLOSE"]];
const items=[...factList.map(([factKey,phase])=>({id:factKey,label:factKey,phase,kind:"FACT",factKey})),{id:"UNIFORM",label:"Uniform",phase:"OPEN",kind:"ATTESTATION"}];
const checks=phase=>items.filter(i=>i.phase===phase).map(i=>({itemId:i.id,label:i.label,kind:i.kind,status:"SATISFIED",...(i.kind==="FACT"?{total:1,satisfied:1}:{})}));
const migration=readFileSync(new URL("../migrations/0258_workforce_station_shift_lifecycle.sql",import.meta.url),"utf8");
function fixture(){
  const db=new DatabaseSync(":memory:");db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT,time_zone TEXT);
    CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
    CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT,display_label TEXT DEFAULT "Staff");
    CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY,scope_type TEXT,center_id TEXT,start_local_time TEXT,end_local_time TEXT,status TEXT);
    CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,work_date TEXT,shift_template_id TEXT,status TEXT);
    CREATE TABLE workforce_shift_leader_responsibilities(id TEXT PRIMARY KEY,shift_assignment_id TEXT,center_id TEXT,shift_template_id TEXT,work_date TEXT,status TEXT);
    CREATE TABLE workforce_timekeeping_sessions(id TEXT PRIMARY KEY,staff_member_id TEXT,assignment_id TEXT,center_id TEXT,work_date TEXT,status TEXT,check_in_at TEXT);
    CREATE TABLE audit_events(id TEXT PRIMARY KEY,actor_type TEXT,actor_id TEXT,subject_type TEXT,subject_id TEXT,occurred_at TEXT,outcome TEXT,action TEXT,request_id TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);
    CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,center_id TEXT,checked_in_at TEXT,checked_out_at TEXT,source_registration_id TEXT,version INTEGER);
    CREATE TABLE registrations(id TEXT PRIMARY KEY,resolved_student_profile_id TEXT,status TEXT,session_id TEXT);
    CREATE TABLE sessions(id TEXT PRIMARY KEY,center_id TEXT,local_date TEXT,scheduled_starts_local TEXT,scheduled_ends_local TEXT,status TEXT,running_class_id TEXT);
    CREATE TABLE subscriptions(id TEXT PRIMARY KEY,student_profile_id TEXT,center_id TEXT,lifecycle TEXT,service_starts_on TEXT,path_program_id TEXT);
    CREATE TABLE enrollments(id TEXT PRIMARY KEY,subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);
    CREATE TABLE running_class_revisions(running_class_id TEXT,version INTEGER,effective_at TEXT,center_id TEXT,status TEXT,weekday_iso INTEGER,PRIMARY KEY(running_class_id,version));
    CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT,path_program_id TEXT,status TEXT DEFAULT "ACTIVE");
    CREATE TABLE delivery_class_opening_receipts(receipt_id TEXT PRIMARY KEY,center_id TEXT,running_class_id TEXT,local_date TEXT,opened_at TEXT,opened_by_staff_id TEXT);
    CREATE TABLE delivery_class_closing_events(opening_receipt_id TEXT,center_id TEXT,kind TEXT,version INTEGER,occurred_at TEXT,actor_staff_id TEXT);
    CREATE TABLE workforce_running_class_responsibilities(id TEXT PRIMARY KEY,running_class_id TEXT,status TEXT,shift_assignment_id TEXT);
  `);
  const run=(sql,...v)=>db.prepare(sql).run(...v);
  for(const c of [A,B])run("INSERT INTO centers VALUES(?,'active','Asia/Ho_Chi_Minh')",c);
  run("INSERT INTO workforce_staff_members(id,status) VALUES(?,'active')",staff);
  run("INSERT INTO access_users VALUES(?,?,'active')",user,staff);
  run("INSERT INTO workforce_shift_templates VALUES(?,'GLOBAL',NULL,'17:30','21:00','ACTIVE')",shift);
  run("INSERT INTO workforce_shift_templates VALUES(?,'GLOBAL',NULL,'19:30','22:30','ACTIVE')",nextShift);
  run("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'ACTIVE')",assignment,staff,A,day,shift);
  run("INSERT INTO workforce_shift_leader_responsibilities VALUES(?,?,?,?,?,'ACTIVE')",leader,assignment,A,shift,day);
  run("INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,?,?,'OPEN',?)",session,staff,assignment,A,day,openAt);
  db.exec(migration);
  const adapter={prepare(sql){return{all(){return this.bind().all()},bind(...args){return{sql,async first(){return db.prepare(sql).get(...args)??null;},async all(){return{success:true,results:db.prepare(sql).all(...args)};}};}};},async batch(statements){db.exec("BEGIN");try{const results=[];for(const s of statements)results.push(await s.all());db.exec("COMMIT");return results;}catch(e){db.exec("ROLLBACK");throw e;}}};
  const publish=(version=1,value=items,template=shift,at=openAt)=>run("INSERT INTO workforce_station_shift_checklist_revisions VALUES(?,?,?,?,?)",template,version,JSON.stringify(value),user,at);
  const transition=(phase,patch={})=>{
    const v=phase==="OPEN"?1:2,at=phase==="OPEN"?openAt:closeAt,id=uid(100+v),audit=uid(200+v);
    const data={id,center:A,template:shift,workDate:day,v,phase,config:1,user,staff,session,leader,at,checks:checks(phase),audit,key:String(v).repeat(64),fingerprint:"a".repeat(64),...patch};
    db.exec("BEGIN");try{
      if(!patch.noAudit)run("INSERT INTO audit_events(id,actor_type,actor_id,subject_type,subject_id,occurred_at,outcome,action) VALUES(?,'user',?,'station_shift_transition',?,?,'succeeded',?)",data.audit,data.user,data.id,data.at,phase==="OPEN"?"WORKFORCE_STATION_SHIFT_OPENED":"WORKFORCE_STATION_SHIFT_CLOSED");
      run("INSERT INTO workforce_station_shift_transitions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",data.id,data.center,data.template,data.workDate,data.v,data.phase,data.config,data.user,data.staff,data.session,data.leader,data.at,JSON.stringify(data.checks),data.audit,data.key,data.fingerprint);
      db.exec("COMMIT");
    }catch(e){db.exec("ROLLBACK");throw e;}
  };
  return{db,run,adapter,publish,transition};
}
test("append-only state persists canonical scope and frozen config through close",async()=>{
 const f=fixture(),reader=new StationShiftStateReader(f.adapter);
 assert.equal((await reader.read(scope)).status,"PENDING_OPEN");
 f.publish();f.transition("OPEN");const current=await reader.read(scope);assert.equal(current.status,"OPEN");assert.equal(current.config.id,shift);
 f.publish(2,[...items,{id:"extra",label:"Extra",phase:"CLOSE",kind:"ATTESTATION"}],shift,"2026-12-30T12:00:00.000Z");
 f.transition("CLOSE");const closed=await reader.read(scope);assert.equal(closed.status,"CLOSED");assert.equal(closed.config.version,1);
 assert.equal((await reader.read({...scope,centerId:B})).status,"PENDING_OPEN");
 assert.equal((await reader.read({...scope,shiftTemplateId:nextShift})).status,"PENDING_OPEN");
});
test("config rejects stale revision and missing mandatory fact",()=>{const f=fixture();assert.throws(()=>f.publish(2),/STATION_CONFIG_STALE/);assert.throws(()=>f.publish(1,items.slice(1)),/CHECK|STATION_CONFIG_ITEMS_INVALID/);f.publish();assert.throws(()=>f.publish(1),/STATION_CONFIG_STALE/);});
test("config and transition receipts are immutable",()=>{const f=fixture();f.publish();f.transition("OPEN");assert.throws(()=>f.run("UPDATE workforce_station_shift_checklist_revisions SET version=2"),/STATION_CONFIG_IMMUTABLE/);assert.throws(()=>f.run("DELETE FROM workforce_station_shift_transitions"),/STATION_TRANSITION_IMMUTABLE/);});
test("close cannot precede open",()=>{const f=fixture();f.publish();assert.throws(()=>f.transition("CLOSE"),/STATION_STATE_STALE/);assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_events").get().n,0);});
test("cross-center actor denied and audit rollback",()=>{const f=fixture();f.publish();assert.throws(()=>f.transition("OPEN",{center:B}),/STATION_LEADER_CONTEXT_REQUIRED/);assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_events").get().n,0);});
test("wrong shift actor denied",()=>{const f=fixture();f.publish(1,items,nextShift);assert.throws(()=>f.transition("OPEN",{template:nextShift}),/STATION_LEADER_CONTEXT_REQUIRED/);});
test("closed personal session denied",()=>{const f=fixture();f.publish();f.run("UPDATE workforce_timekeeping_sessions SET status='CLOSED'");assert.throws(()=>f.transition("OPEN"),/STATION_LEADER_CONTEXT_REQUIRED/);});
test("stale open version and no audit both denied",()=>{const f=fixture();f.publish();f.publish(2);assert.throws(()=>f.transition("OPEN"),/STATION_CONFIG_STALE/);assert.throws(()=>f.transition("OPEN",{config:2,noAudit:true}),/STATION_AUDIT_REQUIRED/);});
test("partial fact and missing checklist item fail schema guards",()=>{const f=fixture();f.publish();assert.throws(()=>f.transition("OPEN",{checks:checks("OPEN").slice(1)}),/STATION_CHECKS_INVALID/);const wrong=checks("OPEN");wrong[0].satisfied=0;assert.throws(()=>f.transition("OPEN",{checks:wrong}),/STATION_CHECKS_INVALID/);});
test("second open and same key cannot produce a second receipt",()=>{const f=fixture();f.publish();f.transition("OPEN");assert.throws(()=>f.transition("OPEN",{id:uid(333),audit:uid(444)}),/STATION_STATE_STALE|UNIQUE/);assert.equal(f.db.prepare("SELECT COUNT(*) n FROM workforce_station_shift_transitions").get().n,1);});
const v=(attribution,checkedOutAt=null,id="visit")=>({id,centerId:A,checkedInAt:openAt,checkedOutAt,attribution});
const exact=(s=scope)=>({status:"EXACT",scope:s,source:"REGISTRATION"});
const observation=visits=>({scope,observedAt:closeAt,complete:true,visits});
const fact=visits=>learnerCheckoutFact(scope,closeAt,observation(visits));
test("next shift open learner is not a blocker even in overlap",()=>assert.deepEqual(fact([v(exact({...scope,shiftTemplateId:nextShift}))]),{key:"ALL_LEARNERS_CHECKED_OUT",status:"AVAILABLE",total:0,satisfied:0}));
test("current shift open learner is pending; actual checkout satisfies",()=>{assert.equal(fact([v(exact())]).satisfied,0);assert.equal(fact([v(exact(),closeAt)]).satisfied,1);});
test("unattributed open learner is fail closed, checked-out unknown is not a blocker",()=>{assert.equal(fact([v({status:"UNRESOLVED"})]).status,"AMBIGUOUS");assert.equal(fact([v({status:"AMBIGUOUS"},closeAt)]).status,"AVAILABLE");});
test("incomplete source is not a proven empty set",()=>assert.equal(learnerCheckoutFact(scope,closeAt,{...observation([]),complete:false}).status,"UNAVAILABLE"));
test("false cross-center attribution rejected",()=>assert.equal(fact([v(exact({...scope,centerId:B}))]).status,"UNAVAILABLE"));
const c=(s=scope,source="RECURRING_PLACEMENT")=>({scope:s,source,classId:uid(40),startsLocal:"17:30",endsLocal:"21:00"});
const resolve=candidates=>resolveStationVisitAttribution({centerId:A,arrivalDate:day,arrivalLocalTime:"20:00",candidates});
test("two class candidates in same canonical shift resolve",()=>assert.equal(resolve([c(),{...c(),classId:uid(41)}]).status,"EXACT"));
test("overlap of two positive shift candidates stays ambiguous",()=>assert.equal(resolve([c(),c({...scope,shiftTemplateId:nextShift})]).status,"AMBIGUOUS"));
test("one unassigned positive source cannot be discarded",()=>assert.equal(resolve([c(),null]).status,"UNRESOLVED"));
test("recurring placement outside assigned shift does not guess",()=>assert.equal(resolve([{...c(),startsLocal:"20:30"}]).status,"UNRESOLVED"));

function createRegistered(f,center,template,n,checkout=null){
 const a=uid(n),cl=uid(n+1),reg=uid(n+2),ses=uid(n+3),student=uid(n+4),vis=uid(n+5);
 const start=template===shift?"18:00":"20:00",end=template===shift?"19:00":"21:30";
 f.run("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'ACTIVE')",a,staff,center,day,template);
 f.run("INSERT INTO workforce_running_class_responsibilities VALUES(?,?,'ACTIVE',?)",uid(n+6),cl,a);
 f.run("INSERT INTO sessions VALUES(?,?,?,?,?,'SCHEDULED',?)",ses,center,day,day+"T"+start,day+"T"+end,cl);
 f.run("INSERT INTO registrations VALUES(?,?,'CONFIRMED',?)",reg,student,ses);
 f.run("INSERT INTO student_visits VALUES(?,?,?,?,?,?,1)",vis,student,center,"2026-12-30T12:45:00.000Z",checkout,reg);
 return {cl,student,vis,a};
}
test("real SQLite source: two equivalent Centers, overlapped shifts, no cross-center leakage",async()=>{
 const f=fixture();
 for(const [center,base] of [[A,1000],[B,2000]]){
  createRegistered(f,center,shift,base,closeAt);
  createRegistered(f,center,nextShift,base+20);
 }
 const p=new StationShiftLearnerProjection(f.adapter);
 for(const centerId of [A,B]){
  const out=await p.fact({...scope,centerId},closeAt);
  assert.deepEqual(out,{key:"ALL_LEARNERS_CHECKED_OUT",status:"AVAILABLE",total:1,satisfied:1});
 }
});
test("actual open visit without positive ownership cannot be treated as next shift",async()=>{
 const f=fixture();createRegistered(f,A,nextShift,3000);
 f.run("INSERT INTO student_visits VALUES(?,?,?,?,NULL,NULL,1)",uid(4000),uid(4001),A,openAt);
 const p=new StationShiftLearnerProjection(f.adapter);assert.equal((await p.fact(scope,closeAt)).status,"AMBIGUOUS");
});
test("recurring placement uses Delivery occurrence and canonical assigned shift, no registration",async()=>{
 const f=fixture();const cl=uid(5001),student=uid(5002),path=uid(5003),sub=uid(5004);
 f.run("INSERT INTO running_classes(id,center_id,path_program_id) VALUES(?,?,?)",cl,A,path);
 f.run("INSERT INTO workforce_running_class_responsibilities VALUES(?,?,'ACTIVE',?)",uid(5005),cl,assignment);
 f.run("INSERT INTO subscriptions VALUES(?,?,?,'ACTIVE',?,?)",sub,student,A,day,path);
 f.run("INSERT INTO enrollments VALUES(?,?,?,?,NULL)",uid(5006),sub,cl,day);
 f.run("INSERT INTO student_visits VALUES(?,?,?,?,NULL,NULL,1)",uid(5007),student,A,"2026-12-30T12:45:00.000Z");
 const p=new StationShiftLearnerProjection(f.adapter,undefined,{async resolve(){return{centerId:A,status:"PROJECTED",localInterval:{startsAt:day+"T18:00",endsAt:day+"T19:00"}};}});
 assert.deepEqual(await p.fact(scope,closeAt),{key:"ALL_LEARNERS_CHECKED_OUT",status:"AVAILABLE",total:1,satisfied:0});
});
const windows=[{id:shift,startsLocal:"17:30",endsLocal:"21:00"},{id:nextShift,startsLocal:"19:30",endsLocal:"22:30"}];
const klass=(patch={})=>({classId:uid(6000),startsLocal:"19:45",endsLocal:"20:45",startsAt:"2026-12-30T12:45:00.000Z",ownerShiftIds:[shift],opened:true,closed:false,...patch});
const classFact=(classes,phase="CLOSE",now=closeAt)=>classStationFact({shiftId:shift,phase,now,windows,classes,complete:true});
test("a due class in current shift must be opened",()=>assert.deepEqual(classFact([klass({opened:false})],"OPEN"),{key:"ALL_DUE_CLASSES_OPEN",status:"AVAILABLE",total:1,satisfied:0}));
test("future classes do not block opening",()=>assert.equal(classFact([klass({opened:false})],"OPEN",openAt).total,0));
test("unassigned overlapping class cannot be silently dropped",()=>assert.equal(classFact([klass({ownerShiftIds:[]})]).status,"AMBIGUOUS"));
test("overlap resolved by actual other-shift responsibility",()=>assert.equal(classFact([klass({ownerShiftIds:[nextShift]})]).total,0));
test("unassigned class in unambiguous shift is still required",()=>assert.equal(classFact([klass({startsLocal:"18:00",endsLocal:"19:00",ownerShiftIds:[]})]).total,1));
test("a class spanning shifts without canonical owner is ambiguous",()=>assert.equal(classFact([klass({startsLocal:"18:00",endsLocal:"22:00",ownerShiftIds:[]})]).status,"AMBIGUOUS"));
test("close cannot treat an unclosed class as success",()=>assert.equal(classFact([klass()]).satisfied,0));
test("class close receipt satisfies current shift",()=>assert.equal(classFact([klass({closed:true})]).satisfied,1));
const person=(staffId,patch={})=>({staffId,activeAssignment:true,openSession:true,closedSession:false,...patch});
const staffFact=(staff,phase="CLOSE",unscopedOpen=false)=>staffStationFact({phase,leaderStaffId:"lead",staff,unscopedOpen,complete:true});
test("opening counts assigned staff only and actual open sessions",()=>assert.deepEqual(staffFact([person("a"),person("b",{openSession:false})],"OPEN"),{key:"ALL_ASSIGNED_STAFF_CHECKED_IN",status:"AVAILABLE",total:2,satisfied:1}));
test("closing excludes leader, requires assigned staff checkout",()=>assert.deepEqual(staffFact([person("lead"),person("a",{openSession:false,closedSession:true}),person("b")]),{key:"OTHER_STAFF_CHECKED_OUT",status:"AVAILABLE",total:2,satisfied:1}));
test("cancelled assignment with dangling open session stays blocker",()=>assert.equal(staffFact([person("a",{activeAssignment:false})]).total,1));
test("actual open unscheduled staff cannot be assigned to another shift by guessing",()=>assert.equal(staffFact([], "CLOSE",true).status,"AMBIGUOUS"));
test("operational projection reads actual class and staff receipts; no fake success",async()=>{
 const f=fixture(),cl=uid(7001),path=uid(7002),receipt=uid(7003),staff2=uid(7004),assignment2=uid(7005),session2=uid(7006);
 f.run("INSERT INTO running_classes(id,center_id,path_program_id) VALUES(?,?,?)",cl,A,path);
 f.run("INSERT INTO workforce_running_class_responsibilities VALUES(?,?,'ACTIVE',?)",uid(7007),cl,assignment);
 f.run("INSERT INTO workforce_staff_members(id,status) VALUES(?,'active')",staff2);
 f.run("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'ACTIVE')",assignment2,staff2,A,day,shift);
 f.run("INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,?,?,'OPEN',?)",session2,staff2,assignment2,A,day,openAt);
 const projection=new StationShiftOperationalProjection(f.adapter,{async resolve(){return{centerId:A,status:"PROJECTED",localInterval:{startsAt:day+"T18:00",endsAt:day+"T19:00"},utcInterval:{startsAt:"2026-12-30T11:00:00.000Z",endsAt:"2026-12-30T12:00:00.000Z"}};}});
 const at="2026-12-30T11:30:00.000Z",open=await projection.observe(scope,"OPEN",staff,at);
 assert.deepEqual(open,[{key:"ALL_DUE_CLASSES_OPEN",status:"AVAILABLE",total:1,satisfied:0},{key:"ALL_ASSIGNED_STAFF_CHECKED_IN",status:"AVAILABLE",total:2,satisfied:2}]);
 f.run("INSERT INTO delivery_class_opening_receipts VALUES(?,?,?,?,?,?)",receipt,A,cl,day,at,staff);
 const afterOpen=await projection.observe(scope,"OPEN",staff,at);assert.equal(afterOpen[0].satisfied,1);
 const beforeClose=await projection.observe(scope,"CLOSE",staff,closeAt);
 assert.equal(beforeClose[0].satisfied,0);assert.equal(beforeClose[1].total,1);assert.equal(beforeClose[1].satisfied,0);
 f.run("INSERT INTO delivery_class_closing_events VALUES(?,?,'CLOSED',1,?,?)",receipt,A,closeAt,staff);
 f.run("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",session2);
 const afterClose=await projection.observe(scope,"CLOSE",staff,closeAt);
 assert.deepEqual(afterClose,[{key:"ALL_CLASSES_CLOSED",status:"AVAILABLE",total:1,satisfied:1},{key:"OTHER_STAFF_CHECKED_OUT",status:"AVAILABLE",total:1,satisfied:1},{key:"ALL_LEARNERS_CHECKED_OUT",status:"AVAILABLE",total:0,satisfied:0}]);
});

// PAP-3177: exact server evidence replay in the same transaction as writes.
import {StationShiftReadGuard} from "../src/modules/workforce/application/station-shift-read-guard.ts";
import {StationShiftVisitEvidenceReader} from "../src/modules/participation/application/station-shift-visit-evidence-reader.ts";

const guardedAudit=(f,id=uid(9001))=>f.adapter.prepare("INSERT INTO audit_events(id,actor_type,actor_id,subject_type,subject_id,occurred_at,outcome,action) VALUES(?,'user',?,'station_shift_transition',?,?,'succeeded','WORKFORCE_STATION_SHIFT_CLOSED')").bind(id,user,uid(9002),closeAt);
const countAudit=f=>f.db.prepare("SELECT COUNT(*) n FROM audit_events").get().n;
test("guarded transaction accepts identical source rows and seals once",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 await guard.prepare("SELECT id,status FROM centers WHERE id=?").bind(A).first();
 await guard.commit([guardedAudit(f)]);
 assert.equal(countAudit(f),1);
 await assert.rejects(guard.commit([guardedAudit(f,uid(9003))]),/STATION_EVIDENCE_GUARD_UNAVAILABLE/);
});
test("changed source aborts the same batch, including all audit writes",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 await guard.prepare("SELECT status FROM workforce_timekeeping_sessions WHERE id=?").bind(session).first();
 f.run("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",session);
 await assert.rejects(guard.commit([guardedAudit(f)]),/malformed JSON/i);
 assert.equal(countAudit(f),0);
});
test("empty read detects new rows after observation, without blocking unrelated centers",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 assert.equal((await guard.prepare("SELECT id FROM student_visits WHERE center_id=?").bind(A).all()).results.length,0);
 f.run("INSERT INTO student_visits VALUES(?,?,?,?,NULL,NULL,1)",uid(9010),uid(9011),B,closeAt);
 await guard.commit([guardedAudit(f)]);assert.equal(countAudit(f),1);
 const guard2=new StationShiftReadGuard(f.adapter);
 await guard2.prepare("SELECT id FROM student_visits WHERE center_id=?").bind(A).all();
 f.run("INSERT INTO student_visits VALUES(?,?,?,?,NULL,NULL,1)",uid(9012),uid(9013),A,closeAt);
 await assert.rejects(guard2.commit([guardedAudit(f,uid(9014))]),/malformed JSON/i);
 assert.equal(countAudit(f),1);
});
test("NULL and duplicate result multiplicity are compared",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 await guard.prepare("SELECT center_id FROM workforce_shift_templates").all();
 f.run("INSERT INTO workforce_shift_templates VALUES(?,'GLOBAL',NULL,'17:30','21:00','ACTIVE')",uid(9020));
 await assert.rejects(guard.commit([guardedAudit(f)]),/malformed JSON/i);
 assert.equal(countAudit(f),0);
});
test("malicious or unsupported write through projection guard poisons observation",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 await guard.prepare("SELECT id FROM centers WHERE id=?").bind(A).first();
 assert.throws(()=>guard.prepare("UPDATE centers SET status='inactive'"),/STATION_EVIDENCE_GUARD_UNAVAILABLE/);
 await assert.rejects(guard.commit([guardedAudit(f)]),/STATION_EVIDENCE_GUARD_UNAVAILABLE/);
 assert.equal(countAudit(f),0);
});
test("guarded operational projection detects check-in during a close command",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 const facts=await new StationShiftOperationalProjection(guard).observe(scope,"CLOSE",staff,closeAt);
 assert.deepEqual(facts,[{key:"ALL_CLASSES_CLOSED",status:"AVAILABLE",total:0,satisfied:0},{key:"OTHER_STAFF_CHECKED_OUT",status:"AVAILABLE",total:0,satisfied:0},{key:"ALL_LEARNERS_CHECKED_OUT",status:"AVAILABLE",total:0,satisfied:0}]);
 f.run("INSERT INTO student_visits VALUES(?,?,?,?,NULL,NULL,1)",uid(9030),uid(9031),A,"2026-12-30T14:00:00.001Z");
 await assert.rejects(guard.commit([guardedAudit(f)]),/malformed JSON/i);
 assert.equal(countAudit(f),0);
 assert.equal((await new StationShiftVisitEvidenceReader(f.adapter).read(A,day,closeAt)).complete,false);
});
test("guarded projection rejects source drift for a registered current-shift learner",async()=>{
 const f=fixture(),learner=createRegistered(f,A,shift,9100,closeAt);
 const guard=new StationShiftReadGuard(f.adapter),projection=new StationShiftLearnerProjection(guard);
 assert.deepEqual(await projection.fact(scope,closeAt),{key:"ALL_LEARNERS_CHECKED_OUT",status:"AVAILABLE",total:1,satisfied:1});
 f.run("UPDATE student_visits SET checked_out_at=NULL,version=version+1 WHERE id=?",learner.vis);
 await assert.rejects(guard.commit([guardedAudit(f)]),/malformed JSON/i);assert.equal(countAudit(f),0);
});
test("guarded batch rolls back an audit if a later transition statement fails",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 await guard.prepare("SELECT id FROM centers WHERE id=?").bind(A).first();
 await assert.rejects(guard.commit([guardedAudit(f),guardedAudit(f)]),/UNIQUE/i);
 assert.equal(countAudit(f),0);
});

import {StationShiftCommandStore} from "../src/modules/workforce/application/station-shift-command-store.ts";
const requestContext={requestId:uid(9300),environment:"staging",actor:{actorType:"user",actorId:user,subject:"synthetic-staff"}};
const stationActor={userId:user,staffId:staff,sessionId:session,responsibilityId:leader,scope,activeLeader:true,openSession:true};
const openCommand={scope,phase:"OPEN",expectedStateVersion:0,expectedConfigId:shift,expectedConfigVersion:1,checkedItemIds:["UNIFORM"],idempotencyKey:"open-1"};
const closeCommand={...openCommand,phase:"CLOSE",expectedStateVersion:1,checkedItemIds:[],idempotencyKey:"close-1"};
const countTransitions=f=>f.db.prepare("SELECT COUNT(*) n FROM workforce_station_shift_transitions").get().n;
test("internal command commits actual source facts, audit, state and exact replay",async()=>{
 const f=fixture();f.publish();let now=openAt;
 const store=new StationShiftCommandStore(f.adapter,()=>new Date(now));
 const opened=await store.execute(requestContext,stationActor,openCommand);
 assert.equal(opened.stateVersion,1);assert.equal(opened.phase,"OPEN");assert.equal(countTransitions(f),1);assert.equal(countAudit(f),1);
 assert.deepEqual(await store.execute(requestContext,stationActor,openCommand),opened);
 assert.equal(countTransitions(f),1);assert.equal(countAudit(f),1);
 await assert.rejects(store.execute(requestContext,stationActor,{...openCommand,checkedItemIds:[]}),/IDEMPOTENCY_CONFLICT/);
 now=closeAt;const closed=await store.execute(requestContext,stationActor,closeCommand);assert.equal(closed.stateVersion,2);
 assert.deepEqual(await store.execute(requestContext,stationActor,closeCommand),closed);
 assert.equal(countTransitions(f),2);assert.equal(countAudit(f),2);
 const state=await new StationShiftStateReader(f.adapter).read(scope);assert.equal(state.status,"CLOSED");
});
test("command is self only, rejects support delegation and wrong center before replay",async()=>{
 const f=fixture();f.publish();const store=new StationShiftCommandStore(f.adapter,()=>new Date(openAt));
 await assert.rejects(store.execute({...requestContext,actor:{...requestContext.actor,actorId:uid(9301)}},stationActor,openCommand),/LEADER_CONTEXT_REQUIRED/);
 await assert.rejects(store.execute({...requestContext,actor:{...requestContext.actor,support:{sessionId:uid(9302)}}},stationActor,openCommand),/LEADER_CONTEXT_REQUIRED/);
 await assert.rejects(store.execute(requestContext,{...stationActor,scope:{...scope,centerId:B}},{...openCommand,scope:{...scope,centerId:B}}),/LEADER_CONTEXT_REQUIRED/);
 assert.equal(countTransitions(f),0);assert.equal(countAudit(f),0);
});
test("command rejects stale or incomplete facts without any audit or receipt",async()=>{
 const f=fixture();f.publish();const store=new StationShiftCommandStore(f.adapter,()=>new Date(openAt));
 await assert.rejects(store.execute(requestContext,stationActor,{...openCommand,checkedItemIds:[]}),/CHECKLIST_NOT_READY/);
 await assert.rejects(store.execute(requestContext,stationActor,{...openCommand,expectedConfigVersion:2}),/STALE_CONFIG/);
 assert.equal(countTransitions(f),0);assert.equal(countAudit(f),0);
});
test("command refuses new open visit at commit and leaves station OPEN",async()=>{
 const f=fixture();f.publish();await new StationShiftCommandStore(f.adapter,()=>new Date(openAt)).execute(requestContext,stationActor,openCommand);
 let inserted=false;
 const race={prepare:sql=>f.adapter.prepare(sql),batch:async statements=>{
  if(statements.length>5&&!inserted){inserted=true;f.run("INSERT INTO student_visits VALUES(?,?,?,?,NULL,NULL,1)",uid(9401),uid(9402),A,"2026-12-30T14:00:00.001Z");}
  return f.adapter.batch(statements);
 }};
 const store=new StationShiftCommandStore(race,()=>new Date(closeAt));
 await assert.rejects(store.execute(requestContext,stationActor,closeCommand),/STATION_TRANSITION_NOT_COMMITTED/);
 assert.equal(inserted,true);assert.equal(countTransitions(f),1);assert.equal(countAudit(f),1);
 assert.equal((await new StationShiftStateReader(f.adapter).read(scope)).status,"OPEN");
});
test("replay requires current valid self context: personal checkout revokes it",async()=>{
 const f=fixture();f.publish();const store=new StationShiftCommandStore(f.adapter,()=>new Date(openAt));
 await store.execute(requestContext,stationActor,openCommand);
 f.run("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id=?",session);
 await assert.rejects(store.execute(requestContext,stationActor,openCommand),/LEADER_CONTEXT_REQUIRED/);
 assert.equal(countTransitions(f),1);assert.equal(countAudit(f),1);
});

test("read-set budget exhaustion is fail closed, never an incomplete commit",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 for(let i=0;i<200;i++)await guard.prepare("SELECT id FROM centers WHERE id=?").bind(A).first();
 await assert.rejects(guard.prepare("SELECT id FROM centers WHERE id=?").bind(A).first(),/STATION_EVIDENCE_GUARD_UNAVAILABLE/);
 await assert.rejects(guard.commit([guardedAudit(f)]),/STATION_EVIDENCE_GUARD_UNAVAILABLE/);
 assert.equal(countAudit(f),0);
});
test("first read with ambiguous multiple rows is rejected rather than ordered by accident",async()=>{
 const f=fixture(),guard=new StationShiftReadGuard(f.adapter);
 await assert.rejects(guard.prepare("SELECT id FROM centers").first(),/STATION_EVIDENCE_GUARD_UNAVAILABLE/);
 await assert.rejects(guard.commit([guardedAudit(f)]),/STATION_EVIDENCE_GUARD_UNAVAILABLE/);
 assert.equal(countAudit(f),0);
});

test("Access revocation between observation and commit rolls back both receipt and audit",async()=>{
 const f=fixture();f.publish();let revoked=false;
 const race={prepare:sql=>f.adapter.prepare(sql),batch:async statements=>{
  if(!revoked&&statements.some(s=>s.sql?.includes("INSERT INTO workforce_station_shift_transitions"))){
   revoked=true;f.run("UPDATE access_users SET status='inactive' WHERE id=?",user);
  }
  return f.adapter.batch(statements);
 }};
 await assert.rejects(new StationShiftCommandStore(race,()=>new Date(openAt)).execute(requestContext,stationActor,openCommand),/LEADER_CONTEXT_REQUIRED/);
 assert.equal(revoked,true);assert.equal(countTransitions(f),0);assert.equal(countAudit(f),0);
});
test("receipt replay is denied after the current account changes staff",async()=>{
 const f=fixture();f.publish();const store=new StationShiftCommandStore(f.adapter,()=>new Date(openAt));
 await store.execute(requestContext,stationActor,openCommand);
 f.run("UPDATE access_users SET staff_member_id=? WHERE id=?",uid(9500),user);
 await assert.rejects(store.execute(requestContext,stationActor,openCommand),/LEADER_CONTEXT_REQUIRED/);
 assert.equal(countTransitions(f),1);assert.equal(countAudit(f),1);
});

test("effective weekday selection avoids 250 unrelated classes but guards a same-day reschedule",async()=>{
 const f=fixture();f.publish();
 for(let n=0;n<260;n++){
  const id=uid(10000+n);
  f.run("INSERT INTO running_classes(id,center_id,path_program_id) VALUES(?,?,?)",id,A,uid(9900));
  f.run("INSERT INTO running_class_revisions VALUES(?,1,?,?,'ACTIVE',2)",id,openAt,A);
 }
 f.run("INSERT INTO running_class_revisions VALUES(?,2,?,?,'ACTIVE',3)",uid(10000),closeAt,A);
 const guard=new StationShiftReadGuard(f.adapter);
 const facts=await new StationShiftOperationalProjection(guard).observe(scope,"OPEN",staff,openAt);
 assert.deepEqual(facts[0],{key:"ALL_DUE_CLASSES_OPEN",status:"AVAILABLE",total:0,satisfied:0});
 f.run("INSERT INTO running_class_revisions VALUES(?,3,?,?,'ACTIVE',3)",uid(10000),openAt,A);
 await assert.rejects(guard.commit([guardedAudit(f)]));
 assert.equal(countAudit(f),0);
});
test("missing class history blocks a transition instead of hiding the class",async()=>{
 const f=fixture();f.publish();
 f.run("INSERT INTO running_classes(id,center_id,path_program_id) VALUES(?,?,?)",uid(10000),A,uid(9900));
 const facts=await new StationShiftOperationalProjection(f.adapter).observe(scope,"OPEN",staff,openAt);
 assert.equal(facts[0].status,"UNAVAILABLE");
});

test("header review derives leader, shows missing config, reloads frozen close checks, then closed",async()=>{
 const f=fixture();let now=openAt;const store=new StationShiftCommandStore(f.adapter,()=>new Date(now));
 const review=()=>store.review(requestContext,staff,scope);
 assert.equal((await review()).blocked,"STATION_CONFIG_UNAVAILABLE");f.publish();
 const initial=await review();
 assert.equal(initial.status,"PENDING_OPEN");assert.equal(initial.phase,"OPEN");
 assert.equal(initial.checks.find(x=>x.itemId==="UNIFORM").status,"PENDING");
 assert.equal(JSON.stringify(initial).includes(staff),false);assert.equal(countAudit(f),0);
 await store.execute(requestContext,stationActor,openCommand);now=closeAt;
 f.publish(2,[...items,{id:"extra",label:"Extra",phase:"CLOSE",kind:"ATTESTATION"}],shift,closeAt);
 const active=await review();
 assert.equal(active.status,"OPEN");assert.equal(active.phase,"CLOSE");assert.equal(active.configVersion,1);
 assert.equal(active.checks.length,3);await store.execute(requestContext,stationActor,closeCommand);
 const done=await review();assert.equal(done.status,"CLOSED");assert.equal(done.phase,null);
 assert.equal(countAudit(f),2);
});
test("review rejects cross-Center, ordinary staff, delegated and ambiguous sessions",async()=>{
 const f=fixture();f.publish();const store=new StationShiftCommandStore(f.adapter,()=>new Date(openAt));
 await assert.rejects(store.review(requestContext,staff,{...scope,centerId:B}),/LEADER_CONTEXT_REQUIRED/);
 await assert.rejects(store.review(requestContext,uid(9876),scope),/LEADER_CONTEXT_REQUIRED/);
 await assert.rejects(store.review({...requestContext,actor:{...requestContext.actor,support:{}}},staff,scope),/LEADER_CONTEXT_REQUIRED/);
 f.run("INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,?,?,'OPEN',?)",uid(9888),staff,assignment,A,day,openAt);
 await assert.rejects(store.review(requestContext,staff,scope),/LEADER_CONTEXT_REQUIRED/);
 await assert.rejects(store.execute(requestContext,stationActor,openCommand),/LEADER_CONTEXT_REQUIRED/);
 assert.equal(countAudit(f),0);
});

import {stationInput,stationRequest,stationWorkspaceAdmission} from "../src/transport/workforce/station-shift-transport.ts";
const slotInput={centerId:A,workDate:day,sessionId:session,assignmentId:assignment};
test("request accepts only the own session selectors and exact manual command",()=>{
 assert.equal(stationInput("GET",slotInput).command,null);
 const fields=Object.fromEntries(Object.entries(openCommand).filter(([key])=>key!=='scope'));
 const input={...slotInput,...fields};
 assert.equal(stationInput("POST",input).command.phase,"OPEN");
 for(const patch of [{scope},{staffId:staff},{activeLeader:true},{facts:[]},{shiftTemplateId:shift},{checkedItemIds:["a","a"]},{idempotencyKey:" "},{expectedStateVersion:1}]){
  assert.throws(()=>stationInput("POST",{...input,...patch}),/INVALID_COMMAND/);
 }
 assert.throws(()=>stationInput("DELETE",slotInput),/INVALID_COMMAND/);
});
test("non-staging, support and mismatched identity denied before I/O",async()=>{
 const principal={userId:user,staffMemberId:staff,externalProvider:"local_password"};
 for(const [app,p] of [["production",principal],["staging",{...principal,externalProvider:"support"}],["staging",{...principal,userId:uid(9999)}]]){
  await assert.rejects(stationRequest({APP_ENV:app},requestContext,p,"GET",slotInput),/LEADER_CONTEXT_REQUIRED/);
 }
});
test("permission revocation before commit invalidates guarded authorization and audit",async()=>{
 const f=fixture();f.publish();f.run("CREATE TABLE grants(id TEXT)");f.run("INSERT INTO grants VALUES(?)",user);
 const race={prepare:sql=>f.adapter.prepare(sql),batch:async statements=>{
  if(statements.some(s=>s.sql.includes("INSERT INTO workforce_station_shift_transitions")))f.run("DELETE FROM grants");
  return f.adapter.batch(statements);
 }};
 const store=new StationShiftCommandStore(race,()=>new Date(openAt),async db=>{
  if(!await db.prepare("SELECT id FROM grants WHERE id=?").bind(user).first())throw Error("REVOKED");
 });
 await assert.rejects(store.execute(requestContext,stationActor,openCommand),/REVOKED/);
 assert.equal(countTransitions(f),0);assert.equal(countAudit(f),0);
});
for(const role of ["manager","pa-staff"])test("real Center ACL and session binding: "+role,async t=>{
 t.mock.timers.enable({apis:["Date"],now:Date.parse(openAt)});
 const f=fixture();f.publish();
 f.db.exec(`ALTER TABLE workforce_staff_members ADD COLUMN created_at TEXT;
 ALTER TABLE workforce_staff_members ADD COLUMN updated_at TEXT;
 CREATE TABLE access_role_assignments(id TEXT,user_id TEXT,role_id TEXT,status TEXT,scope_type TEXT,scope_id TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE access_roles(id TEXT,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_permissions(id TEXT,permission_key TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);`);
 const rid=uid(11000);
 f.run("INSERT INTO access_roles VALUES(?,?,'custom','active')",rid,role);
 f.run("INSERT INTO access_role_assignments VALUES(?,?,?,'active','CENTER',?,?,NULL)",uid(11001),user,rid,A,openAt);
 const grant=(id,key)=>{f.run("INSERT INTO access_permissions VALUES(?,?)",id,key);f.run("INSERT INTO access_role_permissions VALUES(?,?)",rid,id);};
 grant(uid(11002),"workforce.station_shift.view_self");
 const invoke=(method,input)=>stationRequest({DB:f.adapter,APP_ENV:"staging"},requestContext,{userId:user,staffMemberId:staff,externalProvider:"local_password",externalSubject:"self"},method,input);
 assert.equal((await invoke("GET",slotInput)).status,"PENDING_OPEN");
 const fields=Object.fromEntries(Object.entries(openCommand).filter(([key])=>key!=='scope')),body={...slotInput,...fields};
 await assert.rejects(invoke("POST",body),e=>e.httpStatus===403);
 grant(uid(11003),"workforce.station_shift.confirm_self");
 // A shared custom role may have GLOBAL assignments. Station grants are Center-only.
 f.run("UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL WHERE id=?",uid(11001));
 await assert.rejects(invoke("GET",slotInput),e=>e.httpStatus===403);
 await assert.rejects(invoke("POST",body),e=>e.httpStatus===403);
 f.run("UPDATE access_role_assignments SET scope_type='CENTER',scope_id=? WHERE id=?",B,uid(11001));
 await assert.rejects(invoke("GET",slotInput),e=>e.httpStatus===403);
 await assert.rejects(invoke("POST",body),e=>e.httpStatus===403);
 f.run("UPDATE access_role_assignments SET scope_id=? WHERE id=?",A,uid(11001));
 await assert.rejects(invoke("POST",{...body,centerId:B}));
 await assert.rejects(invoke("POST",{...body,sessionId:uid(11004)}));
 assert.equal(countAudit(f),0);
 const {executeWorkforceAsPrincipal}=await import("../src/transport/workforce/workforce-transport.ts");
 const send=(method,body,idempotencyKey,env="staging")=>executeWorkforceAsPrincipal(
  {DB:f.adapter,APP_ENV:env},{method,path:"duty/station-shift",body,idempotencyKey},
  {userId:user,staffMemberId:staff,externalProvider:"local_password",externalSubject:"self"});
 const review=await send("GET",slotInput);
 assert.equal(review.status,200,JSON.stringify(review.body));
 assert.equal(review.body.data.status,"PENDING_OPEN");
 assert.equal(JSON.stringify(review.body).includes(staff),false);
 const {idempotencyKey,...payload}=body;
 assert.equal((await send("POST",payload)).status,400);
 assert.equal((await send("POST",body,idempotencyKey)).status,400);
 assert.equal((await send("GET",{...slotInput,sessionId:uid(12012)})).status,403);
 assert.equal((await send("GET",slotInput,undefined,"development")).status,404);
 const pending=await send("POST",{...payload,checkedItemIds:[]},"pending-1");
 assert.equal(pending.status,409);
 assert.equal(pending.body.error.details.reason,"CHECKLIST_NOT_READY");
 assert.equal(countAudit(f),0);
 const result=await send("POST",payload,idempotencyKey);
 assert.equal(result.status,201);
 assert.equal((await send("POST",payload,idempotencyKey)).body.data.id,result.body.data.id);
 assert.equal((await send("POST",payload,"another-key")).status,409);
 assert.equal((await send("GET",slotInput)).body.data.phase,"CLOSE");
 const opened=await invoke("POST",body);
 assert.equal(opened.phase,"OPEN");assert.equal((await invoke("POST",body)).id,opened.id);
 t.mock.timers.setTime(Date.parse(closeAt));
 const close={...payload,phase:"CLOSE",expectedStateVersion:1,checkedItemIds:[]};
 const closed=await send("POST",close,"close-1");
 assert.equal(closed.status,201);
 assert.equal(closed.body.data.phase,"CLOSE");
 assert.equal((await send("GET",slotInput)).body.data.status,"CLOSED");
 assert.equal((await send("POST",close,"close-1")).body.data.id,closed.body.data.id);
 f.run("DELETE FROM access_role_permissions WHERE permission_id=?",uid(11003));
 await assert.rejects(invoke("POST",body),e=>e.httpStatus===403);
 assert.equal((await send("POST",close,"close-1")).status,403);
 assert.equal(countAudit(f),2);
});

test("local workerd D1: 9 staff, 11 other-shift visits, blocked close and replay",async()=>{
 const {Miniflare,convertV4MiniflareOptions}=await import("miniflare");
 const mf=new Miniflare(convertV4MiniflareOptions({compatibilityDate:"2025-01-01",modules:true,script:"export default {fetch(){return new Response('ok')}}",d1Persist:false,host:"127.0.0.1",port:0,d1Databases:{DB:"station-local"}}));
 const f=fixture();f.publish();
 try{
 const db=await mf.getD1Database("DB");
 for(let i=0;i<11;i++)createRegistered(f,A,nextShift,30000+i*10);
 const schema=f.db.prepare("SELECT name,type,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
 await db.batch(schema.map(r=>db.prepare(r.sql)));
 for(const {name,type} of schema)if(type==="table"){
  const rows=f.db.prepare("SELECT * FROM "+name).all();
  for(const row of rows)await db.prepare("INSERT INTO "+name+" VALUES("+Object.keys(row).map(()=>"?").join(",")+")").bind(...Object.values(row)).run();
 }
 for(let i=0;i<8;i++){
  const n=20000+i*10;
  await db.batch([
   db.prepare("INSERT INTO workforce_staff_members(id,status) VALUES(?,'active')").bind(uid(n)),
   db.prepare("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'ACTIVE')").bind(uid(n+1),uid(n),A,day,shift),
   db.prepare("INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,?,?,'OPEN',?)").bind(uid(n+2),uid(n),uid(n+1),A,day,openAt)
  ]);
 }
 let now=openAt;
 const store=new StationShiftCommandStore(db,()=>new Date(now));
 const opened=await store.execute(requestContext,stationActor,openCommand);
 assert.equal(opened.stateVersion,1);
 now=closeAt;
 await assert.rejects(store.execute(requestContext,stationActor,closeCommand),/CHECKLIST_NOT_READY/);
 await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED' WHERE id<>?").bind(session).run();
 const closed=await store.execute(requestContext,stationActor,closeCommand);
 assert.deepEqual(await store.execute(requestContext,stationActor,closeCommand),closed);
 assert.equal((await store.review(requestContext,staff,scope)).status,"CLOSED");
 }finally{f.db.close();await mf.dispose()}
});

test("off-roster acceptance is scoped, audited, replayable and never checks out a learner",async()=>{
 const f=fixture();f.publish();
 try{
 const store=new StationShiftCommandStore(f.adapter,()=>new Date(openAt));
 const id=uid(7801),allow=async()=>{};
 const accept=(version=1,reason="TRIAL_SESSION",acl=allow)=>store.acceptOffRoster(requestContext,stationActor,id,version,reason,acl);
 f.run("INSERT INTO student_visits VALUES(?,?,?,?,NULL,NULL,1)",id,uid(7802),A,openAt);
 await assert.rejects(accept(),/STATION_NOT_OPEN/);
 await store.execute(requestContext,stationActor,openCommand);
 await assert.rejects(accept(1,"TRIAL_SESSION",async()=>{throw Error("DENIED")}),/DENIED/);
 await assert.rejects(accept(2),/VISIT_NOT_ELIGIBLE/);
 await assert.rejects(accept(1,"OTHER"),/INVALID_COMMAND/);
 const receipt=await accept();
 assert.deepEqual(await accept(),receipt);
 let checks=0;
 await assert.rejects(accept(1,"TRIAL_SESSION",async()=>{if(++checks>1)throw Error("REVOKED")}),/REVOKED/);
 await assert.rejects(accept(1,"EXTRA_SESSION"),/VISIT_NOT_ELIGIBLE/);
 assert.equal(f.db.prepare("SELECT count(*) n FROM audit_events WHERE action='WORKFORCE_STATION_VISIT_ACCEPTED'").get().n,1);
 const projection=new StationShiftLearnerProjection(f.adapter);
 assert.deepEqual(await projection.fact(scope,openAt),{key:"ALL_LEARNERS_CHECKED_OUT",status:"AVAILABLE",total:1,satisfied:0});
 assert.throws(()=>f.run("DELETE FROM workforce_station_visit_receipts"),/IMMUTABLE/);
 f.run("UPDATE student_visits SET version=2,checked_out_at=? WHERE id=?",closeAt,id);
 assert.deepEqual(await projection.fact(scope,closeAt),{key:"ALL_LEARNERS_CHECKED_OUT",status:"AVAILABLE",total:1,satisfied:1});
 f.run("UPDATE student_visits SET version=3,checked_out_at=NULL WHERE id=?",id);
 assert.equal((await projection.fact(scope,openAt)).status,"AMBIGUOUS");
 }finally{f.db.close()}
});

test("no acceptance outside the Center, arrival window, or for registered or closed visits",async()=>{
 const f=fixture();f.publish();
 try{
 const store=new StationShiftCommandStore(f.adapter,()=>new Date(openAt));
 await store.execute(requestContext,stationActor,openCommand);
 for(const [index,center,at,out,reg] of [[1,B,openAt,null,null],[2,A,"2026-12-30T10:00:00.000Z",null,null],[3,A,openAt,null,uid(999)],[4,A,"2026-12-30T10:29:00.000Z",openAt,null]]){
 const id=uid(8100+index);
 f.run("INSERT INTO student_visits VALUES(?,?,?,?,?,?,1)",id,uid(8200+index),center,at,out,reg);
 await assert.rejects(store.acceptOffRoster(requestContext,stationActor,id,1,"MAKEUP_SESSION",async()=>{}),index===2?/VISIT_OUTSIDE_SHIFT/:/VISIT_NOT_ELIGIBLE/);
 }
 assert.equal(f.db.prepare("SELECT count(*) n FROM workforce_station_visit_receipts").get().n,0);
 }finally{f.db.close()}
});

for(const state of ["missing config","closed","ready","replay"])test("header ACL revocation before response: "+state,async()=>{
 const f=fixture();
 try{
  const setup=new StationShiftCommandStore(f.adapter,()=>new Date(openAt));
  if(state!=="missing config")f.publish();
  if(state==="closed"||state==="replay")await setup.execute(requestContext,stationActor,openCommand);
  if(state==="closed")await new StationShiftCommandStore(f.adapter,()=>new Date(closeAt)).execute(requestContext,stationActor,closeCommand);
  const audits=countAudit(f);
  let authorized=true;
  const store=new StationShiftCommandStore(f.adapter,()=>new Date(state==="closed"?closeAt:openAt),async()=>{
   if(!authorized)throw Error("REVOKED");
   authorized=false;
  });
  const result=state==="replay"?store.execute(requestContext,stationActor,openCommand):store.review(requestContext,staff,scope);
  await assert.rejects(result,/REVOKED/);
  assert.equal(countAudit(f),audits);
 }finally{f.db.close()}
});

import {publishStationChecklist} from "../src/modules/workforce/application/station-shift-checklist-publisher.ts";
test("HO publication: Founder only, exact scope, immutable revision, audit and stale denial",async()=>{
 const f=fixture();
 try{
  f.db.exec(`CREATE TABLE access_role_assignments(id TEXT,user_id TEXT,role_id TEXT,status TEXT,scope_type TEXT,scope_id TEXT,effective_from TEXT,effective_until TEXT);
   CREATE TABLE access_roles(id TEXT,role_key TEXT,role_type TEXT,status TEXT);
   CREATE TABLE access_permissions(id TEXT,permission_key TEXT);
   CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);`);
  const principal={userId:user,staffMemberId:staff,externalProvider:"local_password",externalSubject:"synthetic-staff"};
  const publish=(patch={},ctx=requestContext,p=principal,db=f.adapter)=>publishStationChecklist(db,ctx,p,{shiftTemplateId:shift,centerId:null,items,expectedVersion:0,...patch});
  await assert.rejects(publish(),e=>e.httpStatus===403);
  f.run("INSERT INTO access_roles VALUES(?,'founder','system','active')",uid(12000));
  f.run("INSERT INTO access_role_assignments VALUES(?,?,?,'active','GLOBAL',NULL,?,NULL)",uid(12001),user,uid(12000),"2020-01-01T00:00:00.000Z");
  await assert.rejects(publish({},{...requestContext,environment:"production"}),/FOUNDER_REQUIRED/);
  await assert.rejects(publish({},requestContext,{...principal,externalProvider:"support"}),/FOUNDER_REQUIRED/);
  await assert.rejects(publish({centerId:A}),/SCOPE_INVALID/);
  await assert.rejects(publish({items:items.slice(0,-1)}),/CONFIG_UNIFORM_MISSING/);
  await assert.rejects(publish({items:[...items,{...items.at(-1),id:"X",ok:true}]}),/CONFIG_ITEM_INVALID/);
  f.db.exec("CREATE TABLE delivery_checklist_item_revisions(item_id TEXT,version INTEGER,label TEXT,mode TEXT,status TEXT,PRIMARY KEY(item_id,version))");
  const catalogId=uid(13000);
  const add=(v,label,mode,status)=>f.run("INSERT INTO delivery_checklist_item_revisions VALUES(?,?,?,?,?)",catalogId,v,label,mode,status);
  const catalogItems=[{phase:"OPEN",itemId:catalogId,version:1}];
  add(1,"Kiểm tra cửa","CHECK","DRAFT");
  await assert.rejects(publish({catalogItems}),/CATALOG_UNAVAILABLE/);
  add(2,"Kiểm tra cửa","CHECK","PUBLISHED");
  await assert.rejects(publish({catalogItems}),/CATALOG_UNAVAILABLE/);
  const ref={...catalogItems[0],version:2};
  const {shiftChecklist}=await import("../src/transport/ho/shift-checklist.ts");
  const env={DB:f.adapter,APP_ENV:"staging",CLASS_OPENING_CHECKLIST_MODE:"CHECKLIST_V1"};
  const get=()=>shiftChecklist(env,requestContext,principal,{method:"GET"});
  assert.ok((await get()).body.data.templates.some(t=>t.id===shift));
  const body={schema:1,shiftTemplateId:shift,centerId:null,expectedVersion:0,catalogItems:[ref,{...ref,phase:"CLOSE"}]};
  const idempotencyKey=(await import("node:crypto")).createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const post=(patch={},key=idempotencyKey,ctx=requestContext)=>shiftChecklist(env,ctx,principal,{method:"POST",body:{...body,...patch},idempotencyKey:key});
  await assert.rejects(post({items}),e=>e.httpStatus===400);
  await assert.rejects(post({},"wrong"),e=>e.httpStatus===400);
  await assert.rejects(post({},idempotencyKey,{...requestContext,environment:"production"}),e=>e.httpStatus===403);
  await assert.rejects(publish({catalogItems:[ref,ref]}),/CONFIG_ITEM_INVALID/);
  await assert.rejects(publish({catalogItems:[{...ref,label:"Fake"}]}),/CONFIG_ITEM_INVALID/);
  await assert.rejects(publish({items:[...items,{id:"free",label:"Fake",kind:"ATTESTATION",phase:"OPEN"}]}),/CONFIG_ITEM_INVALID/);
  assert.equal(countAudit(f),0);
  assert.equal((await post()).body.data.version,1);
  assert.equal((await post()).body.data.replayed,true);
  assert.equal((await get()).body.data.templates.find(t=>t.id===shift).expectedVersion,1);
  const snapshot=()=>new StationShiftStateReader(f.adapter).config(shift,1);
  const frozen=await snapshot();
  assert.equal(frozen.items.at(-1).label,"Kiểm tra cửa");
  assert.notEqual(frozen.items.at(-1).id,frozen.items.at(-2).id);
  const race={...f.adapter,batch:async statements=>{
   add(3,"Chụp cửa","CHECK_PHOTO","PUBLISHED");
   return f.adapter.batch(statements);
  }};
  await assert.rejects(publish({expectedVersion:1,catalogItems:[ref]},requestContext,principal,race));
  assert.equal(countAudit(f),1);
  assert.deepEqual(await snapshot(),frozen);
  await assert.rejects(publish({expectedVersion:1,catalogItems:[{...ref,version:3}]}),/PHOTO_EVIDENCE_REQUIRED/);
  add(4,"Chụp cửa","CHECK_PHOTO","RETIRED");
  await assert.rejects(publish({expectedVersion:1,catalogItems:[{...ref,version:4}]}),/CATALOG_UNAVAILABLE/);
  assert.deepEqual(await snapshot(),frozen);
  await assert.rejects(publish(),/STALE_CONFIG/);
  assert.equal((await publish({expectedVersion:1})).version,2);
  const reader=new StationShiftStateReader(f.adapter);
  assert.equal((await reader.config(shift,1)).version,1);
  assert.equal((await reader.config(shift)).version,2);
  const revoked={...f.adapter,batch:async statements=>{
   f.run("UPDATE access_roles SET status='inactive'");
   return f.adapter.batch(statements);
  }};
  await assert.rejects(publish({expectedVersion:2},requestContext,principal,revoked));
  assert.equal((await reader.config(shift)).version,2);
  assert.equal(countAudit(f),2);
 }finally{f.db.close()}
});

test("explicit custom-role workspace access off duty; no station operation grant",async t=>{
 t.mock.timers.enable({apis:["Date"],now:Date.parse(openAt)});
 const f=fixture();
 f.db.exec(`ALTER TABLE workforce_staff_members ADD COLUMN created_at TEXT;
 ALTER TABLE workforce_staff_members ADD COLUMN updated_at TEXT;
 CREATE TABLE access_role_assignments(id TEXT,user_id TEXT,role_id TEXT,status TEXT,scope_type TEXT,scope_id TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE access_roles(id TEXT,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_permissions(id TEXT,permission_key TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);`);
 const role=uid(12000),grantId=uid(12001),assignmentId=uid(12002);
 f.run("INSERT INTO access_roles VALUES(?,?,'custom','active')",role,"custom-opaque-name");
 f.run("INSERT INTO access_role_assignments VALUES(?,?,?,'active','CENTER',?,?,NULL)",assignmentId,user,role,A,openAt);
 f.run("DELETE FROM workforce_timekeeping_sessions");
 const principal={userId:user,staffMemberId:staff,externalProvider:"local_password",externalSubject:"self"};
 const env={DB:f.adapter,APP_ENV:"staging"};
 const admit=(method="GET",input={centerId:A},key)=>stationWorkspaceAdmission(env,requestContext,principal,method,input,key);
 await assert.rejects(admit(),e=>e.httpStatus===403);
 f.run("INSERT INTO access_permissions VALUES(?,?)",grantId,"workforce.station_shift.workspace_access");
 f.run("INSERT INTO access_role_permissions VALUES(?,?)",role,grantId);
 assert.deepEqual(await admit(),{data:{userId:user,staffMemberId:staff,centerId:A,workDate:day}});
 await assert.rejects(admit("POST"),e=>e.httpStatus===400);
 await assert.rejects(admit("GET",{centerId:A,sessionId:session}),e=>e.httpStatus===400);
 await assert.rejects(admit("GET",{centerId:A},"replay"),e=>e.httpStatus===400);
 await assert.rejects(admit("GET",{centerId:B}),e=>e.httpStatus===403);
 await assert.rejects(stationWorkspaceAdmission({...env,APP_ENV:"production"},requestContext,principal,"GET",{centerId:A}),e=>e.httpStatus===403);
 await assert.rejects(stationWorkspaceAdmission(env,requestContext,{...principal,externalProvider:"support"},"GET",{centerId:A}),e=>e.httpStatus===403);
 await assert.rejects(stationRequest(env,requestContext,principal,"GET",slotInput),e=>e.httpStatus===403);
 const {executeWorkforceAsPrincipal}=await import("../src/transport/workforce/workforce-transport.ts");
 const response=await executeWorkforceAsPrincipal(env,{method:"GET",path:"duty/station-shift/admission",body:{centerId:A}},principal); assert.equal(response.status,200);assert.deepEqual(response.body,await admit());
 f.run("UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL WHERE id=?",assignmentId);
 await assert.rejects(admit(),e=>e.httpStatus===403);
 f.run("UPDATE access_role_assignments SET scope_type='CENTER',scope_id=? WHERE id=?",A,assignmentId);
 f.run("DELETE FROM access_role_permissions");
 await assert.rejects(admit(),e=>e.httpStatus===403);
 assert.equal(countAudit(f),0);
 assert.equal(countTransitions(f),0);
});