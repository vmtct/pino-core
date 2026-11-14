// PAP-1354 / PAP-1097 S5 canonical SelfId+ItemId Loadout and S4 atomic revoke.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { PinoriaSelfLoadoutService, prepareSelfLoadoutWrite } from "../src/modules/pinoria/application/pinoria-self-loadout-service.ts";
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
  db.exec(migration162);
  db.exec(migration163);
  db.exec(readFileSync(new URL("../migrations/0169_pinoria_self_active_set_overlay.sql",import.meta.url),"utf8"));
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
  return { db, wrapper, loadout, save, revokeItem };
}

describe("PAP-1354 canonical Self Loadout", () => {
  it("saves canonical slots, returns render snapshots and derives READY from Hair+Face+Outfit", async () => {
    const { db, save, loadout } = fixture();
    try {
      const saved = await save(slots({ HAIR: id(4), FACE: id(5), OUTFIT: id(6) }));
      assert.equal(saved.version, 1);
      assert.equal(saved.ready, true);
      assert.deepEqual(saved.renderStack, ["AURA_GROUND","AURA_BACK","BACK","CHAR_BASE","OUTFIT","HAIR","FACE","HEADWEAR","PATH_MARK"]);
      assert.equal(saved.slots.HAIR.assetKey, "pinoria/item/uploads/4.png");
      const read = await loadout.read(id(2), id(10));
      assert.equal(read.version, 1);
      assert.equal(read.ready, true);
      assert.equal(read.slots.FACE.itemId, id(5));
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_events").get().n, 1);
    } finally { db.close(); }
  });
  it("replays the exact command once and rejects stale CAS", async () => {
    const { db, save } = fixture();
    try {
      const input = slots({ HAIR: id(4) });
      const first = await save(input, 0, evidence("2"));
      const replay = await save(input, 0, evidence("2"));
      assert.deepEqual(replay, first);
      await assert.rejects(save(slots({ HAIR: id(4) }), 0, evidence("3")), error => error.httpStatus === 409);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_events").get().n, 1);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_command_receipts").get().n, 1);
    } finally { db.close(); }
  });
  it("refuses unpublished and unowned new selections", async () => {
    const { db, save } = fixture();
    try {
      await assert.rejects(save(slots({ HAIR: id(7) })), error => error.httpStatus === 400);
      await assert.rejects(save(slots({ HAIR: id(99) }), 0, evidence("4")), error => error.httpStatus === 409);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_slots").get().n, 0);
    } finally { db.close(); }
  });
  it("rejects duplicate Item IDs and slot incompatibility", async () => {
    const { db, save } = fixture();
    try {
      await assert.rejects(save(slots({ HAIR: id(4), FACE: id(4) }), 0, evidence("44")), error => error.httpStatus === 400);
      await assert.rejects(save(slots({ HAIR: id(5) }), 0, evidence("45")), error => error.httpStatus === 400);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_slots").get().n, 0);
    } finally { db.close(); }
  });  it("keeps persisted asset snapshot renderable if equipped Item is later unpublished", async () => {
    const { db, save, loadout } = fixture();
    try {
      await save(slots({ HAIR: id(4) }), 0, evidence("5"));
      db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?").run(now, id(4));
      const read = await loadout.read(id(2), id(10));
      assert.equal(read.slots.HAIR.assetKey, "pinoria/item/uploads/4.png");
      assert.equal(read.slots.HAIR.assetSha256, "a".repeat(64));
    } finally { db.close(); }
  });
  it("atomically unequips and revokes an equipped Item with one Self transaction", async () => {
    const { db, save, revokeItem, loadout } = fixture();
    try {
      await save(slots({ HAIR: id(4) }), 0, evidence("6"));
      assert.throws(() => db.prepare("UPDATE pinoria_self_item_ownership SET status=\u0027REVOKED\u0027,revoked_at=?,updated_at=? WHERE self_id=? AND item_id=?").run(now,now,id(2),id(4)), /PINORIA_SELF_ITEM_EQUIPPED_REVOKE_REQUIRES_ATOMIC_UNEQUIP/);
      const result = await revokeItem(4, 1, evidence("7"));
      assert.equal(result.status, "REVOKED");
      assert.equal(result.loadoutVersion, 2);
      assert.deepEqual(result.unequippedSlots, ["HAIR"]);
      assert.equal(db.prepare("SELECT status FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").get(id(2), id(4)).status, "REVOKED");
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_slots WHERE self_id=?").get(id(2)).n, 0);
      assert.equal(db.prepare("SELECT action FROM pinoria_self_loadout_events WHERE self_id=? ORDER BY version DESC").get(id(2)).action, "REVOKE_UNEQUIP");
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_item_ownership_events WHERE self_id=? AND item_id=?").get(id(2), id(4)).n, 1);
      assert.equal((await loadout.read(id(2), id(10))).version, 2);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_events").get().n, 2);
    } finally { db.close(); }
  });
  it("preserves surviving slot eligibility through Revoke then subsequent SaveSlots", async () => {
    const { db, save, revokeItem, loadout } = fixture();
    try {
      await save(slots({ HAIR: id(4), FACE: id(5) }), 0, evidence("b"));
      const revoke = await revokeItem(4, 1, evidence("c"));
      assert.equal(revoke.loadoutVersion, 2);
      const stored = await loadout.read(id(2), id(10));
      assert.equal(stored.slots.HAIR, null);
      assert.equal(stored.slots.FACE.itemId, id(5));
      assert.equal(stored.version, 2);
      const resaved = await save(slots({ FACE: id(5) }), 2, evidence("d"));
      assert.equal(resaved.version, 3);
      assert.equal(resaved.slots.FACE.itemId, id(5));
    } finally { db.close(); }
  });
  it("retains direct-delete protection for surviving slot after partial Revoke", async () => {
    const { db, save, revokeItem } = fixture();
    try {
      await save(slots({ HAIR: id(4), FACE: id(5) }), 0, evidence("e"));
      await revokeItem(4, 1, evidence("f"));
      assert.throws(
        () => db.prepare("DELETE FROM pinoria_self_loadout_slots WHERE self_id=? AND item_id=?").run(id(2), id(5)),
        /PINORIA_SELF_LOADOUT_SLOT_DELETE_GUARD/,
      );
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_slots WHERE self_id=?").get(id(2)).n, 1);
    } finally { db.close(); }
  });
  it("atomically revokes successive equipped Items while their untouched slot versions lag", async () => {
    const { db, save, revokeItem, loadout } = fixture();
    try {
      await save(slots({ HAIR: id(4), FACE: id(5) }), 0, evidence("21"));
      await revokeItem(4, 1, evidence("22"));
      const second = await revokeItem(5, 2, evidence("23"));
      assert.equal(second.status, "REVOKED");
      assert.equal(second.loadoutVersion, 3);
      const loaded = await loadout.read(id(2), id(10));
      assert.equal(loaded.version, 3);
      assert.equal(loaded.slots.HAIR, null);
      assert.equal(loaded.slots.FACE, null);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_item_ownership WHERE status='REVOKED'").get().n, 2);
    } finally { db.close(); }
  });  it("rolls back S4 ownership revoke when the atomic Loadout event fails", async () => {
    const { db, save, revokeItem } = fixture();
    try {
      await save(slots({ HAIR: id(4) }), 0, evidence("8"));
      db.exec("CREATE TRIGGER pap1360_fail_revoke BEFORE INSERT ON pinoria_self_loadout_events WHEN NEW.action='REVOKE_UNEQUIP' BEGIN SELECT RAISE(ABORT,'INJECT_LOADOUT_EVENT_FAILURE');END;");
      await assert.rejects(revokeItem(4, 1, evidence("9")), /INJECT_LOADOUT_EVENT_FAILURE/);
      assert.equal(db.prepare("SELECT status FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").get(id(2), id(4)).status, "ACTIVE");
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_slots WHERE self_id=?").get(id(2)).n, 1);
      assert.equal(db.prepare("SELECT version FROM pinoria_selfs WHERE id=?").get(id(2)).version, 1);
      assert.equal(db.prepare("SELECT version FROM pinoria_self_loadouts WHERE self_id=?").get(id(2)).version, 1);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_item_command_receipts").get().n, 0);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_item_ownership_events").get().n, 0);
    } finally { db.close(); }
  });
});

