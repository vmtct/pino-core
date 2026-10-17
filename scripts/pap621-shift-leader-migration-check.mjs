import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";



    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,status TEXT,center_id TEXT,shift_template_id TEXT,work_date TEXT); CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY); CREATE TABLE access_users(id TEXT PRIMARY KEY);");
    db.exec(readFileSync("migrations/0115_workforce_shift_leader.sql", "utf8"));
    const id = (n) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
    const [a,b,center,shift,user] = [1,2,3,4,5].map(id);
    db.prepare("INSERT INTO workforce_shift_templates(id) VALUES(?)").run(shift);
    db.prepare("INSERT INTO access_users(id) VALUES(?)").run(user);
    for(const assignment of [a,b]) db.prepare("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?)").run(assignment,"ACTIVE",center,shift,"2026-10-17");
    const insert = db.prepare("INSERT INTO workforce_shift_leader_responsibilities(id,shift_assignment_id,center_id,shift_template_id,work_date,status,version,assigned_by_user_id,assigned_at,created_at,updated_at) VALUES(?,?,?,?,?,'ACTIVE',1,?,?,?,?)");
    const put = (n, assignment) => insert.run(id(n),assignment,center,shift,"2026-10-17",user,"now","now","now");
    // Multiple active leaders are allowed in the same center, shift and date.
    put(6,a);
    put(7,b);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM workforce_shift_leader_responsibilities WHERE status='ACTIVE'").get().n,2);
    // An individual assignment must not receive duplicate active Shift Leader records.
    assert.throws(() => put(10,a));
    db.prepare("UPDATE workforce_shift_leader_responsibilities SET status='CANCELLED',version=2,cancelled_by_user_id=?,cancelled_at=?,cancellation_reason=?,updated_at=? WHERE id=?").run(user,"later","role removed","later",id(6));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM workforce_shift_leader_responsibilities WHERE status='ACTIVE'").get().n,1);    // A cancelled leader is immutable and cannot be revived.
    assert.throws(() => db.prepare("UPDATE workforce_shift_leader_responsibilities SET status='ACTIVE',version=3,cancelled_by_user_id=NULL,cancelled_at=NULL,cancellation_reason=NULL WHERE id=?").run(id(6)));
    assert.throws(() => db.prepare("DELETE FROM workforce_shift_leader_responsibilities WHERE id=?").run(id(6)));
    // A new leader must match the canonical assignment context and an active parent.
    assert.throws(() => insert.run(id(8),a,id(9),shift,"2026-10-17",user,"now","now","now"));
    db.prepare("UPDATE workforce_shift_assignments SET status='CANCELLED' WHERE id=?").run(a);
    assert.throws(() => insert.run(id(9),a,center,shift,"2026-10-17",user,"now","now","now"));    db.close();
console.log("SHIFT_LEADER_MULTI_ASSIGNMENT_PASS");