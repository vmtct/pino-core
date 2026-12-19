import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readTvStaffPlsCandidate as read } from "../src/modules/pinoria/application/tv-staff-pls-candidate.ts";

const id = n => "019a0000-0000-7000-8000-" + String(n).padStart(12,"0");
const scope = { centerId:id(1), selfId:id(2), sourceId:id(3), actorType:"STAFF", sourceType:"TIMEKEEPING_SESSION" };

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE workforce_timekeeping_sessions(id, center_id, staff_member_id, status);
    CREATE TABLE person_staff_member_links(staff_member_id, person_id);
    CREATE TABLE pinoria_selfs(id, person_id, status);
    CREATE TABLE candidate_person_pls_balances(person_id, balance);
    CREATE TABLE candidate_person_pls_cutover_control(id, mode, epoch);
    INSERT INTO workforce_timekeeping_sessions VALUES('${id(3)}','${id(1)}','staff','OPEN');
    INSERT INTO person_staff_member_links VALUES('staff','person');
    INSERT INTO pinoria_selfs VALUES('${id(2)}','person','ACTIVE');
    INSERT INTO candidate_person_pls_balances VALUES('person',0),('learner',99);
    INSERT INTO candidate_person_pls_cutover_control VALUES(1,'PERSON',3);
  `);
  const port = {
    canDisplayStaffPls: async () => true,
    db: { prepare: sql => ({ bind: (...args) => ({ all: async () => ({results:db.prepare(sql).all(...args)}) }) }) }
  };
  return {db,port};
}

test("Staff projection keeps zero and signed balance, never returns identity or learner resources", async t => {
  const {db,port} = fixture(t);
  for (const balance of [0,23,-3]) {
    db.prepare("UPDATE candidate_person_pls_balances SET balance=? WHERE person_id='person'").run(balance);
    assert.deepEqual(await read(scope,port),{plsBalance:balance});
  }
  db.exec("DELETE FROM candidate_person_pls_balances WHERE person_id='person'");
  assert.equal(await read(scope,port),null);
});

test("wrong scope, ambiguous Staff link and invalid balance are hidden", async t => {
  const {db,port} = fixture(t);
  for (const patch of [{centerId:id(8)},{sourceId:id(8)},{selfId:id(8)},{actorType:"LEARNER"},{sourceType:"STUDENT_VISIT"},{sourceId:""}]) {
    assert.equal(await read({...scope,...patch},port),null);
  }
  for (const sql of ["INSERT INTO person_staff_member_links VALUES('staff','learner')",
    "UPDATE candidate_person_pls_balances SET balance=1.5","UPDATE pinoria_selfs SET status='INACTIVE'",
    "UPDATE candidate_person_pls_cutover_control SET mode='LEGACY'","UPDATE candidate_person_pls_cutover_control SET mode='DRAIN'"]) {
    db.exec("SAVEPOINT change;"+sql);
    assert.equal(await read(scope,port),null);
    db.exec("ROLLBACK TO change; RELEASE change");
  }
});

test("denied ACL skips SQL and revocation, checkout or balance drift suppress stale output", async t => {
  const {db,port} = fixture(t);
  assert.equal(await read(scope,{db:null,canDisplayStaffPls:async()=>false}),null);
  for (const change of [null,"UPDATE workforce_timekeeping_sessions SET status='CLOSED'","UPDATE candidate_person_pls_balances SET balance=17"]) {
    let calls=0;
    db.exec("SAVEPOINT change");
    port.canDisplayStaffPls=async s=>{
      assert.deepEqual(s,scope);
      if (++calls===1) return true;
      if (!change) return false;
      db.exec(change);
      return true;
    };
    assert.equal(await read(scope,port),null);
    assert.equal(calls,2);
    db.exec("ROLLBACK TO change; RELEASE change");
  }
});
