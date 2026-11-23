// PAP-1484 / PAP-1499 / PAP-1097: S6 commands and persistence, native SQLite.
// Synthetic populated local database; NOT an actual Staging clone or API E2E.
import { prepareStarterSet } from "../src/modules/pinoria/application/pinoria-self-starter-set.ts";
import { PinoriaSelfSetService } from "../src/modules/pinoria/application/pinoria-self-set-service.ts";
import { dispatchPinoriaSelfSetTransport } from "../src/transport/bo/pinoria-self-set-transport.ts";
import { readAuthorizedSelfSetMemberMedia } from "../src/transport/bo/pinoria-self-loadout-media.ts";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { PinoriaSelfLoadoutService } from "../src/modules/pinoria/application/pinoria-self-loadout-service.ts";
import { PinoriaSelfItemOwnershipCommandService } from "../src/modules/pinoria/application/pinoria-self-item-ownership-command-service.ts";

describe('PAP-1484 Set member scoped R2 media',()=>{
  it('streams only immutable active snapshot media after Center reauthorization',async()=>{
    const bytes=Uint8Array.from([137,80,78,71,13,10,26,10,1,2,3]);
    const sha=createHash('sha256').update(bytes).digest('hex');
    const member={itemId:'019a0000-0000-7000-8000-000000000004',slot:'HAIR',assetKey:'pinoria/item/uploads/member.png',assetMimeType:'image/png',assetSha256:sha};
    let state={setItemId:'019a0000-0000-7000-8000-000000000030',version:1,members:[member]};
    let authorized=0,requested=0;
    const auth=async()=>{authorized++;};
    const bucket={get:async key=>{requested++;assert.equal(key,member.assetKey);return {size:bytes.length,httpMetadata:{contentType:'image/png'},customMetadata:{source:'PNR-ITEM/V1',contentSha256:sha},arrayBuffer:async()=>bytes.buffer};}};
    const read=async()=>state;
    const ok=await readAuthorizedSelfSetMemberMedia(0,read,auth,bucket);
    assert.equal(ok.mimeType,'image/png');assert.equal(ok.bytesBase64,Buffer.from(bytes).toString('base64'));
    assert.equal(authorized,2);assert.equal(requested,1);
    await assert.rejects(readAuthorizedSelfSetMemberMedia(1,read,auth,bucket),e=>e.httpStatus===404);
    await assert.rejects(readAuthorizedSelfSetMemberMedia(0,read,async()=>{throw Object.assign(new Error('forbidden'),{httpStatus:403});},bucket),e=>e.httpStatus===403);
    assert.equal(requested,1);
    const wrong={get:async()=>({...await bucket.get(member.assetKey),customMetadata:{source:'UNKNOWN',contentSha256:sha}})};
    await assert.rejects(readAuthorizedSelfSetMemberMedia(0,read,auth,wrong),e=>e.httpStatus===404);
    let calls=0;
    await assert.rejects(readAuthorizedSelfSetMemberMedia(0,async()=>{calls++;return calls===1?state:{...state,version:2};},auth,bucket),e=>e.httpStatus===404);
    state={...state,setItemId:null};
    await assert.rejects(readAuthorizedSelfSetMemberMedia(0,read,auth,bucket),e=>e.httpStatus===404);
  });
});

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
function fixture({ missing = [] } = {}) {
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
  for (const n of [4,5,6,7]) if (!missing.includes(n)) own(n);
  db.prepare("UPDATE pinoria_items SET status=\u0027UNPUBLISHED\u0027,published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(7));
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
function setup({ owned = true, missing = [] } = {}) {
  const f = fixture({ missing }), { db } = f;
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

describe('PAP-1484 S6 persistence invariants', () => {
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
  it('atomically clears active Set and matching base slot on S4 revoke', async () => {
    const { db, save, revokeItem } = setup();
    try {
      await save(slots({ HAIR: id(4), FACE: id(5), OUTFIT: id(6) }));
      command(db, 14);
      const revoked = await revokeItem(4);
      assert.equal(revoked.status, 'REVOKED');
      assert.deepEqual(revoked.unequippedSlots, ['HAIR']);
      assert.equal(readState(db).set_item_id, null);
      assert.equal(db.prepare('SELECT count(*) n FROM pinoria_self_loadout_slots WHERE slot IN (\'FACE\',\'OUTFIT\')').get().n, 2);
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

function commands(f) {
  const service = new PinoriaSelfSetService(f.wrapper, () => new Date(now));
  const input = (changes = {}) => ({ context, actorId: id(1), centerId: id(10), selfId: id(2), expectedVersion: 0,
    expectedSelfVersion: 1, reason: 'PAP-1484 full command', mode: 'APPLY_SET', setItemId: id(30), evidence: evidence('31'), ...changes });
  return { service, input, apply: changes => service.execute(input(changes)) };
}

function allState(db) {
  return {...digest(db), ...Object.fromEntries(['pinoria_self_active_sets','pinoria_self_set_events',
    'pinoria_self_set_command_receipts','pinoria_self_starter_claims']
    .map(t=>[t,JSON.stringify(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())]))};
}
describe('PAP-1484 first Starter atomic grant/apply',()=>{
  it('preserves every one of eight personal slots through Starter and ClearSet',async()=>{
    const f=setup({missing:[4,5,6]}),{service,input}=commands(f);
    try {
      const baseSlots={};
      for(const [index,slot] of Object.keys(slots()).entries()) {
        const itemId=id(60+index); baseSlots[slot]=itemId;
        f.db.prepare(`INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at)
          VALUES(?,?,'Base fixture','WEARABLE',?,'PUBLISHED',?,'image/png',100,?,0.2,0.3,1.25,0,1,?,?,?,?)`)
          .run(itemId,'base-'+index,slot,'pinoria/item/uploads/base-'+index+'.png','b'.repeat(64),id(1),now,now,now);
        f.db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,updated_at) VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'base fixture',?,?)").run(id(2),itemId,id(1),now,now);
      }
      await f.save(baseSlots); const before=await f.loadout.read(id(2),id(10));
      await service.execute(input({mode:'STARTER_SET'}));
      assert.deepEqual(await f.loadout.read(id(2),id(10)),before);
      await service.execute(input({mode:'CLEAR_SET',setItemId:undefined,expectedVersion:1,expectedSelfVersion:2,evidence:evidence('32')}));
      assert.deepEqual(await f.loadout.read(id(2),id(10)),before);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_loadout_slots').get().n,8);
    }finally{f.db.close();}
  });
  for(const invalid of ['unpublished','not-starter','wrong-type','stale-self','stale-set']) it('rejects '+invalid+' before any Starter write',async()=>{
    const f=setup({missing:[4,5,6]}),{service,input}=commands(f);
    try{
      if(invalid==='unpublished')f.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(30));
      if(invalid==='not-starter')f.db.prepare('UPDATE pinoria_items SET starter_eligible=0 WHERE id=?').run(id(30));
      const before=allState(f.db);
      await assert.rejects(service.execute(input({mode:'STARTER_SET',...(invalid==='wrong-type'?{setItemId:id(4)}:{}),
        ...(invalid==='stale-self'?{expectedSelfVersion:2}:{}),...(invalid==='stale-set'?{expectedVersion:1}:{})})),e=>e.httpStatus===409);
      assert.deepEqual(allState(f.db),before);
    }finally{f.db.close();}
  });
  it('rechecks required complete membership in SQL after grant writes',async()=>{
    const f=setup({missing:[4,5,6]}),{service,input}=commands(f);
    try{
      // Corruption simulation only: remove one required published member inside
      // the transaction after the last grant audit, without weakening migration bytes.
      f.db.exec('DROP TRIGGER pinoria_item_set_members_no_delete');
      f.db.exec(`CREATE TRIGGER inject_incomplete_starter AFTER INSERT ON audit_events
        WHEN NEW.action='PINORIA_SELF_STARTER_SET' BEGIN
        DELETE FROM pinoria_item_set_members WHERE member_item_id='${id(5)}'; END`);
      const before=allState(f.db);
      await assert.rejects(service.execute(input({mode:'STARTER_SET'})),e=>e.httpStatus===409);
      assert.deepEqual(allState(f.db),before);
    }finally{f.db.close();}
  });
  it('parallel Starter requests serialize with one success and one 409',async()=>{
    const f=setup({missing:[4,5,6]}),{service,input}=commands(f);
    try{
      const batch=f.wrapper.batch; let tail=Promise.resolve();
      f.wrapper.batch=statements=>{const next=tail.then(()=>batch(statements));tail=next.catch(()=>{});return next;};
      const results=await Promise.allSettled([service.execute(input({mode:'STARTER_SET'})),
        service.execute(input({mode:'STARTER_SET',evidence:evidence('32')}))]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(results.find(r=>r.status==='rejected').reason.httpStatus,409);
      assert.equal(f.db.prepare('SELECT version FROM pinoria_selfs').get().version,2);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_item_ownership_events').get().n,3);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_starter_claims').get().n,1);
    }finally{f.db.close();}
  });
  for (let count=0;count<=3;count++) it('commits '+count+' missing grants, one Self CAS and one Set CAS',async()=>{
    const f=setup({missing:[4,5,6].slice(0,count)}), {service,input}=commands(f);
    try {
      let batches=0; const batch=f.wrapper.batch;
      f.wrapper.batch=async statements=>{batches++;return batch(statements);};
      const ownersBefore=f.db.prepare('SELECT * FROM pinoria_self_item_ownership').all();
      const result=await service.execute(input({mode:'STARTER_SET'}));
      assert.equal(batches,1); assert.equal(result.selfVersion,2); assert.equal(result.version,1);
      assert.equal(result.setItemId,id(30)); assert.equal(result.members.length,3);
      assert.equal(f.db.prepare('SELECT version FROM pinoria_selfs').get().version,2);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_item_ownership_events').get().n,count);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_item_command_receipts').get().n,count);
      assert.equal(f.db.prepare('SELECT count(*) n FROM audit_events').get().n,count+1);
      for (const n of [4,5,6].slice(0,count)) {
        const owner=f.db.prepare('SELECT * FROM pinoria_self_item_ownership WHERE item_id=?').get(id(n));
        assert.equal(owner.provenance,'STARTER_SET'); assert.equal(owner.revision,1);
        assert.equal(owner.first_granted_at,now);
      }
      for(const owner of ownersBefore) assert.deepEqual(f.db.prepare('SELECT * FROM pinoria_self_item_ownership WHERE item_id=?').get(owner.item_id),owner);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_item_ownership WHERE item_id=?').get(id(30)).n,0);
      assert.equal(f.db.prepare('SELECT members_json FROM pinoria_self_eligible_set_snapshots WHERE self_id=? AND set_item_id=?').get(id(2),id(30)).members_json,readState(f.db).members_json);
      assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
      assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      const committed=allState(f.db);
      assert.deepEqual(await service.execute(input({mode:'STARTER_SET'})),result);
      assert.deepEqual(allState(f.db),committed); assert.equal(batches,1);
    } finally {f.db.close();}
  });
  it('regrants revoked members with monotonic revision and original first_granted_at',async()=>{
    const f=setup({owned:false}),{service,input}=commands(f);
    try {
      const before=f.db.prepare('SELECT first_granted_at FROM pinoria_self_item_ownership WHERE item_id=?').get(id(4));
      await service.execute(input({mode:'STARTER_SET'}));
      const owner=f.db.prepare('SELECT * FROM pinoria_self_item_ownership WHERE item_id=?').get(id(4));
      assert.equal(owner.revision,3); assert.equal(owner.provenance,'STARTER_SET'); assert.equal(owner.first_granted_at,before.first_granted_at);
    }finally{f.db.close();}
  });
  it('rejects replay under another actor, fingerprint or eligible Center',async()=>{
    const f=setup({missing:[4]}),{service,input}=commands(f);
    try{
      await service.execute(input({mode:'STARTER_SET'})); const before=allState(f.db);
      f.db.prepare("INSERT INTO centers VALUES(?,'active')").run(id(20));
      f.db.prepare('INSERT INTO student_center_affiliations VALUES(?,?)').run(id(11),id(20));
      for(const change of [{actorId:id(99)},{evidence:evidence('31','abc')},{centerId:id(20)}])
        await assert.rejects(service.execute(input({mode:'STARTER_SET',...change})),e=>e.httpStatus===409);
      await assert.rejects(service.execute(input({mode:'STARTER_SET',centerId:id(99)})),e=>e.httpStatus===403);
      assert.deepEqual(allState(f.db),before);
    }finally{f.db.close();}
  });
  it('prohibits another Starter after ClearSet even with fresh CAS and another Set',async()=>{
    const f=setup(),{service,input}=commands(f);
    try{
      await service.execute(input({mode:'STARTER_SET'}));
      await service.execute(input({mode:'CLEAR_SET',setItemId:undefined,expectedVersion:1,expectedSelfVersion:2,evidence:evidence('32')}));
      // A different published eligible SET referencing the same concrete members.
      f.db.prepare(`INSERT INTO pinoria_items(id,item_key,display_name,item_type,status,position_x,position_y,scale,revision,created_by_user_id,created_at,updated_at)
        VALUES(?,'second-set','Second Set','SET','DRAFT',0,0,1,1,?,?,?)`).run(id(31),id(1),now,now);
      f.db.prepare("INSERT INTO pinoria_item_revisions VALUES(?,?,1,'CREATED','{}',?,'fixture',?)").run(id(331),id(31),id(1),now);
      for(const [ordinal,n] of [[1,4],[2,5],[3,6]])f.db.prepare('INSERT INTO pinoria_item_set_members VALUES(?,1,?,?)').run(id(31),ordinal,id(n));
      f.db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,published_membership_revision=1,starter_eligible=1 WHERE id=?").run(now,id(31));
      const before=allState(f.db);
      for(const setItemId of [id(30),id(31)])await assert.rejects(service.execute(input({mode:'STARTER_SET',setItemId,expectedVersion:2,expectedSelfVersion:2,evidence:evidence('33')})),e=>e.httpStatus===409);
      assert.deepEqual(allState(f.db),before);
      assert.throws(()=>f.db.exec('DELETE FROM pinoria_self_starter_claims'),/IMMUTABLE/);
    }finally{f.db.close();}
  });
  for(const table of ['audit_events','pinoria_self_item_ownership_events','pinoria_self_item_command_receipts',
    'pinoria_self_set_command_receipts','pinoria_self_set_events','pinoria_self_starter_claims']) {
    it('rolls back every Starter write on injected '+table+' failure',async()=>{
      const f=setup({missing:[4,5,6]}),{service,input}=commands(f);
      try{
        f.db.exec("CREATE TRIGGER inject_starter_failure BEFORE INSERT ON "+table+" BEGIN SELECT RAISE(ABORT,'INJECT_STARTER_FAILURE'); END");
        const before=allState(f.db);
        await assert.rejects(service.execute(input({mode:'STARTER_SET'})),/INJECT_STARTER_FAILURE/);
        assert.deepEqual(allState(f.db),before);
      }finally{f.db.close();}
    });
  }
  it('rolls back early grants when Set audit fails after all ownership writes',async()=>{
    const f=setup({missing:[4,5,6]}),{service,input}=commands(f);
    try{
      f.db.exec("CREATE TRIGGER fail_set_audit BEFORE INSERT ON audit_events WHEN NEW.action='PINORIA_SELF_STARTER_SET' BEGIN SELECT RAISE(ABORT,'INJECT_SET_AUDIT'); END");
      const before=allState(f.db);
      await assert.rejects(service.execute(input({mode:'STARTER_SET'})),/INJECT_SET_AUDIT/);
      assert.deepEqual(allState(f.db),before);
    }finally{f.db.close();}
  });
  for(const change of ['self','set','catalog','membership','starter','member']) it('rejects late '+change+' drift with full rollback',async()=>{
    const f=setup({missing:[4,5,6]}),{service,input}=commands(f);
    try{
      const batch=f.wrapper.batch; let before;
      f.wrapper.batch=async statements=>{
        if(change==='self')f.db.prepare('UPDATE pinoria_selfs SET version=2 WHERE id=?').run(id(2));
        if(change==='set')command(f.db,51,{clear:true});
        if(change==='catalog'||change==='member')f.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(30));
        if(change==='catalog') {
          f.db.prepare("UPDATE pinoria_items SET display_name='Changed' WHERE id=?").run(id(4));
          f.db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,unpublished_at=NULL WHERE id=?").run(now,id(30));
        }
        if(change==='starter')f.db.prepare('UPDATE pinoria_items SET starter_eligible=0 WHERE id=?').run(id(30));
        if(change==='member')f.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(4));
        if(change==='membership') {
          f.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=?,revision=2 WHERE id=?").run(now,id(30));
          f.db.prepare("INSERT INTO pinoria_item_revisions VALUES(?,?,2,'UPDATED','{}',?,'fixture',?)").run(id(430),id(30),id(1),now);
          for(const [ordinal,n] of [[1,4],[2,5],[3,6]])f.db.prepare('INSERT INTO pinoria_item_set_members VALUES(?,2,?,?)').run(id(30),ordinal,id(n));
          f.db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,unpublished_at=NULL,published_membership_revision=2 WHERE id=?").run(now,id(30));
        }
        before=allState(f.db); return batch(statements);
      };
      await assert.rejects(service.execute(input({mode:'STARTER_SET'})),e=>e.httpStatus===409);
      assert.deepEqual(allState(f.db),before);
    }finally{f.db.close();}
  });
  it('admits only one of two prepared competing Starter commands',async()=>{
    const f=setup({missing:[4,5,6]}),{service,input}=commands(f);
    try{
      const a=await service.prepare(input({mode:'STARTER_SET'}));
      const b=await service.prepare(input({mode:'STARTER_SET',evidence:evidence('32')}));
      await f.wrapper.batch(a.statements); const before=allState(f.db);
      await assert.rejects(f.wrapper.batch(b.statements));
      assert.deepEqual(allState(f.db),before);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_starter_claims').get().n,1);
    }finally{f.db.close();}
  });
});
describe('PAP-1484 real Set commands and BO transport', () => {
  it('returns Center-scoped, fully owned published Set choices without writes or media URLs', async () => {
    const f = setup(), {service} = commands(f);
    try {
      const before = digest(f.db);
      const read = await service.read(id(2),id(10));
      assert.deepEqual(read.eligibleSets, [{
        setItemId:id(30), displayName:'Set fixture', membershipRevision:1, memberCount:3,
      }]);
      assert.equal(read.starterAvailable,true);
      assert.equal('assetKey' in read.eligibleSets[0],false);
      assert.deepEqual(digest(f.db),before);
      await assert.rejects(service.read(id(2),id(99)),e=>e.httpStatus===403);
      await assert.rejects(service.read(id(99),id(10)),e=>e.httpStatus===403);
      assert.deepEqual(digest(f.db),before);
      f.db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=? WHERE self_id=? AND item_id=?")
        .run(now,id(2),id(4));
      assert.deepEqual((await service.read(id(2),id(10))).eligibleSets,[]);
    } finally { f.db.close(); }
    const g = setup();
    try {
      g.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(30));
      const {service} = commands(g);
      assert.deepEqual((await service.read(id(2),id(10))).eligibleSets,[]);
    } finally { g.db.close(); }
  });
  it('applies, replays exact receipt, rejects reuse and clears preserving personal slots', async () => {
    const f = setup(); const { service, apply, input } = commands(f);
    try {
      await f.save(slots({HAIR:id(4),FACE:id(5),OUTFIT:id(6)}));
      const before = await f.loadout.read(id(2),id(10));
      const result = await apply();
      assert.deepEqual(await apply(),result);
      await assert.rejects(apply({evidence:evidence('31','abc')}), e => e.httpStatus===409);
      await assert.rejects(apply({actorId:id(99)}), e => e.httpStatus===409);
      assert.equal((await service.read(id(2),id(10))).ready,true);
      assert.equal((await service.read(id(2),id(10))).starterAvailable,true);
      await service.execute(input({mode:'CLEAR_SET',setItemId:undefined,expectedVersion:1,evidence:evidence('32')}));
      assert.equal(readState(f.db).set_item_id,null);
      assert.deepEqual(await f.loadout.read(id(2),id(10)),before);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_set_command_receipts').get().n,2);
    } finally { f.db.close(); }
  });
  it('lists ALL missing owners and writes nothing', async () => {
    const f=setup({owned:false}); const {apply}=commands(f);
    try { const before=digest(f.db); await assert.rejects(apply(), e => e.httpStatus===409 && JSON.stringify(e.details.missingItemIds)===JSON.stringify([id(4),id(5)])); assert.deepEqual(digest(f.db),before); }
    finally {f.db.close();}
  });
  it('rejects wrong Center/Self, forged Item, stale Set and Self', async () => {
    const f=setup(); const {apply}=commands(f);
    try {
      for(const changes of [{centerId:id(99)},{selfId:id(99)}]) await assert.rejects(apply(changes),e=>e.httpStatus===403);
      for(const changes of [{setItemId:id(4)},{setItemId:id(99)},{expectedVersion:1},{expectedSelfVersion:2}]) await assert.rejects(apply(changes),e=>e.httpStatus===409);
      assert.equal(readState(f.db).version,0);
    }finally{f.db.close();}
  });
  for(const table of ['audit_events','pinoria_self_set_command_receipts','pinoria_self_set_events']) {
    it('rolls back full Apply and S4 revoke on injected '+table+' failure', async()=>{
      const f=setup(); const {apply}=commands(f);
      try {
        f.db.exec("CREATE TRIGGER inject_failure BEFORE INSERT ON "+table+" BEGIN SELECT RAISE(ABORT,'INJECT_FAILURE'); END");
        const before=digest(f.db);
        await assert.rejects(apply(),/INJECT_FAILURE/);
        assert.deepEqual(digest(f.db),before); assert.equal(readState(f.db).version,0);
        f.db.exec('DROP TRIGGER inject_failure'); await apply(); await f.save(slots({HAIR:id(4),FACE:id(5),OUTFIT:id(6)}));
        f.db.exec("CREATE TRIGGER inject_failure BEFORE INSERT ON "+table+" BEGIN SELECT RAISE(ABORT,'INJECT_FAILURE'); END");
        const beforeRevoke=digest(f.db), state=readState(f.db);
        await assert.rejects(f.revokeItem(4),/INJECT_FAILURE/);
        assert.deepEqual(digest(f.db),beforeRevoke); assert.deepEqual(readState(f.db),state);
      }finally{f.db.close();}
    });
  }
  it('full command rejects unpublished Set and rejects a late Self CAS with no partial writes', async()=>{
    const f=setup(); const {apply}=commands(f);
    try {
      f.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(30));
      await assert.rejects(apply(),e=>e.httpStatus===409);
      f.db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,unpublished_at=NULL WHERE id=?").run(now,id(30));
      const batch=f.wrapper.batch;
      f.wrapper.batch=async statements=>{ f.db.prepare('UPDATE pinoria_selfs SET version=2 WHERE id=?').run(id(2)); return batch(statements); };
      const before=digest(f.db);
      await assert.rejects(apply(),e=>e.httpStatus===409);
      assert.equal(readState(f.db).version,0);
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_set_command_receipts').get().n,0);
      assert.equal(digest(f.db).audit_events,before.audit_events);
    }finally{f.db.close();}
  });
  it('visible Set READY ignores hidden base and retained snapshot survives catalog unpublish',async()=>{
    const f=setup(); const {service,apply}=commands(f);
    try{
      assert.equal((await service.read(id(2),id(10))).ready,false);
      await apply(); const selected=await service.read(id(2),id(10)); assert.equal(selected.ready,true);
      f.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(30));
      assert.deepEqual((await service.read(id(2),id(10))).members,selected.members);
      const result=await f.revokeItem(4); assert.equal(result.clearedSet,true); assert.equal(result.ready,false);
      assert.equal((await service.read(id(2),id(10))).ready,false);
    }finally{f.db.close();}
  });
  it('offers only published Starter choices before first claim with no asset references', async()=>{
    const f=setup({owned:false}); const {service,input}=commands(f);
    try {
      const before=digest(f.db), discovered=await service.read(id(2),id(10));
      assert.equal(discovered.starterAvailable,true);
      assert.deepEqual(discovered.starterSets,[{setItemId:id(30),displayName:'Set fixture',membershipRevision:1,memberCount:3}]);
      assert.equal('assetKey' in discovered.starterSets[0],false);
      assert.deepEqual(digest(f.db),before);
      f.db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(30));
      assert.equal((await service.read(id(2),id(10))).starterAvailable,false);
      f.db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,unpublished_at=NULL WHERE id=?").run(now,id(30));
      await service.execute(input({mode:'STARTER_SET'}));
      const after=await service.read(id(2),id(10));
      assert.equal(after.starterAvailable,false);
      assert.deepEqual(after.starterSets,[]);
      assert.equal(after.setItemId,id(30));
    } finally {f.db.close();}
  });
  it('BO Starter transport atomically grants once, authenticates Center and replays without duplicate writes', async()=>{
    const f=setup({owned:false});
    f.db.exec(readFileSync(new URL('../migrations/0181_pinoria_starter_personal_slots.sql',import.meta.url),'utf8'));
    const calls=[];
    const access={validatePrincipal:async()=>{},authorizeSurface:async(...args)=>calls.push(args[1]),authorize:async(...args)=>calls.push(args[1])};
    const principal={userId:id(1)};
    const request={path:'pinoria/selfs/'+id(2)+'/set/starter',method:'POST',resource:{centerId:id(10)},
      idempotencyKey:'pap1484-starter-http-001',body:{setItemId:id(30),expectedVersion:0,expectedSelfVersion:1,expectedMembershipRevision:1,expectedLoadoutVersion:0,reason:'first starter'}};
    const dispatch=(r=request,a=access)=>dispatchPinoriaSelfSetTransport({DB:f.wrapper},context,a,principal,r);
    try {
      await assert.rejects(dispatch(request,{...access,authorize:async()=>{throw Object.assign(new Error('denied'),{httpStatus:403});}}),e=>e.httpStatus===403);
      await assert.rejects(dispatch({...request,resource:{centerId:id(99)}}),e=>e.httpStatus===403);
      const before=digest(f.db);
      await assert.rejects(dispatch({...request,body:{...request.body,setItemId:'forged'}}),e=>e.httpStatus===400);
      await assert.rejects(dispatch({...request,body:{setItemId:id(30),expectedVersion:0,expectedSelfVersion:1,reason:'legacy overlay request'}}),e=>e.httpStatus===400);
      assert.deepEqual(digest(f.db),before);
      const first=await dispatch();
      assert.equal(first.status,200);
      assert.equal(first.body.data.setItemId,null);
      assert.equal(first.body.data.equipMode,'PERSONAL_SLOTS');
      assert.ok(calls.includes('pinoria.self.loadout.manage'));
      assert.equal(f.db.prepare('SELECT count(*) n FROM pinoria_self_starter_claims').get().n,1);
      assert.equal(f.db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership WHERE self_id=? AND item_id IN (?,?,?) AND status='ACTIVE'").get(id(2),id(4),id(5),id(6)).n,3);
      const after=digest(f.db);
      const replay=await dispatch();
      assert.deepEqual(replay.body,first.body);
      assert.deepEqual(digest(f.db),after);
      await assert.rejects(dispatch({...request,idempotencyKey:'pap1484-starter-http-002'}),e=>e.httpStatus===409);
      assert.deepEqual(digest(f.db),after);
    } finally {f.db.close();}
  });
  it('BO Set media denies missing overlay, wrong Center and stale or missing R2 member',async()=>{
    const f=setup(); const calls=[]; let gets=0;
    const access={validatePrincipal:async()=>{},authorizeSurface:async()=>{},authorize:async(...a)=>calls.push(a[1])};
    const request={path:'pinoria/selfs/'+id(2)+'/set/media/0',method:'GET',resource:{centerId:id(10)}};
    const dispatch=(r=request,a=access)=>dispatchPinoriaSelfSetTransport({DB:f.wrapper,MEDIA:{get:async()=>{gets++;return null;}}},context,a,{userId:id(1)},r);
    try {
      await assert.rejects(dispatch(),e=>e.httpStatus===404);
      assert.equal(gets,0);
      assert.ok(calls.includes('pinoria.self.loadout.view'));
      await assert.rejects(dispatch({...request,resource:{centerId:id(99)}}),e=>e.httpStatus===403);
      await assert.rejects(dispatch({...request,method:'POST'}),e=>e.httpStatus===405);
      assert.equal(await dispatch({...request,path:request.path.replace(/\/media\/0$/, '/media/8')}),null);
      assert.equal(gets,0);
      const {apply}=commands(f);
      await apply();
      await assert.rejects(dispatch(),e=>e.httpStatus===404);
      assert.equal(gets,1);
    }finally{f.db.close();}
  });
  it('BO dispatcher requires BO surface and canonical permission and routes GET/POST', async()=>{
    const f=setup(), calls=[];
    const access={validatePrincipal:async()=>{},authorizeSurface:async(...a)=>calls.push(a[1]),authorize:async(...a)=>calls.push(a[1])};
    const principal={userId:id(1)};
    const request={path:'pinoria/selfs/'+id(2)+'/set',method:'GET',resource:{centerId:id(10)}};
    const dispatch=(r=request,a=access)=>dispatchPinoriaSelfSetTransport({DB:f.wrapper},context,a,principal,r);
    try {
      assert.equal((await dispatch()).status,200); assert.ok(calls.includes('BO')); assert.ok(calls.includes('pinoria.self.loadout.view'));
      await assert.rejects(dispatch(request,{...access,authorize:async()=>{throw Object.assign(new Error('denied'),{httpStatus:403});}}),e=>e.httpStatus===403);
      const response=await dispatch({...request,path:request.path+'/apply',method:'POST',idempotencyKey:'pap1484-transport-key',body:{setItemId:id(30),expectedVersion:0,expectedSelfVersion:1,reason:'transport'}});
      assert.equal(response.status,200); assert.ok(calls.includes('pinoria.self.loadout.manage'));
      await assert.rejects(dispatch({...request,resource:{centerId:id(99)}}),e=>e.httpStatus===403);
      assert.equal(await dispatch({...request,path:'unrelated'}),null);
    }finally{f.db.close();}
  });
});

