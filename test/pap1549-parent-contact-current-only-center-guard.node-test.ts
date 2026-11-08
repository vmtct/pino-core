import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { currentOnlyParentCenterSql } from "../src/modules/identity/application/parent-contact-current-only-center-guard";

const now = new Date("2026-11-08T09:00:00.000Z");
const id = (value: string) => value as Parameters<typeof currentOnlyParentCenterSql>[0];
const center = (value: string) => value as Parameters<typeof currentOnlyParentCenterSql>[1];

function fixture() {
  // This is intentionally a future current-only schema, NOT current Staging D1.
  const db = new DatabaseSync(":memory:");
  db.exec(
    "PRAGMA foreign_keys=ON;" +
    "CREATE TABLE guardian_relationships (student_id TEXT NOT NULL,parent_user_id TEXT NOT NULL,relationship_type TEXT NOT NULL);" +
    "CREATE TABLE student_profiles (id TEXT PRIMARY KEY,status TEXT NOT NULL);" +
    "CREATE TABLE centers (id TEXT PRIMARY KEY,status TEXT NOT NULL);" +
    "CREATE TABLE student_center_affiliations (student_profile_id TEXT NOT NULL,center_id TEXT NOT NULL);" +
    "CREATE TABLE subscriptions (id TEXT PRIMARY KEY,student_profile_id TEXT NOT NULL,lifecycle TEXT NOT NULL);" +
    "CREATE TABLE enrollments (subscription_id TEXT NOT NULL,running_class_id TEXT NOT NULL,effective_from_local_date TEXT NOT NULL,effective_until_exclusive_local_date TEXT);" +
    "CREATE TABLE running_classes (id TEXT PRIMARY KEY,center_id TEXT NOT NULL);"
  );
  db.prepare("INSERT INTO student_profiles VALUES ('student-a','ACTIVE')").run();
  db.prepare("INSERT INTO centers VALUES ('center-a','active'),('center-b','active')").run();
  db.prepare("INSERT INTO guardian_relationships VALUES ('student-a','parent-a','PARENT')").run();
  const permitted = (parentId = "parent-a", centerId = "center-a", instant = now): boolean => {
    const clause = currentOnlyParentCenterSql(id(parentId),center(centerId),instant);
    const row = db.prepare("SELECT " + clause.sql + " AS allowed").get(...clause.binds) as {allowed: number};
    return row.allowed === 1;
  };
  return {db,permitted};
}

void test("PAP-1549 / SCH-PARENTS-GUARDIANS — future current-only guard has no temporal Guardian predicates", () => {
  const result = currentOnlyParentCenterSql(id("parent-a"),center("center-a"),now);
  assert.equal(result.binds.length,4);
  assert.deepEqual(result.binds.slice(0,2),["center-a","parent-a"]);
  assert.deepEqual(result.binds.slice(2),["2026-11-08","2026-11-08"]);
  assert.doesNotMatch(result.sql, /gr\.(?:status|effective_from|effective_until_exclusive|is_primary_guardian)/i);
  assert.match(result.sql, /sp\.status='ACTIVE'/);
  assert.match(result.sql, /cc\.status='active'/);
});

void test("PAP-1549 — only an active Student and current Guardian link in selected active Center are eligible", () => {
  const {db,permitted} = fixture();
  try {
    assert.equal(permitted(),false,"no affiliation, fail closed");
    db.prepare("INSERT INTO student_center_affiliations VALUES ('student-a','center-a')").run();
    assert.equal(permitted(),true);
    assert.equal(permitted("parent-unknown"),false,"standalone/unlinked Parent");
    assert.equal(permitted("parent-a","center-b"),false,"foreign Center denied");
    db.prepare("UPDATE centers SET status='inactive' WHERE id='center-a'").run();
    assert.equal(permitted(),false,"inactive Center");
    db.prepare("UPDATE centers SET status='active' WHERE id='center-a'").run();
    db.prepare("UPDATE student_profiles SET status='ARCHIVED' WHERE id='student-a'").run();
    assert.equal(permitted(),false,"archived Student");
    db.prepare("UPDATE student_profiles SET status='ACTIVE' WHERE id='student-a'").run();
    db.prepare("DELETE FROM guardian_relationships WHERE parent_user_id='parent-a'").run();
    assert.equal(permitted(),false,"unlink immediately denies at write-time");
  } finally { db.close(); }
});

