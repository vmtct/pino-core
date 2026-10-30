import test from "node:test";
import assert from "node:assert/strict";
import { runSyntheticMigrationRehearsal } from "./staging-migration-synthetic-rehearsal.mjs";

const ids = {
  student:"019d2000-0001-7000-8000-000000000001",
  parent:"019d2000-0002-7000-8000-000000000001",
  guardian:"019d2000-0003-7000-8000-000000000001",
  subscription:"019d2000-0008-7000-8000-000000000001"
};
const schema = [
  "PRAGMA foreign_keys=ON;",
  "CREATE TABLE student_profiles(id TEXT PRIMARY KEY);",
  "CREATE TABLE parent_users(id TEXT PRIMARY KEY);",
  "CREATE TABLE guardian_relationships(id TEXT PRIMARY KEY,student_id TEXT REFERENCES student_profiles(id),parent_id TEXT REFERENCES parent_users(id));",
  "CREATE TABLE subscriptions(id TEXT PRIMARY KEY,student_id TEXT REFERENCES student_profiles(id),lifecycle TEXT);"
].join("\n");
const seed = [
  "INSERT INTO student_profiles VALUES('" + ids.student + "');",
  "INSERT INTO parent_users VALUES('" + ids.parent + "');",
  "INSERT INTO guardian_relationships VALUES('" + ids.guardian + "','" + ids.student + "','" + ids.parent + "');",
  "INSERT INTO subscriptions VALUES('" + ids.subscription + "','" + ids.student + "','ACTIVE');"
].join("\n");
const create = extra => [
  {name:"0116_example.sql",sql:schema},
  {name:"0117_follow_up.sql",sql:extra}
];

test("disposable full replay preserves all four synthetic rows",()=>{
  const r=runSyntheticMigrationRehearsal({
    migrations:create("CREATE INDEX ix_student ON student_profiles(id);"),fixtureSql:seed
  });
  assert.equal(r.status,"PASS_DISPOSABLE_SQLITE_ONLY");
  assert.equal(r.applied,2);
  assert.deepEqual(r.fixtureTruth,{student:1,parent:1,guardian:1,subscription:1});
  assert.equal(r.migrationAuthorized,false);
  assert.equal(r.stagingMutation,false);
  assert.equal(r.productionMutation,false);
});

test("detects failing migration and never suggests retry",()=>{
  const r=runSyntheticMigrationRehearsal({
    migrations:create("UPDATE missing_table SET status='bad';"),fixtureSql:seed
  });
  assert.equal(r.status,"HOLD_SYNTHETIC_SQLITE");
  assert.equal(r.applied,1);
  assert.match(r.failure.code,/no such table/i);
});

test("detects lost synthetic rows even if foreign keys are clean",()=>{
  const r=runSyntheticMigrationRehearsal({migrations:create([
    "DROP TABLE guardian_relationships;",
    "DROP TABLE subscriptions;",
    "DELETE FROM student_profiles;",
    "CREATE TABLE subscriptions(id TEXT PRIMARY KEY,student_id TEXT,lifecycle TEXT);",
    "CREATE TABLE guardian_relationships(id TEXT PRIMARY KEY,student_id TEXT,parent_id TEXT);"
  ].join("\n")),fixtureSql:seed});
  assert.equal(r.status,"HOLD_SYNTHETIC_SQLITE");
});

test("invalid migration inputs fail closed without network or DB mutation",()=>{
  assert.throws(()=>runSyntheticMigrationRehearsal({migrations:[],fixtureSql:seed}),/MIGRATION_SET_INVALID/);
  assert.throws(()=>runSyntheticMigrationRehearsal({migrations:create(""),fixtureSql:""}),/FIXTURE_UNAVAILABLE/);
  assert.throws(()=>runSyntheticMigrationRehearsal({migrations:[...create(""),...create("")],fixtureSql:seed}),/MIGRATION_SET_INVALID/);
});
