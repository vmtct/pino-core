// SQLite rehearsal of the real Training statements and TV reader. No live grants.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { prepareCandidateStaffTrainingPlsSource as prepare } from "../src/modules/wish/application/person-pls-staff-training-source-candidate.ts";
import { readTvStaffPlsCandidate as read } from "../src/modules/pinoria/application/tv-staff-pls-candidate.ts";

const id = n => "019a0000-0000-7000-8000-" + String(n).padStart(12,"0");
const sql = file => readFileSync(new URL("../ops/"+file,import.meta.url),"utf8");
const [personId,centerId,assignmentId,staff,actorId,selfId,sourceId] = [1,2,3,4,5,6,7].map(id);
const scope = {centerId,selfId,sourceId,actorType:"STAFF",sourceType:"TIMEKEEPING_SESSION"};

function fixture(t,points=60) {
  const db = new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec(`CREATE TABLE persons(id TEXT PRIMARY KEY);
    CREATE TABLE centers(id TEXT PRIMARY KEY);
    CREATE TABLE staff_mission_assignment_candidates(id TEXT PRIMARY KEY,person_id,center_id,staff_member_id,pls_value_snapshot INTEGER,mission_version,mission_code_snapshot,mission_name_snapshot);
    CREATE TABLE staff_mission_assignment_candidate_events(id TEXT PRIMARY KEY,assignment_id,version INTEGER,action,source,status_before,status_after,actor_user_id,occurred_at,reason);
    CREATE TABLE audit_events(id TEXT PRIMARY KEY,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,occurred_at,payload_json);
    CREATE TABLE workforce_timekeeping_sessions(id,center_id,staff_member_id,status);
    CREATE TABLE pinoria_selfs(id,person_id,status);
    CREATE TABLE person_staff_member_links(staff_member_id,person_id);
    CREATE TABLE candidate_person_pls_cutover_control(id,mode,epoch);
    INSERT INTO candidate_person_pls_cutover_control VALUES(1,'PERSON',3);`);
  db.exec(sql("pap2029-person-pls-contract-candidate.sql"));
  db.prepare("INSERT INTO persons VALUES(?)").run(personId);
  db.prepare("INSERT INTO centers VALUES(?)").run(centerId);
  db.prepare("INSERT INTO staff_mission_assignment_candidates VALUES(?,?,?,?,?,1,'M1','Training')").run(assignmentId,personId,centerId,staff,points);
  db.prepare("INSERT INTO workforce_timekeeping_sessions VALUES(?,?,?,'OPEN')").run(sourceId,centerId,staff);
  db.prepare("INSERT INTO pinoria_selfs VALUES(?,?,'ACTIVE')").run(selfId,personId);
  db.prepare("INSERT INTO person_staff_member_links VALUES(?,?)").run(staff,personId);
  const adapter = {prepare:query=>({bind:(...args)=>{
    const s=db.prepare(query);
    return {first:()=>s.get(...args),all:()=>({results:s.all(...args)})};
  }})};
  const balance=()=>read(scope,{db:adapter,canDisplayStaffPls:async()=>true});
  async function transition(version, audit=true) {
    const complete=version%2===0, reason=complete?null:"Correct evidence";
    const eventId=id(100+version),requestId=id(200+version),at="t"+version;
    const statements=await prepare(adapter,{actor:{actorType:"user",actorId},requestId,environment:"staging"},
      {assignmentId,personId,centerId,eventId:id(300+version),transitionEventId:eventId,kind:complete?"STAFF_TRAINING":"STAFF_TRAINING_REOPEN"});
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT INTO staff_mission_assignment_candidate_events VALUES(?,?,?,?,'BO',?,?,?,?,?)")
        .run(eventId,assignmentId,version,complete?"COMPLETE":"REOPEN",complete?"ASSIGNED":"COMPLETED",complete?"COMPLETED":"ASSIGNED",actorId,at,reason);
      if(audit) db.prepare("INSERT INTO audit_events VALUES(?,?,'user',?,?,'staff_mission_assignment',?,'succeeded','staging',?,?)")
        .run(id(400+version),requestId,actorId,complete?"learning.staff_mission_complete":"learning.staff_mission_reopen",assignmentId,at,JSON.stringify({eventId,centerId,staffMemberId:staff,version,reason}));
      for(const s of statements) await s.all();
      db.exec("COMMIT");
    } catch(error) { db.exec("ROLLBACK"); throw error; }
  }
  return {db,balance,transition};
}

test("exactly one award and reversal reach Staff TV even after recompletion", async t=>{
  const {db,balance,transition}=fixture(t);
  for(const [v,expected] of [[2,60],[3,0],[4,0],[5,0]]) {
    await transition(v);
    assert.deepEqual(await balance(),{plsBalance:expected});
  }
  assert.deepEqual(db.prepare("SELECT delta,reversal_of FROM candidate_person_pls_events ORDER BY occurred_at").all().map(r=>[r.delta,r.reversal_of]),[[60,null],[-60,id(302)]]);
  const report=db.prepare(sql("pap2425-staff-training-pls-reconciliation-candidate.sql")).get({environment:"staging"});
  assert.deepEqual({...report},{expected_events:2,unresolved_sources:0,duplicate_events:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0});
});

test("missing audit rolls back the transition, exact retry succeeds",async t=>{
  const {db,balance,transition}=fixture(t);
  for(const v of [2,3]) {
    await assert.rejects(transition(v,false),/malformed JSON/i);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM staff_mission_assignment_candidate_events").get().n,v-2);
    assert.deepEqual(await balance(),{plsBalance:v===2?0:60});
    await transition(v);
  }
  assert.deepEqual(await balance(),{plsBalance:0});
});

test("zero-point training preserves visible zero without synthetic entries",async t=>{
  const {db,balance,transition}=fixture(t,0);
  await transition(2);
  await transition(3);
  assert.deepEqual(await balance(),{plsBalance:0});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events").get().n,0);
});

test("reopening after a simulated Wish debit preserves debt and prevents a second spend",async t=>{
  const {db,balance,transition}=fixture(t);
  await transition(2);
  const spend=n=>db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,'WISH_DRAW',?,-40,NULL,'t2.5')")
    .run(id(n),personId,centerId,actorId,id(n+1));
  spend(600);
  assert.deepEqual(await balance(),{plsBalance:20});
  await transition(3);
  assert.deepEqual(await balance(),{plsBalance:-40});
  assert.throws(()=>spend(602),/PERSON_PLS_BALANCE_OUT_OF_RANGE/);
  assert.deepEqual(await balance(),{plsBalance:-40});
});
