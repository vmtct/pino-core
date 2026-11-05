// PAP-1484 / PAP-1499 / PAP-1097: persistence-only S6 rehearsal, native SQLite.
// Synthetic populated local database; NOT an actual Staging clone or API E2E.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { PinoriaSelfLoadoutService } from "../src/modules/pinoria/application/pinoria-self-loadout-service.ts";
import { PinoriaSelfItemOwnershipCommandService } from "../src/modules/pinoria/application/pinoria-self-item-ownership-command-service.ts";

const migration162 = readFileSync(new URL("../migrations/0162_pinoria_self_item_ownership.sql", import.meta.url), "utf8");
const migration163 = readFileSync(new URL("../migrations/0164_pinoria_self_item_loadout.sql", import.meta.url), "utf8");
const id = n => "019a0000-0000-7000-8000-" + String(n).padStart(12, "0");
const now = "2026-11-02T12:00:00.000Z";
const context = { requestId: "pap1360-test-request", environment: "staging" };
const evidence = (key, fingerprint = key) => ({
  idempotencyKeyHash: String(key).padStart(64, "0"),
  requestFingerprint: String(fingerprint).padStart(64, "1"),
});
function slots(overrides = {}) {
  return { AURA_GROUND: null, AURA_BACK: null, BACK: null, OUTFIT: null, HAIR: null, FACE: null, HEADWEAR: null, PATH_MARK: null, ...overrides };
}
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON",
    "CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT)",
    "CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT,version INTEGER,updated_at TEXT)",
    "CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,item_key TEXT,display_name TEXT,item_type TEXT,slot TEXT,status TEXT,asset_key TEXT,asset_mime_type TEXT,asset_byte_size INTEGER,asset_sha256 TEXT,position_x REAL,position_y REAL,scale REAL,rotation_degrees REAL,revision INTEGER,created_by_user_id TEXT,created_at TEXT,updated_at TEXT,published_at TEXT,unpublished_at TEXT,variant_of_item_id TEXT,starter_eligible INTEGER,published_membership_revision INTEGER)",
    "CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT)",
    "CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT)",
    "CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT)",
    "CREATE TABLE person_staff_member_links(staff_member_id TEXT,person_id TEXT)",
    "CREATE TABLE workforce_staff_members(id TEXT,status TEXT)",
    "CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_id TEXT,scope_type TEXT,status TEXT,effective_from TEXT,effective_until TEXT)",
    "CREATE TABLE access_roles(id TEXT,status TEXT)",
    "CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER)",
  ].join(";") + ";");
  db.prepare("INSERT INTO access_users(id,status) VALUES(?,'active')").run(id(1));
  db.prepare("INSERT INTO pinoria_selfs VALUES(?,?,'ACTIVE',1,?)").run(id(2), id(12), now);
  db.prepare("INSERT INTO centers VALUES(?,'active')").run(id(10));
  db.prepare("INSERT INTO person_student_profile_links VALUES(?,?)").run(id(11), id(12));
  db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(id(11), id(10));
  db.exec("DROP TABLE pinoria_items");
  for (const name of ["0148_pinoria_items_v1.sql", "0154_pinoria_item_variant_relation.sql", "0155_pinoria_set_item_and_members.sql"]) {
    db.exec("BEGIN IMMEDIATE");
    try { db.exec(readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8")); db.exec("COMMIT"); }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  db.exec(migration162);
  db.exec(migration163);
  const seedItem = (n, slot, status = "PUBLISHED") => db.prepare(
    "INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at,unpublished_at,variant_of_item_id,starter_eligible,published_membership_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).run(id(n), "item-" + n, "Fixture " + slot, "WEARABLE", slot, status, "pinoria/item/uploads/" + n + ".png", "image/png", 100, "a".repeat(64), 0.2, 0.3, 1.25, 0, 1, id(1), now, now, status === "PUBLISHED" ? now : null, status === "PUBLISHED" ? null : now, null, 0, null);
  seedItem(4, "HAIR");
  seedItem(5, "FACE");
  seedItem(6, "OUTFIT");
  seedItem(7, "HAIR", "PUBLISHED");
  const own = n => db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,revoked_at,updated_at) VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'fixture',?,NULL,?)").run(id(2), id(n), id(1), now, now);
  own(4); own(5); own(6); own(7); db.prepare("UPDATE pinoria_items SET status=\u0027UNPUBLISHED\u0027,published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(7));
  const wrapper = {
    prepare(sql) {
      const make = (params = []) => ({
        bind(...args) { return make(args); },
        async first() { return db.prepare(sql).get(...params) ?? null; },
        async all() { return { results: db.prepare(sql).all(...params) }; },
        async run() { return db.prepare(sql).run(...params); },
      });
      return make();
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        db.exec("COMMIT");
        return results;
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    },
  };
  const loadout = new PinoriaSelfLoadoutService(wrapper, () => new Date(now));
  const revoke = new PinoriaSelfItemOwnershipCommandService(wrapper, () => new Date(now));
  const save = (items, expectedVersion = 0, ev = evidence("1")) => loadout.save({
    context, actorId: id(1), centerId: id(10), selfId: id(2),
    expectedVersion, itemIdsBySlot: items, reason: "PAP-1354 integration test", evidence: ev,
  });
  const revokeItem = (item, expectedSelfVersion = 1, ev = evidence("9")) => revoke.execute({
    context, actorId: id(1), centerId: id(10), selfId: id(2), itemId: id(item),
    mode: "REVOKE", expectedSelfVersion, reason: "PAP-1354 atomic equipped revoke", evidence: ev,
  });
  return { db, loadout, save, revokeItem, wrapper };
}

const overlaySql = readFileSync(new URL('../migrations/0169_pinoria_self_active_set_overlay.sql', import.meta.url), 'utf8');
const readState = db => db.prepare('SELECT * FROM pinoria_self_active_sets WHERE self_id=?').get(id(2));
function setup({ owned = true } = {}) {
  const f = fixture(), { db } = f;
  // Real S2 immutable revision/member ledger, not an invented SET schema.
  for (const n of [4, 5, 6]) db.prepare("INSERT INTO pinoria_item_revisions VALUES(?,?,1,'CREATED','{}',?,'fixture',?)")
    .run(id(300 + n), id(n), id(1), now);
  db.prepare(`INSERT INTO pinoria_items(id,item_key,display_name,item_type,status,position_x,position_y,scale,revision,created_by_user_id,created_at,updated_at)
    VALUES(?,'set-fixture','Set fixture','SET','DRAFT',0,0,1,1,?,?,?)`).run(id(30), id(1), now, now);
  db.prepare("INSERT INTO pinoria_item_revisions VALUES(?,?,1,'CREATED','{}',?,'fixture',?)").run(id(330), id(30), id(1), now);
  for (const [ordinal, n] of [[1, 4], [2, 5], [3, 6]]) db.prepare('INSERT INTO pinoria_item_set_members VALUES(?,1,?,?)').run(id(30), ordinal, id(n));
  db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,published_membership_revision=1,starter_eligible=1 WHERE id=?").run(now, id(30));
  if (!owned) db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=? WHERE item_id IN (?,?)").run(now, id(4), id(5));
  const historical = digest(db);
  db.exec(overlaySql);
  assert.deepEqual(digest(db), historical); // The migration must not touch populated S2/S4/S5 state.
  db.prepare('INSERT INTO pinoria_self_active_sets(self_id,updated_at,updated_by_user_id) VALUES(?,?,?)').run(id(2), now, id(1));
  return f;
}
function digest(db) {
  return Object.fromEntries(['pinoria_items','pinoria_item_revisions','pinoria_item_set_members','pinoria_selfs',
    'pinoria_self_item_ownership','pinoria_self_item_ownership_events','pinoria_self_item_command_receipts',
    'pinoria_self_loadouts','pinoria_self_loadout_slots','pinoria_self_loadout_events','audit_events']
    .map(table => [table, JSON.stringify(db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all())]));
}
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
// Storage protocol rehearsal ONLY. These helpers are not application commands or ACL.
function prepareCommand(db, n, { clear = false, expected = readState(db).version, snapshot, setId = id(30), selfVersion = 1, audit = true } = {}) {
  const scope = clear ? 'CLEAR_SET' : 'APPLY_SET';
  const members = clear ? '[]' : snapshot ?? db.prepare('SELECT members_json FROM pinoria_self_eligible_set_snapshots WHERE self_id=? AND set_item_id=?').get(id(2), setId)?.members_json ?? '[]';
  if (audit) db.prepare(`INSERT INTO audit_events VALUES(?,?,?,'user',?,?, 'pinoria_self',?,'succeeded','staging',?,1)`)
    .run(id(2000 + n), now, 'request-' + n, id(1), 'PINORIA_SELF_' + scope, id(2), JSON.stringify({ expectedVersion: expected, setItemId: clear ? null : setId }));
  db.prepare(`INSERT INTO pinoria_self_set_command_receipts(id,self_id,command_scope,idempotency_key_hash,request_fingerprint,
    expected_version,expected_self_version,set_item_id,membership_revision,members_json,result_json,actor_user_id,reason,request_id,audit_event_id,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id(1000 + n), id(2), scope, n.toString(16).padStart(64, '0'), n.toString(16).padStart(64, '1'),
    expected, selfVersion, clear ? null : setId, clear ? null : 1, members, JSON.stringify({ version: expected + 1 }), id(1), 'S6 storage rehearsal', 'request-' + n, id(2000 + n), now);
  return { receiptId: id(1000 + n), setId: clear ? null : setId, revision: clear ? null : 1, members };
}
function advance(db, c) {
  db.prepare('UPDATE pinoria_self_active_sets SET version=version+1,set_item_id=?,membership_revision=?,members_json=?,last_receipt_id=?,updated_at=?,updated_by_user_id=? WHERE self_id=?')
    .run(c.setId, c.revision, c.members, c.receiptId, now, id(1), id(2));
  return readState(db);
}
const command = (db, n, options) => transaction(db, () => advance(db, prepareCommand(db, n, options)));

describe('PAP-1484 S6 persistence foundation (application/transport NOT_IMPLEMENTED)', () => {
  it('applies one owned canonical SET, snapshots member revisions/provenance, preserves all base slots and ownership', async () => {
    const { db, save } = setup();
    try {
      await save(slots({ HAIR: id(4), FACE: id(5), OUTFIT: id(6) }));
      const before = digest(db);
      const state = command(db, 1);
      assert.equal(state.version, 1);
      assert.equal(state.set_item_id, id(30));
      assert.deepEqual(JSON.parse(state.members_json).map(m => [m.itemId, m.itemRevision, m.ownershipRevision, m.provenance]),
        [4, 5, 6].map(n => [id(n), 1, 1, 'BO_MANUAL']));
      const after = digest(db);
      for (const table of Object.keys(before).filter(t => t !== 'audit_events')) assert.equal(after[table], before[table], table);
      assert.equal(db.prepare('SELECT count(*) n FROM pinoria_self_set_events').get().n, 1);
      assert.equal(db.prepare('SELECT count(*) n FROM pinoria_self_item_ownership WHERE item_id=?').get(id(30)).n, 0);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally { db.close(); }
  });
  it('SaveSlots retains Set and ClearSet reveals exactly the saved underlay', async () => {
    const { db, save, loadout } = setup();
    try {
      command(db, 2);
      const applied = readState(db);
      await save(slots({ HAIR: id(4), FACE: id(5), OUTFIT: id(6) }));
      assert.deepEqual(readState(db), applied);
      const saved = await loadout.read(id(2), id(10));
      command(db, 3, { clear: true });
      assert.equal(readState(db).set_item_id, null);
      assert.deepEqual(await loadout.read(id(2), id(10)), saved);
      const history = db.prepare('SELECT * FROM pinoria_self_set_events WHERE version=2').get();
      assert.equal(history.before_set_item_id, id(30));
      assert.equal(history.before_members_json, applied.members_json);
    } finally { db.close(); }
  });
  it('rejects incomplete active ownership without granting or leaving receipts/audit', () => {
    const { db } = setup({ owned: false });
    try {
      const before = digest(db);
      assert.throws(() => command(db, 4), /PINORIA_SELF_SET_INELIGIBLE/);
      assert.deepEqual(digest(db), before);
      assert.equal(db.prepare('SELECT count(*) n FROM pinoria_self_set_command_receipts').get().n, 0);
    } finally { db.close(); }
  });
  it('rejects stale Set/Self CAS, wrong type, unpublished Set, forged and empty snapshots', () => {
    const { db } = setup();
    try {
      assert.throws(() => command(db, 5, { expected: 1 }), /VERSION_CONFLICT/);
      assert.throws(() => command(db, 6, { selfVersion: 2 }), /VERSION_CONFLICT/);
      assert.throws(() => command(db, 7, { setId: id(4) }), /INELIGIBLE/);
      assert.throws(() => command(db, 8, { snapshot: '[]' }), /INELIGIBLE/);
      const snapshot = JSON.parse(db.prepare('SELECT members_json FROM pinoria_self_eligible_set_snapshots').get().members_json);
      snapshot[0].ownershipRevision = 999;
      assert.throws(() => command(db, 9, { snapshot: JSON.stringify(snapshot) }), /INELIGIBLE/);
      db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now, id(30));
      assert.throws(() => command(db, 10), /INELIGIBLE/);
      assert.equal(readState(db).version, 0);
    } finally { db.close(); }
  });
  it('checks receipt eligibility again at write and rolls back the whole transaction', () => {
    const { db } = setup();
    try {
      assert.throws(() => transaction(db, () => {
        const c = prepareCommand(db, 11);
        db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=? WHERE item_id=?").run(now, id(4));
        advance(db, c);
      }), /INELIGIBLE/);
      assert.equal(readState(db).version, 0);
      assert.equal(db.prepare('SELECT status FROM pinoria_self_item_ownership WHERE item_id=?').get(id(4)).status, 'ACTIVE');
      assert.equal(db.prepare('SELECT count(*) n FROM pinoria_self_set_command_receipts').get().n, 0);
    } finally { db.close(); }
  });
  it('makes receipts/history immutable and an old receipt cannot advance state twice', () => {
    const { db } = setup();
    try {
      const state = command(db, 12);
      assert.throws(() => advance(db, { receiptId: state.last_receipt_id, setId: state.set_item_id, revision: 1, members: state.members_json }), /VERSION_CONFLICT/);
      for (const table of ['pinoria_self_set_events', 'pinoria_self_set_command_receipts']) {
        assert.throws(() => db.exec('DELETE FROM ' + table), /IMMUTABLE/);
        assert.throws(() => db.exec('UPDATE ' + table + ' SET self_id=self_id'), /IMMUTABLE/);
      }
      assert.throws(() => db.exec('DELETE FROM pinoria_self_active_sets'), /IMMUTABLE/);
      assert.throws(() => command(db, 12), /UNIQUE constraint/);
      assert.equal(readState(db).version, 1);
    } finally { db.close(); }
  });
  it('requires matching canonical audit and prevents direct active-state initialization', () => {
    const { db } = setup();
    try {
      assert.throws(() => command(db, 13, { audit: false }), /AUDIT_REQUIRED/);
      assert.throws(() => db.prepare('INSERT INTO pinoria_self_active_sets(self_id,version,set_item_id,membership_revision,members_json,updated_at,updated_by_user_id) VALUES(?,1,?,1,?, ?,?)')
        .run(id(2), id(30), '[]', now, id(1)), /INITIAL_STATE/);
    } finally { db.close(); }
  });
  it('fails closed on S4 revoke of an overlay member and rolls back S4 slot/Self/receipt/audit', async () => {
    const { db, save, revokeItem } = setup();
    try {
      await save(slots({ HAIR: id(4), FACE: id(5), OUTFIT: id(6) }));
      command(db, 14);
      const before = digest(db), state = readState(db);
      await assert.rejects(revokeItem(4), /PINORIA_SELF_SET_MEMBER_REVOKE_REQUIRES_ATOMIC_CLEAR/);
      assert.deepEqual(digest(db), before);
      assert.deepEqual(readState(db), state);
      // Persistence supports an atomic clear+S4 revoke; application orchestration is NOT implemented.
      command(db, 15, { clear: true });
      const revoked = await revokeItem(4);
      assert.equal(revoked.status, 'REVOKED');
      assert.deepEqual(revoked.unequippedSlots, ['HAIR']);
      assert.equal(readState(db).set_item_id, null);
    } finally { db.close(); }
  });
  it('retains historical snapshot when Set is unpublished and guards snapshotted member revoke', () => {
    const { db } = setup();
    try {
      command(db, 16);
      const state = readState(db);
      db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now, id(30));
      assert.deepEqual(readState(db), state);
      assert.throws(() => db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=? WHERE item_id=?").run(now, id(4)), /REQUIRES_ATOMIC_CLEAR/);
      command(db, 17, { clear: true });
      assert.equal(readState(db).set_item_id, null);
    } finally { db.close(); }
  });
  it('rolls back state/receipt/audit when immutable event append fails', () => {
    const { db } = setup();
    try {
      const before = digest(db);
      db.exec("CREATE TRIGGER inject_event_failure BEFORE INSERT ON pinoria_self_set_events BEGIN SELECT RAISE(ABORT,'INJECT_EVENT_FAILURE'); END;");
      assert.throws(() => command(db, 18), /INJECT_EVENT_FAILURE/);
      assert.equal(readState(db).version, 0);
      assert.deepEqual(digest(db), before);
      assert.equal(db.prepare('SELECT count(*) n FROM pinoria_self_set_command_receipts').get().n, 0);
    } finally { db.close(); }
  });
});
