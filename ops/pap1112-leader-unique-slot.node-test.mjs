import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const migration = readFileSync(resolve(process.cwd(), "migrations/0144_shift_leader_one_active_per_slot.sql"), "utf8");
const indexSql = migration.match(/CREATE UNIQUE INDEX idx_workforce_shift_leader_one_active_center_template_day[\s\S]*?;/i)?.[0];
assert.ok(indexSql, "PAP-1112 canonical migration must define a live-slot UNIQUE index");

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE workforce_shift_leader_responsibilities(id TEXT PRIMARY KEY, shift_assignment_id TEXT NOT NULL, center_id TEXT NOT NULL, shift_template_id TEXT NOT NULL, work_date TEXT NOT NULL, status TEXT CHECK(status IN ('ACTIVE','CANCELLED')))");
  db.exec(indexSql);
  const insert = db.prepare("INSERT INTO workforce_shift_leader_responsibilities(id,shift_assignment_id,center_id,shift_template_id,work_date,status) VALUES(?,?,?,?,?,?)");
  return { db, insert };
}

test("PAP-1112: distinct assignments cannot have two ACTIVE Shift Leaders in one Center/Template/day", () => {
  const {db,insert} = fixture();
  try {
    insert.run("a","assignment-a","center-a","template-a","2026-11-17","ACTIVE");
    assert.throws(() => insert.run("b","assignment-b","center-a","template-a","2026-11-17","ACTIVE"), /UNIQUE constraint failed/);
    assert.equal(db.prepare("SELECT COUNT(*) count FROM workforce_shift_leader_responsibilities WHERE status='ACTIVE'").get().count, 1);
  } finally { db.close(); }
});

test("PAP-1112: different Center, Template or day does not conflict", () => {
  const {db,insert} = fixture();
  try {
    insert.run("a","assignment-a","center-a","template-a","2026-11-17","ACTIVE");
    insert.run("b","assignment-b","center-b","template-a","2026-11-17","ACTIVE");
    insert.run("c","assignment-c","center-a","template-b","2026-11-17","ACTIVE");
    insert.run("d","assignment-d","center-a","template-a","2026-11-18","ACTIVE");
    assert.equal(db.prepare("SELECT COUNT(*) count FROM workforce_shift_leader_responsibilities WHERE status='ACTIVE'").get().count, 4);
  } finally { db.close(); }
});

test("PAP-1112: cancelled audit rows are retained and replacement leader can be assigned", () => {
  const {db,insert} = fixture();
  try {
    insert.run("a","assignment-a","center-a","template-a","2026-11-17","ACTIVE");
    db.prepare("UPDATE workforce_shift_leader_responsibilities SET status='CANCELLED' WHERE id=?").run("a");
    insert.run("b","assignment-b","center-a","template-a","2026-11-17","ACTIVE");
    insert.run("c","assignment-c","center-a","template-a","2026-11-17","CANCELLED");
    assert.deepEqual(db.prepare("SELECT status,COUNT(*) count FROM workforce_shift_leader_responsibilities GROUP BY status ORDER BY status").all().map(row=>({...row})),
      [{status:"ACTIVE",count:1},{status:"CANCELLED",count:2}]);
  } finally { db.close(); }
});
