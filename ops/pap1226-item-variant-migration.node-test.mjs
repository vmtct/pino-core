// PAP-1226 S2 — rehearsal of the additive Variant column against original S1 DDL.
// No Staging/Production database is connected: SQLite :memory: only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";

const sql = (name) => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");
const id = (suffix) => "019a0000-0000-7000-8000-" + String(suffix).padStart(12, "0");
const actor = id(99);
function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE access_users(id TEXT PRIMARY KEY);");
  db.prepare("INSERT INTO access_users(id) VALUES (?)").run(actor);
  db.exec(sql("0148_pinoria_items_v1.sql"));
  const insert = db.prepare(`INSERT INTO pinoria_items(
    id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,
    asset_sha256,position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,
    created_at,updated_at,published_at,unpublished_at
  ) VALUES (?,?,?,'WEARABLE','HAIR','DRAFT',?,'image/png',1,?,0,0,1,NULL,1,?,?,?,NULL,NULL)`);
  for (let n = 1; n <= 3; n++) {
    insert.run(id(n), "s2-fixture-" + n, "Fixture " + n,
      "pinoria/item/uploads/s2-fixture-" + n + ".png", "a".repeat(64),
      actor, "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z");
  }
  db.prepare(`INSERT INTO pinoria_item_revisions
    (id,item_id,revision,action,snapshot_json,actor_user_id,request_id,created_at)
    VALUES(?, ?, 1,'CREATED', ?, ?, 's2-test', '2026-10-30T00:00:00Z')`)
    .run(id(10), id(1), JSON.stringify({ revision: 1, key: "s2-fixture-1" }), actor);
  db.exec(sql("0154_pinoria_item_variant_relation.sql"));
  return db;
}
test("PAP-1226 additive Variant migration preserves S1 columns, FK references and revision receipts", () => {
  const db = setup();
  try {
    const row = db.prepare("SELECT item_key, asset_key, slot, status, revision, variant_of_item_id FROM pinoria_items WHERE id=?").get(id(1));
    assert.equal(row.item_key, "s2-fixture-1");
    assert.equal(row.slot, "HAIR");
    assert.equal(row.status, "DRAFT");
    assert.equal(row.revision, 1);
    assert.equal(row.variant_of_item_id, null);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pinoria_item_revisions WHERE item_id=?").get(id(1)).n, 1);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally { db.close(); }
});
test("PAP-1226 S2 database permits valid chain and clearing, rejects self, cycle and dangling targets", () => {
  const db = setup();
  const link = db.prepare("UPDATE pinoria_items SET variant_of_item_id=? WHERE id=?");
  try {
    link.run(id(2), id(1));
    link.run(id(3), id(2));
    assert.equal(db.prepare("SELECT variant_of_item_id AS link FROM pinoria_items WHERE id=?").get(id(1)).link, id(2));
    assert.throws(() => link.run(id(1), id(3)), /PINORIA_ITEM_VARIANT_CYCLE/);
    assert.throws(() => link.run(id(1), id(1)), /PINORIA_ITEM_VARIANT_SELF/);
    assert.throws(() => link.run(id(4), id(1)), /FOREIGN KEY constraint failed/);
    link.run(null, id(2));
    link.run(id(1), id(3));
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally { db.close(); }
});
test("PAP-1226 S2 refuses deleting referenced Item without silently unlinking or cascading", () => {
  const db = setup();
  try {
    db.prepare("UPDATE pinoria_items SET variant_of_item_id=? WHERE id=?").run(id(2), id(1));
    assert.throws(() => db.prepare("DELETE FROM pinoria_items WHERE id=?").run(id(2)), /FOREIGN KEY constraint failed/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pinoria_items").get().n, 3);
  } finally { db.close(); }
});
