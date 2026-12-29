import {wishMigrationSection} from '../ops/pap2029-wish-migration-sections.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';

// Synthetic schema-level composition onto live migrations/0189_pinoria_pls_wish_atomic_economy.sql.
// Decoupled from Draft PR #2458 (PAP-2470). Zero D1/runtime mutation.
const migration0138 = readFileSync(new URL('../migrations/0138_pinoria_quick_choice_shop.sql', import.meta.url), 'utf8');
const migration0162 = readFileSync(new URL('../migrations/0162_pinoria_self_item_ownership.sql', import.meta.url), 'utf8');
const copiesCandidate = readFileSync(new URL('../ops/pap2029-learner-wish-copies-0189-candidate.sql', import.meta.url), 'utf8');

const now = '2026-12-29T12:00:00Z';
const uuid = n => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const txn = (db, fn) => { db.exec('BEGIN IMMEDIATE'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
const countRows = (db, table) => db.prepare(`SELECT count(*) n FROM ${table}`).get().n;

function setup0189(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE pinoria_wearable_items(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE pinoria_wearable_variants(id TEXT PRIMARY KEY,wearable_id TEXT,status TEXT);
    CREATE TABLE access_users(id TEXT PRIMARY KEY);
    CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,checked_out_at TEXT);
    CREATE TABLE command_receipts(command_scope TEXT,subject_id TEXT,result_json TEXT);
    CREATE TABLE pinoria_student_wearable_variants(student_profile_id TEXT,variant_id TEXT);
    CREATE TABLE pinoria_manual_wearable_variant_grants(student_profile_id TEXT,variant_id TEXT);
    CREATE TABLE pinoria_wearable_variant_revocations(student_profile_id TEXT,variant_id TEXT);`);
  db.exec(migration0138);
  db.exec(`INSERT INTO pinoria_wearable_items VALUES('w1','ACTIVE');
    INSERT INTO pinoria_wearable_variants VALUES('v1','w1','ACTIVE');
    INSERT INTO access_users VALUES('staff');
    INSERT INTO student_profiles VALUES('learner','ACTIVE');
    INSERT INTO student_visits VALUES('visit','learner',NULL);
    INSERT INTO command_receipts VALUES('pinoria.pls.toppi_practice.v1','learner','{"amount":200}');
    ALTER TABLE student_visits ADD COLUMN center_id TEXT;
    ALTER TABLE student_visits ADD COLUMN checked_in_at TEXT;
    UPDATE student_visits SET center_id='C',checked_in_at='now';
    CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT);
    CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT,version INTEGER,updated_at TEXT);
    CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
    CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,revision INTEGER,status TEXT,item_type TEXT);
    CREATE TABLE pinoria_item_revisions(item_id TEXT,revision INTEGER,PRIMARY KEY(item_id,revision));
    CREATE TABLE pinoria_self_loadout_slots(self_id TEXT,item_id TEXT);
    CREATE TABLE pinoria_self_active_sets(self_id TEXT,members_json TEXT);
    INSERT INTO centers VALUES('C','active');
    INSERT INTO person_student_profile_links VALUES('learner','person');
    INSERT INTO pinoria_selfs VALUES('self','person','ACTIVE',1,'now');
    INSERT INTO student_center_affiliations VALUES('learner','C');
    INSERT INTO pinoria_items VALUES('item',1,'PUBLISHED','WEARABLE');
    INSERT INTO pinoria_item_revisions VALUES('item',1);`);
  db.exec(migration0162.replaceAll("'BO_MANUAL','STARTER_SET','SYSTEM'", "'BO_MANUAL','STARTER_SET','SYSTEM','WISH_DRAW'"));
  db.exec(wishMigrationSection('pap2029-pls-balance-candidate.sql'));
  db.exec(wishMigrationSection('pap2029-wish-version-pity-candidate.sql'));
  db.exec(wishMigrationSection('pap2029-wish-settlement-candidate.sql'));
  db.exec(wishMigrationSection('pap2029-wish-reversal-candidate.sql'));
  db.exec(`INSERT INTO pinoria_pls_wish_policy_revisions VALUES('P','C',1,'Policy',10,'{}','staff','now');
    INSERT INTO pinoria_pls_wish_active_policy VALUES('C','P',1,1);
    INSERT INTO pinoria_pls_wish_banner_revisions VALUES('B','banner',NULL,'F',1,'Banner','2026-12-01','2027-01-01','[{"itemId":"item","revision":1,"rarity":3}]','staff','now');
    INSERT INTO pinoria_pls_wish_active_banner VALUES('banner','B',1,1);`);
  return db;
}

function drawBatch(db, {debitId, count, balanceBefore, selfVersion, pityRevision, pityStart, grantEventId, hashFill, omitOrdinal}) {
  const balanceAfter = balanceBefore - 10 * count;
  db.prepare("INSERT INTO pinoria_wish_pls_debits VALUES(?,'learner','staff',10,?,?,?,?)")
    .run(debitId, count, hashFill.repeat(64), ('f' + hashFill).slice(0, 1).repeat(64), now);
  db.prepare("INSERT INTO pinoria_pls_wish_settlements VALUES(?,'learner','self','C','F','P','B',?,?,?,?,?,'visit')")
    .run(debitId, selfVersion, pityRevision, balanceBefore, balanceAfter, now);
  if (grantEventId) {
    db.prepare("INSERT INTO pinoria_self_item_ownership VALUES('self','item','ACTIVE',1,'WISH_DRAW','staff','wish',?,NULL,?)")
      .run(now, now);
    db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,'self','item',1,'GRANT','WISH_DRAW','staff','wish',?,?)")
      .run(grantEventId, debitId, now);
  }
  for (let i = 1; i <= count; i++) {
    if (i === omitOrdinal) continue;
    const isNew = Boolean(grantEventId) && i === 1;
    const b = pityStart + i - 1;
    db.prepare("INSERT INTO pinoria_pls_wish_outcomes VALUES(?,?,'item',1,3,?,?,?, ?,0,?, ?,0)")
      .run(debitId, i, isNew ? 0 : 1, isNew ? grantEventId : null, b, b, b + 1, b + 1);
  }
  db.prepare("UPDATE pinoria_selfs SET version=? WHERE id='self' AND version=?").run(selfVersion + 1, selfVersion);
  db.prepare("INSERT INTO pinoria_pls_wish_pity_transitions VALUES('learner','C','F',?,?,'DRAW',?,?,0,?,?,0)")
    .run(pityRevision + 1, debitId, pityStart, pityStart, pityStart + count, pityStart + count);
  db.prepare("INSERT INTO pinoria_pls_wish_settlement_commits VALUES(?)").run(debitId);
}

function reverseBatch(db, {debitId, selfVersion, pityRevision, pityAfter, pityBefore, revokeEventId, hashFill}) {
  db.prepare("INSERT INTO pinoria_pls_wish_reversals VALUES(?,?,?,'staff','reason',?,?,?)")
    .run(debitId, selfVersion, pityRevision, hashFill.repeat(64), hashFill.repeat(64), now);
  if (revokeEventId) {
    db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=2,revoked_at=?,last_reason='reason',updated_at=? WHERE self_id='self' AND item_id='item' AND revision=1")
      .run(now, now);
    db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,'self','item',2,'REVOKE','WISH_DRAW','staff','reason',?,?)")
      .run(revokeEventId, `reverse:${debitId}`, now);
  }
  db.prepare("INSERT INTO pinoria_wish_pls_refunds VALUES(?,'staff','reason',?,?,?)")
    .run(debitId, hashFill.repeat(64), hashFill.repeat(64), now);
  db.prepare("UPDATE pinoria_selfs SET version=? WHERE id='self' AND version=?").run(selfVersion + 1, selfVersion);
  db.prepare("INSERT INTO pinoria_pls_wish_pity_transitions VALUES('learner','C','F',?,?,'REVERSE',?,?,0,?,?,0)")
    .run(pityRevision + 1, debitId, pityAfter, pityAfter, pityBefore, pityBefore);
  db.prepare("INSERT INTO pinoria_pls_wish_reversal_commits VALUES(?)").run(debitId);
}

const copiesFor = (db, debitId) =>
  db.prepare('SELECT ordinal, item_id, item_revision, self_id, duplicate, status FROM pinoria_wish_copies WHERE debit_id=? ORDER BY ordinal').all(debitId);

test('historical 0189 draw is not backfilled and manual backfill fails', t => {
  const db = setup0189(t);
  txn(db, () => drawBatch(db, {debitId: 'old', count: 2, balanceBefore: 200, selfVersion: 1, pityRevision: 0, pityStart: 0, grantEventId: uuid(1), hashFill: '1'}));
  db.exec(copiesCandidate);

  assert.deepEqual(copiesFor(db, 'old'), []);
  assert.throws(() => db.exec("INSERT INTO pinoria_wish_copy_sources VALUES('old')"), /WISH_COPY_HISTORY/);
});

test('new 10-draw on 0189 creates 10 ordered AVAILABLE copies while keeping 1 ownership entitlement', t => {
  const db = setup0189(t);
  db.exec(copiesCandidate);
  txn(db, () => drawBatch(db, {debitId: 'd10', count: 10, balanceBefore: 200, selfVersion: 1, pityRevision: 0, pityStart: 0, grantEventId: uuid(1), hashFill: 'a'}));

  const copies = copiesFor(db, 'd10');
  assert.equal(copies.length, 10);
  assert.deepEqual(copies.map(c => c.ordinal), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(copies.map(c => c.duplicate), [0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(copies.map(c => c.status), Array(10).fill('AVAILABLE'));
  assert.equal(countRows(db, 'pinoria_self_item_ownership'), 1);
  assert.equal(db.prepare('SELECT balance FROM pinoria_pls_balances').get().balance, 100);
});

test('reversal before any consumption succeeds atomically and marks all 10 copies REVERSED', t => {
  const db = setup0189(t);
  db.exec(copiesCandidate);
  txn(db, () => drawBatch(db, {debitId: 'd10', count: 10, balanceBefore: 200, selfVersion: 1, pityRevision: 0, pityStart: 0, grantEventId: uuid(1), hashFill: 'a'}));
  txn(db, () => reverseBatch(db, {debitId: 'd10', selfVersion: 2, pityRevision: 1, pityAfter: 10, pityBefore: 0, revokeEventId: uuid(2), hashFill: 'b'}));

  assert.deepEqual(copiesFor(db, 'd10').map(c => c.status), Array(10).fill('REVERSED'));
  assert.equal(db.prepare('SELECT balance FROM pinoria_pls_balances').get().balance, 200);
  assert.equal(db.prepare('SELECT status FROM pinoria_self_item_ownership').get().status, 'REVOKED');
  assert.throws(() => db.exec("INSERT INTO pinoria_wish_copy_uses VALUES('d10', 2, 1, 'self', 'use-after-rev')"), /WISH_COPY_UNAVAILABLE/);
});

test('consumption enforces owner/ordinal/revision/immutability and blocks reversal with WISH_COPY_CONSUMED', t => {
  const db = setup0189(t);
  db.exec(copiesCandidate);
  txn(db, () => drawBatch(db, {debitId: 'd10', count: 10, balanceBefore: 200, selfVersion: 1, pityRevision: 0, pityStart: 0, grantEventId: uuid(1), hashFill: 'a'}));

  // Wrong owner or wrong revision rejected.
  assert.throws(() => db.exec("INSERT INTO pinoria_wish_copy_uses VALUES('d10', 2, 1, 'other', 'use-bad-owner')"), /WISH_COPY_UNAVAILABLE/);
  assert.throws(() => db.exec("INSERT INTO pinoria_wish_copy_uses VALUES('d10', 2, 2, 'self', 'use-bad-rev')"), /WISH_COPY_UNAVAILABLE/);

  // Valid consumption of duplicate ordinal 2.
  db.exec("INSERT INTO pinoria_wish_copy_uses VALUES('d10', 2, 1, 'self', 'use-2')");
  assert.throws(() => db.exec("INSERT INTO pinoria_wish_copy_uses VALUES('d10', 2, 1, 'self', 'use-dup')"), /WISH_COPY_UNAVAILABLE/);
  assert.throws(() => db.exec("INSERT INTO pinoria_wish_copy_uses VALUES('d10', 3, 1, 'self', 'use-2')"), /WISH_COPY_UNAVAILABLE/);
  assert.throws(() => db.exec("UPDATE pinoria_wish_copy_uses SET use_id='tampered'"), /WISH_COPY_IMMUTABLE/);
  assert.throws(() => db.exec("DELETE FROM pinoria_wish_copy_uses"), /WISH_COPY_IMMUTABLE/);
  assert.throws(() => db.exec("DELETE FROM pinoria_wish_copy_sources"), /WISH_COPY_IMMUTABLE/);

  const copies = copiesFor(db, 'd10');
  assert.equal(copies[1].status, 'CONSUMED');
  assert.equal(copies.filter(c => c.status === 'AVAILABLE').length, 9);

  // Founder-approved rule (2026-12-29): reversal must abort and roll back completely.
  assert.throws(
    () => txn(db, () => reverseBatch(db, {debitId: 'd10', selfVersion: 2, pityRevision: 1, pityAfter: 10, pityBefore: 0, revokeEventId: uuid(2), hashFill: 'b'})),
    /WISH_COPY_CONSUMED/
  );
  assert.equal(db.prepare('SELECT balance FROM pinoria_pls_balances').get().balance, 100);
  assert.equal(db.prepare('SELECT version FROM pinoria_selfs').get().version, 2);
  assert.equal(db.prepare('SELECT status FROM pinoria_self_item_ownership').get().status, 'ACTIVE');
  assert.equal(countRows(db, 'pinoria_wish_pls_refunds'), 0);
  assert.equal(countRows(db, 'pinoria_pls_wish_reversals'), 0);
  assert.equal(countRows(db, 'pinoria_pls_wish_reversal_commits'), 0);
});

test('incomplete outcome batch aborts commit and leaves zero copy rows after rollback', t => {
  const db = setup0189(t);
  db.exec(copiesCandidate);
  assert.throws(
    () => txn(db, () => drawBatch(db, {debitId: 'd3', count: 3, balanceBefore: 200, selfVersion: 1, pityRevision: 0, pityStart: 0, grantEventId: uuid(1), hashFill: 'c', omitOrdinal: 3})),
    /WISH_COMMIT_INCOMPLETE|WISH_COPY_COUNT/
  );
  assert.equal(countRows(db, 'pinoria_wish_copy_sources'), 0);
  assert.deepEqual(copiesFor(db, 'd3'), []);
  assert.equal(db.prepare('SELECT balance FROM pinoria_pls_balances').get().balance, 200);
});
