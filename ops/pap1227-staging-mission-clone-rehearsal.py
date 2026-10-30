"""PAP-1227: non-mutating rehearsal of exact Mission 0149 on a private staging D1 SQL export.
Only aggregate counts and hash are printed; never commit, print, or retain export SQL.
Usage: py -3 ops/pap1227-staging-mission-clone-rehearsal.py <private-staging-export.sql>
"""
import hashlib
import json
import sqlite3
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

dump = Path(sys.argv[1])
migration = Path(__file__).resolve().parents[1] / "migrations" / "0149_student_mission_assignments.sql"
db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
db.execute("PRAGMA foreign_keys=OFF")
buffer = ""
with dump.open(encoding="utf-8-sig") as source:
    for line in source:
        buffer += line
        if sqlite3.complete_statement(buffer):
            db.executescript(buffer)
            buffer = ""
assert not buffer.strip(), "Incomplete staging export SQL"
db.execute("PRAGMA foreign_keys=ON")
ledger = [r["name"] for r in db.execute("SELECT name FROM d1_migrations ORDER BY id")]
assert ledger and ledger[-1] == "0148_pinoria_items_v1.sql", "Unexpected staging ledger head"
assert not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='student_mission_assignments'").fetchone()
protected_tables = (
    "centers", "access_users", "access_role_assignments", "student_profiles",
    "student_center_affiliations", "learning_missions", "classroom_diaries",
    "subscriptions", "audit_events"
)
counts_before = {name: db.execute(f"SELECT count(*) FROM {name}").fetchone()[0] for name in protected_tables}
fk_before = len(db.execute("PRAGMA foreign_key_check").fetchall())
assert fk_before == 0, f"Staging clone had FK errors before migration: {fk_before}"
raw = migration.read_bytes()
db.executescript(raw.decode("utf-8"))
counts_after = {name: db.execute(f"SELECT count(*) FROM {name}").fetchone()[0] for name in protected_tables}
fk_after = len(db.execute("PRAGMA foreign_key_check").fetchall())
assert counts_before == counts_after, "0149 changed pre-existing protected rows"
assert fk_after == 0, f"New FK errors after 0149: {fk_after}"
assert db.execute("SELECT count(*) FROM student_mission_assignments").fetchone()[0] == 0
assert db.execute("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_student_mission_one_active'").fetchone()
trigger_names = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='student_mission_assignments'")]
assert set(trigger_names) == {
    "student_mission_authorized_source_insert",
    "student_mission_identity_version_guard",
    "student_mission_no_delete",
}, trigger_names

# All following writes and negative scenarios are on the disposable in-memory clone only.
center_id = db.execute("SELECT id FROM centers ORDER BY id LIMIT 1").fetchone()[0]
student_id = db.execute("SELECT id FROM student_profiles ORDER BY id LIMIT 1").fetchone()[0]
user_id = db.execute("SELECT id FROM access_users ORDER BY id LIMIT 1").fetchone()[0]
mission = db.execute("SELECT id,code,name FROM learning_missions WHERE status='ACTIVE' ORDER BY id LIMIT 1").fetchone()
assert mission is not None, "No active mission for clone-only test"
now = datetime.now(timezone.utc).isoformat()
record_id = str(uuid.uuid4())
cols = ["id", "center_id", "student_profile_id", "mission_id", "mission_code_snapshot",
        "mission_name_snapshot", "context_key", "assigned_at", "assigned_by_user_id",
        "updated_at", "updated_by_user_id"]
vals = (record_id, center_id, student_id, mission["id"], mission["code"],
        mission["name"], "PAP1227-CLONE-ONLY", now, user_id, now, user_id)
insert = f"INSERT INTO student_mission_assignments({','.join(cols)}) VALUES({','.join('?' for _ in cols)})"
def rejects(fn, expected):
    try:
        fn()
    except sqlite3.IntegrityError as exc:
        assert expected in str(exc), (expected, str(exc))
        return
    raise AssertionError("Expected constraint rejection: " + expected)

rejects(lambda: db.execute(insert, vals), "MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH")
assert counts_before["student_center_affiliations"] == 0, "Expected no legacy affiliations in observed Staging"
db.execute(
    "INSERT INTO student_center_affiliations (student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id) "
    "VALUES (?,?,'AUTHORIZED_TRANSFER','PAP-1227-CLONE-ONLY',?,?)",
    (student_id, center_id, now, user_id)
)
db.execute(insert, vals)
rejects(lambda: db.execute(insert, (str(uuid.uuid4()),) + vals[1:]), "UNIQUE constraint failed")
db.execute(
    "UPDATE student_mission_assignments SET status='CANCELLED',cancelled_at=?,cancelled_reason='CLONE-ONLY TEST',updated_at=?,version=2 WHERE id=?",
    (now, now, record_id)
)
rejects(lambda: db.execute(
    "UPDATE student_mission_assignments SET version=3 WHERE id=?", (record_id,)
), "MISSION_ASSIGNMENT_TERMINAL")
rejects(lambda: db.execute("DELETE FROM student_mission_assignments WHERE id=?", (record_id,)), "MISSION_ASSIGNMENT_DELETE_NOT_ALLOWED")
print(json.dumps({
    "kind": "PAP1227_STAGING_0149_CLONE_REHEARSAL",
    "result": "PASS",
    "sourceLedgerHead": ledger[-1],
    "migration": migration.name,
    "sha256": hashlib.sha256(raw).hexdigest(),
    "foreignKeyViolationsBefore": fk_before,
    "foreignKeyViolationsAfter": fk_after,
    "preexistingProtectedRowsPreserved": counts_before == counts_after,
    "newTableRowsBeforeFixture": 0,
    "guardTriggers": len(trigger_names),
    "tests": ["wrong_affiliation_denied", "valid_clone_affiliation_allowed",
              "duplicate_active_denied", "cancel_retained",
              "terminal_change_denied", "physical_delete_denied"],
    "remoteStagingMutations": False,
}))
db.close()
