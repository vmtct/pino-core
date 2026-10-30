import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const migration = readFileSync(resolve(process.cwd(), "migrations/0145_optional_workforce_shift_assignment_note.sql"), "utf8");

test("PAP-1111 D1 0145 retains legacy assignments and persists optional notes with a 500-character bound", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY)");
    db.exec("INSERT INTO workforce_shift_assignments(id) VALUES('legacy')");
    db.exec(migration);
    assert.equal(db.prepare("SELECT note FROM workforce_shift_assignments WHERE id='legacy'").get().note, null);
    const insert = db.prepare("INSERT INTO workforce_shift_assignments(id,note) VALUES(?,?)");
    insert.run("blank", null);
    insert.run("bounded", "x".repeat(500));
    insert.run("unicode", "Đọc giáo án trước giờ lớp");
    assert.equal(db.prepare("SELECT note FROM workforce_shift_assignments WHERE id='blank'").get().note, null);
    assert.equal(db.prepare("SELECT length(note) AS n FROM workforce_shift_assignments WHERE id='bounded'").get().n, 500);
    assert.equal(db.prepare("SELECT note FROM workforce_shift_assignments WHERE id='unicode'").get().note, "Đọc giáo án trước giờ lớp");
    assert.throws(() => insert.run("oversized", "x".repeat(501)), /CHECK constraint failed/);
  } finally { db.close(); }
});