describe("PAP-1977 canonical loadout preparation within a caller transaction", () => {
  it("does not commit until caller batch and rolls back on later failure", async () => {
    const { db, wrapper, loadout, save } = fixture();
    try {
      const saved=await save(slots({HAIR:id(4),FACE:id(5),OUTFIT:id(6)}));
      const input={context,actorId:id(1),centerId:id(10),selfId:id(2),expectedVersion:1,itemIdsBySlot:slots({HAIR:id(4),FACE:id(5),OUTFIT:id(6)}),reason:"PAP-1977 composition",evidence:evidence("22")};
      const next={...saved,version:2,updatedAt:now};
      const statements=prepareSelfLoadoutWrite(wrapper,input,saved,next);
      assert.equal((await loadout.read(id(2),id(10))).version,1);
      await assert.rejects(wrapper.batch([...statements,wrapper.prepare("INSERT INTO nonexistent_table VALUES(1)")]));
      assert.equal((await loadout.read(id(2),id(10))).version,1);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_command_receipts").get().n,1);
      await wrapper.batch(statements);
      assert.equal((await loadout.read(id(2),id(10))).version,2);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_self_loadout_events").get().n,2);
      assert.throws(()=>prepareSelfLoadoutWrite(wrapper,input,saved,{...next,ready:false}),/differs from requested/);
      assert.throws(()=>prepareSelfLoadoutWrite(wrapper,input,saved,{...next,version:3}),/identity or version/);
    } finally { db.close(); }
  });
});
