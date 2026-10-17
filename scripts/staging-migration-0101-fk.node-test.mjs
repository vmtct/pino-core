import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../migrations/0101_pinoria_starter_onboarding.sql', import.meta.url), 'utf8');
const seed = (withChild) => {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE pinoria_characters(id INTEGER PRIMARY KEY, student_profile_id TEXT NOT NULL);
    CREATE TABLE pinoria_character_loadouts(character_id INTEGER REFERENCES pinoria_characters(id) ON DELETE RESTRICT);
    INSERT INTO pinoria_characters VALUES(1,'learner');`);
  if (withChild) db.exec('INSERT INTO pinoria_character_loadouts VALUES(1)');
  return db;
};
const rebuild = `BEGIN; PRAGMA foreign_keys=OFF;
  CREATE TABLE pinoria_characters_v0100(id INTEGER PRIMARY KEY, student_profile_id TEXT);
  INSERT INTO pinoria_characters_v0100 SELECT * FROM pinoria_characters;
  DROP TABLE pinoria_characters;
  ALTER TABLE pinoria_characters_v0100 RENAME TO pinoria_characters;
  COMMIT;`;

test('empty child allows rebuild even with FK enforcement', () => {
  const db = seed(false);
  db.exec(rebuild);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
test('populated child rejects transactional rebuild and rolls back safely', () => {
  const db = seed(true);
  assert.throws(() => db.exec(rebuild), /FOREIGN KEY constraint failed/);
  db.exec('ROLLBACK');
  assert.equal(db.prepare('SELECT count(*) AS n FROM pinoria_characters').get().n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
test('0101 must back up and detach referenced child before parent rebuild', () => {
  const save = migration.indexOf('CREATE TEMP TABLE pap722_saved_loadouts AS SELECT * FROM pinoria_character_loadouts;');
  const childDrop = migration.indexOf('DROP TABLE pinoria_character_loadouts;', save);
  const parentDrop = migration.indexOf('DROP TABLE pinoria_characters;', childDrop);
  const restore = migration.indexOf('FROM pap722_saved_loadouts l');
  const cleanup = migration.indexOf('DROP TABLE pap722_saved_loadouts;', restore);
  const rename = migration.indexOf('ALTER TABLE pinoria_character_loadouts_v0100 RENAME TO pinoria_character_loadouts;', cleanup);
  assert.ok(save >= 0 && save < childDrop && childDrop < parentDrop && parentDrop < restore && restore < cleanup && cleanup < rename, 'dependency-first backup, drop, restore and cleanup order must remain intact');
});

test('renaming a referenced parent silently redirects child FK to archive, so FK check alone is insufficient', () => {
  const db = seed(true);
  db.exec(`BEGIN;
    ALTER TABLE pinoria_characters RENAME TO pinoria_characters_old;
    CREATE TABLE pinoria_characters(id INTEGER PRIMARY KEY, student_profile_id TEXT);
    INSERT INTO pinoria_characters SELECT * FROM pinoria_characters_old;
    COMMIT;`);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA foreign_key_list(pinoria_character_loadouts)').all()[0].table, 'pinoria_characters_old');
  assert.notEqual(db.prepare('PRAGMA foreign_key_list(pinoria_character_loadouts)').all()[0].table, 'pinoria_characters');
});

test('dependency-first rebuild preserves populated child data and correct FK target', () => {
  const db = seed(true);
  db.exec(`BEGIN;
    CREATE TABLE saved_loadouts AS SELECT * FROM pinoria_character_loadouts;
    DROP TABLE pinoria_character_loadouts;
    CREATE TABLE pinoria_characters_next(id INTEGER PRIMARY KEY, student_profile_id TEXT);
    INSERT INTO pinoria_characters_next SELECT * FROM pinoria_characters;
    DROP TABLE pinoria_characters;
    ALTER TABLE pinoria_characters_next RENAME TO pinoria_characters;
    CREATE TABLE pinoria_character_loadouts(character_id INTEGER REFERENCES pinoria_characters(id) ON DELETE RESTRICT);
    INSERT INTO pinoria_character_loadouts SELECT * FROM saved_loadouts;
    DROP TABLE saved_loadouts;
    COMMIT;`);
  assert.equal(db.prepare('SELECT count(*) AS n FROM pinoria_character_loadouts').get().n, 1);
  assert.equal(db.prepare('PRAGMA foreign_key_list(pinoria_character_loadouts)').get().table, 'pinoria_characters');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