describe("PAP-1977 Starter personal-slot forward storage rehearsal",()=>{
 const forward=readFileSync(new URL("../migrations/0181_pinoria_starter_personal_slots.sql",import.meta.url),"utf8");
 const input={context,actorId:id(1),centerId:id(10),selfId:id(2),mode:"STARTER_SET",setItemId:id(30),expectedVersion:0,expectedSelfVersion:1,reason:"Starter personal slots",evidence:evidence("71")};
 it("grants missing members and equips all required slots with no overlay, once",async()=>{
  const {db,wrapper,loadout}=setup({missing:[4,5,6]});try{
   db.exec(forward);const p=await prepareStarterSet(wrapper,input,now,{expectedMembershipRevision:1,expectedLoadoutVersion:0});
   await wrapper.batch(p.statements);const saved=await loadout.read(id(2),id(10));
   assert.equal(saved.ready,true);assert.equal(saved.version,1);assert.equal(saved.slots.HAIR.itemId,id(4));assert.equal(saved.slots.FACE.itemId,id(5));assert.equal(saved.slots.OUTFIT.itemId,id(6));
   assert.equal(readState(db).set_item_id,null);assert.equal(readState(db).version,1);
   assert.equal(db.prepare("SELECT version FROM pinoria_selfs WHERE id=?").get(id(2)).version,2);
   assert.equal(db.prepare("SELECT count(*) n FROM pinoria_self_starter_claims").get().n,1);
   assert.equal(db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership WHERE item_id=?").get(id(30)).n,0);
   const result=JSON.parse(db.prepare("SELECT result_json FROM pinoria_self_set_command_receipts").get().result_json);assert.equal(result.setItemId,null);assert.equal(result.equipMode,"PERSONAL_SLOTS");
   await assert.rejects(prepareStarterSet(wrapper,{...input,expectedVersion:1,expectedSelfVersion:2,evidence:evidence("72")},now,{expectedMembershipRevision:1,expectedLoadoutVersion:1}),/already claimed/);
  }finally{db.close();}
 });
 it("rejects stale membership before writes and rolls back if slot evidence fails",async()=>{
  const {db,wrapper}=setup({missing:[4]});try{db.exec(forward);const before=digest(db);
   await assert.rejects(prepareStarterSet(wrapper,input,now,{expectedMembershipRevision:2,expectedLoadoutVersion:0}),/Stale/);
   const p=await prepareStarterSet(wrapper,input,now,{expectedMembershipRevision:1,expectedLoadoutVersion:0});
   db.exec("CREATE TRIGGER inject_fail BEFORE INSERT ON pinoria_self_loadout_slots BEGIN SELECT RAISE(ABORT,'test failure'); END;");
   await assert.rejects(wrapper.batch(p.statements));assert.deepEqual(digest(db),before);
   assert.equal(db.prepare("SELECT count(*) n FROM pinoria_self_starter_claims").get().n,0);
   assert.equal(db.prepare("SELECT count(*) n FROM pinoria_self_set_command_receipts").get().n,0);
  }finally{db.close();}
 });
 it("legacy normal Apply remains overlay under forward guard",async()=>{const {db}=setup();try{db.exec(forward);assert.equal(command(db,82).set_item_id,id(30));}finally{db.close();}});
});

describe("PAP-1977 personal Starter service admission rehearsal",()=>{
 const forward=readFileSync(new URL("../migrations/0181_pinoria_starter_personal_slots.sql",import.meta.url),"utf8");
 const input={context,actorId:id(1),centerId:id(10),selfId:id(2),mode:"STARTER_SET",setItemId:id(30),expectedVersion:0,expectedSelfVersion:1,reason:"personal service",evidence:evidence("91")};
 const versions={expectedMembershipRevision:1,expectedLoadoutVersion:0};
 it("service commits personal claim and replays exact command, rejects stale/reused versions",async()=>{
  const {db,wrapper}=setup({missing:[4,5,6]});try{
   db.exec(forward);const service=new PinoriaSelfSetService(wrapper,()=>new Date(now));
   const before=digest(db);
   await assert.rejects(service.execute({...input,centerId:id(99)},versions),e=>e.httpStatus===403);
   await assert.rejects(service.execute(input,{...versions,expectedMembershipRevision:2}),e=>e.httpStatus===409);
   assert.deepEqual(digest(db),before);
   const receipt=await service.execute(input,versions);assert.equal(receipt.equipMode,"PERSONAL_SLOTS");
   const read=await service.read(id(2),id(10));assert.equal(read.setItemId,null);assert.equal(read.ready,true);assert.equal(read.base.version,1);assert.equal(read.starterAvailable,false);
   const after=digest(db);
   assert.deepEqual(await service.execute(input,versions),receipt);
   await assert.rejects(service.execute(input,{...versions,expectedLoadoutVersion:1}),e=>e.httpStatus===409);
   await assert.rejects(service.execute(input),e=>e.httpStatus===409);
   await assert.rejects(service.execute({...input,evidence:evidence("92"),expectedVersion:1,expectedSelfVersion:2},{...versions,expectedLoadoutVersion:1}),e=>e.httpStatus===409);
   assert.deepEqual(digest(db),after);
  }finally{db.close();}
 });
 it("service maps loadout storage conflict and rolls back all Starter writes",async()=>{
  const {db,wrapper}=setup({missing:[4,5,6]});try{
   db.exec(forward);const service=new PinoriaSelfSetService(wrapper,()=>new Date(now)),before=digest(db);
   db.exec("CREATE TRIGGER pap1977_injected_conflict BEFORE INSERT ON pinoria_self_loadout_slots BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_INJECTED'); END;");
   await assert.rejects(service.execute(input,versions),e=>e.httpStatus===409);
   assert.deepEqual(digest(db),before);assert.equal(db.prepare("SELECT count(*) n FROM pinoria_self_starter_claims").get().n,0);
  }finally{db.close();}
 });
});

describe("PAP-1977 atomic new Avatar with Starter rehearsal",()=>{
 const forward=readFileSync(new URL("../migrations/0181_pinoria_starter_personal_slots.sql",import.meta.url),"utf8");
 function fresh(){
  const f=setup();f.db.exec(forward);
  f.db.exec(`
   ALTER TABLE pinoria_selfs ADD COLUMN nickname TEXT;
   ALTER TABLE pinoria_selfs ADD COLUMN created_at TEXT;
   CREATE UNIQUE INDEX unique_person_self ON pinoria_selfs(person_id);
   CREATE TABLE persons(
    id TEXT PRIMARY KEY,full_name TEXT,gender TEXT,mobile TEXT,birth_year INTEGER,birth_month INTEGER,birth_day INTEGER,
    birth_precision TEXT NOT NULL DEFAULT 'UNKNOWN',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1
   );
   CREATE TABLE student_profiles(
    id TEXT PRIMARY KEY,status TEXT NOT NULL,source_registration_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1
   );
   CREATE TABLE person_student_profile_explicit_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT NOT NULL UNIQUE,link_source TEXT NOT NULL,created_at TEXT NOT NULL);
   CREATE VIEW student_profile_identity_view AS
    SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,
     p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,s.created_at,s.updated_at,s.version
    FROM student_profiles s
    JOIN person_student_profile_links link ON link.student_profile_id=s.id
    JOIN persons p ON p.id=link.person_id
    UNION ALL
    SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,
     p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,s.created_at,s.updated_at,s.version
    FROM student_profiles s
    JOIN person_student_profile_explicit_links link ON link.student_profile_id=s.id
    JOIN persons p ON p.id=link.person_id;
  `);
  f.db.prepare("INSERT INTO persons(id,full_name,created_at,updated_at) VALUES(?,?,?,?)").run(id(42),"Starter Learner",now,now);
  f.db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)").run(id(43),now,now);
  f.db.prepare("INSERT INTO person_student_profile_links VALUES(?,?)").run(id(43),id(42));
  f.db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(id(43),id(10));
  return f;
 }
 const input={context,actorId:id(1),centerId:id(10),personId:id(42),nickname:"New Avatar",setItemId:id(30),expectedMembershipRevision:1,reason:"Create Starter",evidence:evidence("93")};
 it("creates Self, ownership, lifetime claim and ready slots in ONE batch and replays",async()=>{
  const {createSelfWithStarter}=await import("../src/modules/pinoria/application/pinoria-self-create-with-starter.ts");
  const {db,wrapper,loadout}=fresh();try{
   const create=(arg=input)=>createSelfWithStarter(wrapper,arg,()=>new Date(now));
   await assert.rejects(create({...input,centerId:id(99)}),e=>e.httpStatus===404);
   await assert.rejects(create({...input,expectedMembershipRevision:2}),e=>e.httpStatus===409);
   assert.equal(db.prepare("SELECT count(*) n FROM pinoria_selfs WHERE person_id=?").get(id(42)).n,0);
   const result=await create();assert.equal(result.equipMode,"PERSONAL_SLOTS");assert.equal(result.selfVersion,2);assert.equal(result.starterMembers.length,3);assert.equal(result.starterOrigin,"CREATE_AVATAR");
   const self=db.prepare("SELECT * FROM pinoria_selfs WHERE person_id=?").get(id(42));assert.equal(self.id,result.selfId);assert.equal(self.nickname,"New Avatar");assert.equal(self.version,2);
   const saved=await loadout.read(result.selfId,id(10));assert.equal(saved.ready,true);assert.equal(saved.slots.HAIR.itemId,id(4));
   assert.equal(db.prepare("SELECT set_item_id FROM pinoria_self_active_sets WHERE self_id=?").get(result.selfId).set_item_id,null);
   assert.equal(db.prepare("SELECT count(*) n FROM pinoria_self_starter_claims WHERE self_id=?").get(result.selfId).n,1);
   const after=digest(db);assert.deepEqual(await create(),result);assert.deepEqual(digest(db),after);
   await assert.rejects(create({...input,evidence:evidence("94")}),e=>e.httpStatus===409);
  }finally{db.close();}
 });
 it("BO transport exposes only published Starter choices and creates personal slots with exact revision and replay",async()=>{
  const {dispatchPinoriaAvatarDirectoryTransport}=await import("../src/transport/bo/pinoria-avatar-directory-transport.ts");
  const {db,wrapper}=fresh();try{
   const calls=[],access={validatePrincipal:async()=>{},authorizeSurface:async()=>{},authorize:async(...args)=>calls.push(args[1])};
   const principal={userId:id(1)}, env={DB:wrapper}, root={path:"pinoria/avatars",resource:{centerId:id(10)}};
   const dispatch=(request,a=access)=>dispatchPinoriaAvatarDirectoryTransport(env,context,a,principal,request);
   const catalog={...root,path:root.path+"/starter-sets",method:"GET"};
   const before=digest(db);
   assert.deepEqual((await dispatch(catalog)).body.data,[{setItemId:id(30),displayName:"Set fixture",membershipRevision:1,memberCount:3}]);
   assert.deepEqual(digest(db),before);
   db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now,id(30));
   assert.deepEqual((await dispatch(catalog)).body.data,[]);
   db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,unpublished_at=NULL WHERE id=?").run(now,id(30));
   const request={...root,method:"POST",idempotencyKey:"pap1977-create-starter-transport",body:{personId:id(42),nickname:"Starter",starter:{setItemId:id(30),expectedMembershipRevision:1}}};
   const deny={...access,authorize:async(...args)=>{if(args[1]==="pinoria.self.loadout.manage")throw Object.assign(new Error("denied"),{httpStatus:403});}};
   await assert.rejects(dispatch(catalog,deny),e=>e.httpStatus===403);
   await assert.rejects(dispatch(request,deny),e=>e.httpStatus===403);
   await assert.rejects(dispatch({...request,idempotencyKey:undefined}),e=>e.httpStatus===400);
   await assert.rejects(dispatch({...request,resource:{centerId:id(99)}}),e=>e.httpStatus===404);
   await assert.rejects(dispatch({...request,body:{...request.body,starter:{setItemId:id(30),expectedMembershipRevision:2}}}),e=>e.httpStatus===409);
   assert.equal(db.prepare("SELECT count(*) n FROM pinoria_selfs WHERE person_id=?").get(id(42)).n,0);
   const first=await dispatch(request);assert.equal(first.status,201);assert.equal(first.body.data.equipMode,"PERSONAL_SLOTS");
   const after=digest(db);assert.deepEqual(await dispatch(request),first);assert.deepEqual(digest(db),after);
   await assert.rejects(dispatch({...request,idempotencyKey:"pap1977-new-key"}),e=>e.httpStatus===409);
   assert.ok(calls.includes("pinoria.self.create"));assert.ok(calls.includes("pinoria.self.loadout.manage"));
  }finally{db.close();}
 });
 it("rolls back new Self, grants and audit when final slot insert fails",async()=>{
  const {createSelfWithStarter}=await import("../src/modules/pinoria/application/pinoria-self-create-with-starter.ts");
  const {db,wrapper}=fresh();try{
   const before=digest(db);
   db.exec("CREATE TRIGGER pap1977_create_slot_failure BEFORE INSERT ON pinoria_self_loadout_slots BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_INJECTED'); END;");
   await assert.rejects(createSelfWithStarter(wrapper,input,()=>new Date(now)),e=>e.httpStatus===409);
   assert.deepEqual(digest(db),before);assert.equal(db.prepare("SELECT count(*) n FROM pinoria_self_starter_claims").get().n,0);
  }finally{db.close();}
 });
});
