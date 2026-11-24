import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { before, after } from "node:test";
import { DatabaseSync } from "node:sqlite";

let db;
const migrationDir = path.resolve("migrations");

before(() => {
  db = new DatabaseSync(":memory:");
  const files = fs.readdirSync(migrationDir)
    .filter((file) => /^\d+.*\.sql$/.test(file))
    .sort();
  for (const file of files) db.exec(fs.readFileSync(path.join(migrationDir, file), "utf8"));

  const at = "2026-11-22T04:00:00.000Z";
  db.prepare("INSERT INTO persons(id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,1)")
    .run("018f0f9a-1234-7abc-8def-123456789001", "Student Canonical", "FEMALE", 2018, 5, 22, "FULL_DATE", "+84909000001", at, at);
  db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)")
    .run("018f0f9a-1234-7abc-8def-123456789002", at, at);
  db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)")
    .run("018f0f9a-1234-7abc-8def-123456789002", "018f0f9a-1234-7abc-8def-123456789001", at);
  db.prepare("INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)")
    .run("018f0f9a-1234-7abc-8def-123456789003", at, at);
});

after(() => db?.close());

function columns(table) {
  return db.prepare("PRAGMA table_info(" + table + ")").all().map((row) => row.name);
}

test("PAP-2211: Student, Parent, Guest and Staff actor tables do not persist Person demographics or mobile", () => {
  assert.deepEqual(
    columns("student_profiles").filter((name) => ["display_name", "gender", "birth_year", "birth_month", "birth_day", "birth_precision"].includes(name)),
    [],
  );
  assert.equal(columns("parent_users").includes("display_name"), false);
  assert.equal(columns("workforce_staff_members").includes("mobile"), false);
  assert.deepEqual(
    columns("mytime_guest_profiles").filter((name) => ["name", "gender", "phone", "birth_date"].includes(name)),
    [],
  );
  for (const name of ["full_name", "gender", "birth_year", "birth_month", "birth_day", "birth_precision", "mobile"]) {
    assert.equal(columns("persons").includes(name), true, "Person must own " + name);
  }
});

test("PAP-2211: Person read projections expose canonical Student demographics and retain unlinked Parent auth rows", () => {
  const student = db.prepare("SELECT display_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile FROM student_profile_identity_view WHERE id=?")
    .get("018f0f9a-1234-7abc-8def-123456789002");
  assert.deepEqual({ ...student }, {
    display_name: "Student Canonical",
    gender: "FEMALE",
    birth_year: 2018,
    birth_month: 5,
    birth_day: 22,
    birth_precision: "FULL_DATE",
    mobile: "+84909000001",
  });

  const parent = db.prepare("SELECT id,person_id,person_version,display_name,status FROM parent_user_identity_view WHERE id=?")
    .get("018f0f9a-1234-7abc-8def-123456789003");
  assert.deepEqual({ ...parent }, {
    id: "018f0f9a-1234-7abc-8def-123456789003",
    person_id: null,
    person_version: null,
    display_name: null,
    status: "ACTIVE",
  });
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
