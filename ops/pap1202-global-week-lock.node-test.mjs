import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const sql = readFileSync(new URL("../migrations/0149_workforce_global_termweek_lock.sql", import.meta.url), "utf8");
const setup = () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE terms(id TEXT PRIMARY KEY,scope_type TEXT NOT NULL);
    CREATE TABLE term_weeks(id TEXT PRIMARY KEY,term_id TEXT NOT NULL REFERENCES terms(id));
    CREATE TABLE access_users(id TEXT PRIMARY KEY);
    CREATE TABLE workforce_week_controls(center_id TEXT NOT NULL,term_week_id TEXT NOT NULL REFERENCES term_weeks(id),availability_registration_open INTEGER,availability_override TEXT,planning_override TEXT,PRIMARY KEY(center_id,term_week_id));
    CREATE TABLE workforce_availability_submissions(id TEXT PRIMARY KEY,term_week_id TEXT NOT NULL REFERENCES term_weeks(id), center_id TEXT NOT NULL, status TEXT NOT NULL);
    CREATE TABLE workforce_availability_items(submission_id TEXT NOT NULL REFERENCES workforce_availability_submissions(id), work_date TEXT NOT NULL, PRIMARY KEY(submission_id,work_date));
    CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY, term_week_id TEXT REFERENCES term_weeks(id), center_id TEXT NOT NULL,status TEXT NOT NULL);
    INSERT INTO terms VALUES ('term-global','GLOBAL'),('term-local','CENTER');
    INSERT INTO term_weeks VALUES ('global-week','term-global'),('local-week','term-local');
    INSERT INTO access_users VALUES ('founder');
    INSERT INTO workforce_week_controls VALUES ('center-A','global-week',1,'FORCE_LOCKED','FORCE_LOCKED');
    INSERT INTO workforce_week_controls VALUES ('center-B','global-week',0,NULL,NULL);
    INSERT INTO workforce_availability_submissions VALUES ('submission-A','global-week','center-A','SUBMITTED');
    INSERT INTO workforce_availability_items VALUES ('submission-A','2026-12-05');
    INSERT INTO workforce_shift_assignments VALUES ('assignment-A','global-week','center-A','ACTIVE');
  `);
  return db;
};
const lock = (db, value) => db.prepare("UPDATE workforce_global_termweek_locks SET registration_locked=?,version=version+1,updated_at='2026-10-30T09:00:00.000Z' WHERE term_week_id='global-week'").run(value);
const createLock = db => db.prepare("INSERT INTO workforce_global_termweek_locks VALUES ('global-week',1,1,'HO global lock','founder','mutation-1','2026-10-30T08:00:00.000Z','2026-10-30T08:00:00.000Z')").run();

test("migration is additive and preserves every local Center state and historical row", () => {
  const db=setup(); db.exec(sql);
  assert.deepEqual(db.prepare("SELECT center_id,availability_registration_open,availability_override,planning_override FROM workforce_week_controls ORDER BY center_id").all().map(row => ({ ...row })),[
    {center_id:'center-A',availability_registration_open:1,availability_override:'FORCE_LOCKED',planning_override:'FORCE_LOCKED'},
    {center_id:'center-B',availability_registration_open:0,availability_override:null,planning_override:null},
  ]);
  assert.equal(db.prepare("SELECT count(*) n FROM workforce_global_termweek_locks").get().n,0);
  assert.equal(db.prepare("SELECT count(*) n FROM workforce_shift_assignments").get().n,1);
  assert.equal(db.prepare("SELECT count(*) n FROM workforce_availability_items").get().n,1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.close();
});

test("HO global week lock blocks both Centers, Staff registration, and BO planning at SQL race fence", () => {
  const db=setup();db.exec(sql);createLock(db);
  for (const command of [
    "UPDATE workforce_week_controls SET availability_registration_open=0 WHERE center_id='center-A'",
    "UPDATE workforce_week_controls SET planning_override='FORCE_OPEN' WHERE center_id='center-B'",
    "INSERT INTO workforce_week_controls VALUES ('center-C','global-week',1,NULL,NULL)",
    "INSERT INTO workforce_availability_submissions VALUES ('submission-B','global-week','center-B','DRAFT')",
    "UPDATE workforce_availability_submissions SET status='DRAFT' WHERE id='submission-A'",
    "INSERT INTO workforce_availability_items VALUES ('submission-A','2026-12-06')",
    "DELETE FROM workforce_availability_items WHERE submission_id='submission-A'",
    "UPDATE workforce_availability_items SET work_date='2026-12-04' WHERE submission_id='submission-A'",
    "INSERT INTO workforce_shift_assignments VALUES ('assignment-B','global-week','center-B','ACTIVE')",
    "UPDATE workforce_shift_assignments SET status='CANCELLED' WHERE id='assignment-A'",
  ]) assert.throws(()=>db.exec(command),/WORKFORCE_GLOBAL_WEEK_LOCKED/,command);
  assert.equal(db.prepare("SELECT status FROM workforce_shift_assignments WHERE id='assignment-A'").get().status,'ACTIVE');
  assert.equal(db.prepare("SELECT status FROM workforce_availability_submissions WHERE id='submission-A'").get().status,'SUBMITTED');
  db.close();
});

test("unlock returns to original per-Center local settings; unrelated week is unaffected", () => {
  const db=setup();db.exec(sql);createLock(db);
  db.prepare("INSERT INTO workforce_week_controls VALUES ('center-C','local-week',1,NULL,NULL)").run();
  lock(db,0);
  db.exec("UPDATE workforce_week_controls SET availability_registration_open=1 WHERE center_id='center-B' AND term_week_id='global-week'");
  assert.equal(db.prepare("SELECT availability_override FROM workforce_week_controls WHERE center_id='center-A'").get().availability_override,'FORCE_LOCKED');
  assert.equal(db.prepare("SELECT planning_override FROM workforce_week_controls WHERE center_id='center-A'").get().planning_override,'FORCE_LOCKED');
  assert.equal(db.prepare("SELECT version FROM workforce_global_termweek_locks WHERE term_week_id='global-week'").get().version,2);
  db.close();
});

test("only GLOBAL TermWeek can be controlled; identity immutable; historic target cannot be deleted",()=>{
  const db=setup();db.exec(sql);
  assert.throws(()=>db.exec("INSERT INTO workforce_global_termweek_locks VALUES('local-week',1,1,'bad','founder','m','now','now')"),/WORKFORCE_GLOBAL_TERM_WEEK_REQUIRED/);
  createLock(db);
  assert.throws(()=>db.exec("UPDATE workforce_global_termweek_locks SET term_week_id='local-week' WHERE term_week_id='global-week'"),/WORKFORCE_GLOBAL_WEEK_IDENTITY_IMMUTABLE/);
  assert.throws(()=>db.exec("DELETE FROM term_weeks WHERE id='global-week'"),/FOREIGN KEY constraint failed/);
  db.close();
});