void test("PAP-1549 — valid subscription/Center enrollment grants scoped eligibility until local expiration", () => {
  const {db,permitted} = fixture();
  try {
    db.prepare("INSERT INTO subscriptions VALUES ('sub-a','student-a','ACTIVE')").run();
    db.prepare("INSERT INTO running_classes VALUES ('class-a','center-a')").run();
    db.prepare("INSERT INTO enrollments VALUES ('sub-a','class-a','2026-11-01','2026-11-09')").run();
    assert.equal(permitted(),true,"active enrollment in correct Center");
    assert.equal(permitted("parent-a","center-b"),false);
    assert.equal(permitted("parent-a","center-a",new Date("2026-11-10T09:00:00.000Z")),false,"expired enrollment");
    db.prepare("UPDATE subscriptions SET lifecycle='CANCELLED' WHERE id='sub-a'").run();
    assert.equal(permitted(),false,"inactive subscription");
    db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE' WHERE id='sub-a'").run();
    db.prepare("UPDATE running_classes SET center_id='center-b' WHERE id='class-a'").run();
    assert.equal(permitted(),false,"transferred to foreign Center");
  } finally { db.close(); }
});

void test("PAP-1549 — conditional Contact write rechecks Guardian and Center after preflight, no audit or receipt on deny", () => {
  const {db,permitted} = fixture();
  try {
    db.exec(
      "CREATE TABLE contact_writes (id TEXT PRIMARY KEY,parent_user_id TEXT NOT NULL);" +
      "CREATE TABLE contact_audit (contact_id TEXT NOT NULL);" +
      "CREATE TABLE contact_receipts (contact_id TEXT NOT NULL);"
    );
    db.prepare("INSERT INTO student_center_affiliations VALUES ('student-a','center-a')").run();
    const write = (contactId: string, parentId: string, centerId: string): number => {
      const guard = currentOnlyParentCenterSql(id(parentId),center(centerId),now);
      db.exec("BEGIN");
      try {
        const result = db.prepare(
          "INSERT INTO contact_writes (id,parent_user_id) SELECT ?,? WHERE " + guard.sql,
        ).run(contactId,parentId,...guard.binds);
        db.prepare("INSERT INTO contact_audit (contact_id) SELECT id FROM contact_writes WHERE id=?")
          .run(contactId);
        db.prepare("INSERT INTO contact_receipts (contact_id) SELECT id FROM contact_writes WHERE id=?")
          .run(contactId);
        db.exec("COMMIT");
        return Number(result.changes);
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    };
    const count = (table: "contact_writes" | "contact_audit" | "contact_receipts") => {
      return (db.prepare("SELECT COUNT(*) AS n FROM " + table).get() as {n: number}).n;
    };

    assert.equal(permitted(),true,"read-only preflight was eligible");
    db.prepare("DELETE FROM guardian_relationships WHERE parent_user_id='parent-a'").run();
    assert.equal(write("c1","parent-a","center-a"),0,"unlink before write-time guard denies");
    assert.equal(write("c2","parent-unlinked","center-a"),0,"standalone Parent denied");
    db.prepare("INSERT INTO guardian_relationships VALUES ('student-a','parent-a','PARENT')").run();
    assert.equal(write("c3","parent-a","center-b"),0,"wrong Center denied");
    assert.deepEqual([count("contact_writes"),count("contact_audit"),count("contact_receipts")],
      [0,0,0],"denials cannot create a contact, audit or idempotency receipt");

    assert.equal(write("c4","parent-a","center-a"),1,"current link + active scoped Center admits write");
    assert.deepEqual([count("contact_writes"),count("contact_audit"),count("contact_receipts")],
      [1,1,1],"successful write generates both dependent records");
    db.prepare("UPDATE centers SET status='inactive' WHERE id='center-a'").run();
    assert.equal(write("c5","parent-a","center-a"),0,"Center closure before commit denies");
    assert.deepEqual([count("contact_writes"),count("contact_audit"),count("contact_receipts")],
      [1,1,1],"no additional side effects after Center is inactive");
  } finally { db.close(); }
});
