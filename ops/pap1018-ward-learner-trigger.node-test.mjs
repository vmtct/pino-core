import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const oldMigration = readFileSync(new URL("../migrations/0101_pinoria_starter_onboarding.sql", import.meta.url), "utf8");
const repairMigration = readFileSync(new URL("../migrations/0141_pinoria_loadout_subject_guard_fix.sql", import.meta.url), "utf8");
const guardNames = [
  "pinoria_character_loadout_update_identity_guard",
  "pinoria_character_loadout_update_subject_guard",
  "pinoria_character_loadout_update_learner_guard",
];

function sqlForTrigger(name) {
  const start = oldMigration.indexOf(`CREATE TRIGGER ${name}\n`);
  assert.notEqual(start, -1, `missing original definition: ${name}`);
  const end = oldMigration.indexOf("END;", start);
  assert.notEqual(end, -1);
  return oldMigration.slice(start, end + "END;".length);
}

function fixture(withLegacyGuard = true) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE student_profiles (id TEXT PRIMARY KEY, status TEXT);
CREATE TABLE pinoria_selfs (id TEXT PRIMARY KEY, status TEXT);
CREATE TABLE pinoria_character_loadouts (
  character_id TEXT PRIMARY KEY, student_profile_id TEXT, pinoria_self_id TEXT,
  version INTEGER, created_at TEXT, updated_at TEXT
);
INSERT INTO student_profiles VALUES ('learner1','ACTIVE'),('learner2','INACTIVE');
INSERT INTO pinoria_selfs VALUES ('self1','ACTIVE'),('self2','INACTIVE');
INSERT INTO pinoria_character_loadouts VALUES
  ('char-learner-active','learner1',NULL,1,'created','updated'),
  ('char-learner-inactive','learner2',NULL,1,'created','updated'),
  ('char-self-active',NULL,'self1',1,'created','updated'),
  ('char-self-inactive',NULL,'self2',1,'created','updated');`);
  for (const name of guardNames) {
    if (withLegacyGuard || !name.endsWith("_learner_guard")) db.exec(sqlForTrigger(name));
  }
  return db;
}

const advance = (db, id) => db.prepare(
  "UPDATE pinoria_character_loadouts SET version=version+1,updated_at='changed' WHERE character_id=?"
).run(id);

test("reproduces 0101 regression: active pinoria_self UPDATE fails because of legacy guard", () => {
  const db = fixture();
  assert.throws(() => advance(db, "char-self-active"), /PINORIA_WARDROBE_LEARNER_UNAVAILABLE/);
  assert.equal(db.prepare("SELECT version FROM pinoria_character_loadouts WHERE character_id='char-self-active'").get().version, 1);
  db.close();
});

test("0141 preserves both active subject types, rejects inactive subject and invalid identity", () => {
  const db = fixture();
  db.exec(repairMigration);
  assert.equal(db.prepare(
    "SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name='pinoria_character_loadout_update_learner_guard'"
  ).get().n, 0);
  for (const name of guardNames.slice(0, 2)) {
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name=?").get(name).n, 1);
  }
  advance(db, "char-self-active");
  advance(db, "char-learner-active");
  assert.throws(() => advance(db, "char-self-inactive"), /PINORIA_WARDROBE_SUBJECT_UNAVAILABLE/);
  assert.throws(() => advance(db, "char-learner-inactive"), /PINORIA_WARDROBE_SUBJECT_UNAVAILABLE/);
  assert.throws(() => db.exec(
    "UPDATE pinoria_character_loadouts SET created_at='tampered',version=version+1 WHERE character_id='char-learner-active'"
  ), /PINORIA_WARDROBE_LOADOUT_IMMUTABLE_IDENTITY/);
  db.close();
});

test("0141 is idempotent on Production-like DB where legacy trigger is already absent", () => {
  const db = fixture(false);
  db.exec(repairMigration);
  db.exec(repairMigration);
  advance(db, "char-self-active");
  assert.equal(db.prepare("SELECT version FROM pinoria_character_loadouts WHERE character_id='char-self-active'").get().version, 2);
  db.close();
});
