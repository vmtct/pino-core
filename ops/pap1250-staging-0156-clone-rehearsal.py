"""PAP-1250: private read-only Staging D1 export -> in-memory 0156 migration rehearsal.
Usage: py -3 ops/pap1250-staging-0156-clone-rehearsal.py PRIVATE_EXPORT.sql migrations/0156_open_studio_pass_optional_shift.sql
Only prints counts, hashes and FK status. Never prints exported data or raw SQL.
"""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

assert len(sys.argv) == 3, "Requires private export and exact 0156 migration"
source = Path(sys.argv[1]).resolve()
migration = Path(sys.argv[2]).resolve()
assert migration.name == "0156_open_studio_pass_optional_shift.sql", "Wrong migration"
assert "pino-private" in [x.lower() for x in source.parts], "Export must be in private directory"
assert source != migration
db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
db.execute("PRAGMA foreign_keys = OFF")
db.executescript(source.read_text(encoding="utf-8-sig"))
db.execute("PRAGMA foreign_keys = ON")
ledger = [row["name"] for row in db.execute("SELECT name FROM d1_migrations ORDER BY id")]
assert ledger and ledger[-1] == "0153_learning_path_diary_private_evidence.sql", "Staging ledger must be 0153"
assert not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='open_studio_walkin_passes_p1250'").fetchone()

tables = [row["name"] for row in db.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
def table_count(table):
    return db.execute('SELECT count(*) FROM "'+table.replace('"','""')+'"').fetchone()[0]
def digest(table):
    rows = db.execute("SELECT * FROM "+table+" ORDER BY id")
    columns = [col[0] for col in rows.description]
    h = hashlib.sha256()
    for row in rows:
        record = dict(zip(columns, tuple(row)))
        h.update(json.dumps(record, sort_keys=True, default=str, ensure_ascii=True).encode())
        h.update(b"\n")
    return h.hexdigest()

before_counts = {t:table_count(t) for t in tables}
before_fk = len(db.execute("PRAGMA foreign_key_check").fetchall())
assert before_fk == 0, "Existing Staging FK violations; unsafe to rehearse"
pass_before = digest("open_studio_walkin_passes")
events_before = digest("open_studio_walkin_pass_events")
old_states = {row["status"]:row["count"] for row in db.execute(
    "SELECT status,count(*) AS count FROM open_studio_walkin_passes GROUP BY status")}
old_shift = db.execute(
    "SELECT count(*) FROM open_studio_walkin_passes WHERE status='CONSUMED' AND shift_id IS NOT NULL").fetchone()[0]
# Source main includes PAP-1226 0154/0155: exercise exact post-upstream order.
# These upstream migrations are NOT asserted deployed in live Staging. This is IN MEMORY.
upstream_applied = []
for filename in ("0154_pinoria_item_variant_relation.sql", "0155_pinoria_set_item_and_members.sql"):
    source_sql = (migration.parent / filename).read_text(encoding="utf-8")
    db.executescript("BEGIN IMMEDIATE;\n"+source_sql+"\nCOMMIT;\n")
    assert len(db.execute("PRAGMA foreign_key_check").fetchall()) == 0, "Upstream FK failed: "+filename
    upstream_applied.append(filename)
sql = migration.read_bytes()
db.executescript("BEGIN IMMEDIATE;\n"+sql.decode("utf-8")+"\nCOMMIT;\n")
after_fk = len(db.execute("PRAGMA foreign_key_check").fetchall())
after_tables = [row["name"] for row in db.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
after_counts = {t:table_count(t) for t in after_tables}
assert all(t in after_counts and after_counts[t]==n for t,n in before_counts.items()), "Some historical table rows changed/lost"
assert after_fk == 0, "New foreign key violations"
assert pass_before == digest("open_studio_walkin_passes"), "Pass historical rows changed"
assert events_before == digest("open_studio_walkin_pass_events"), "Pass audit events changed"
assert not db.execute("SELECT 1 FROM sqlite_master WHERE name LIKE '%_p1250'").fetchone(), "Temporary migration objects remain"
for trigger in ("os_walkin_pass_status_transition", "os_walkin_pass_identity_stable",
                "os_walkin_linked_student_guard", "os_walkin_pass_event_immutable_update",
                "os_walkin_pass_event_immutable_delete"):
    count = db.execute("SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name=?",(trigger,)).fetchone()[0]
    assert count == 1, "Lost guard: " + trigger
schema = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='open_studio_walkin_passes'").fetchone()["sql"]
assert "shift_id IS NOT NULL" not in schema, "Migration still requires a shift"
print(json.dumps({
    "result":"PASS","kind":"PAP1250_PRIVATE_0156_STAGING_CLONE_REHEARSAL",
    "sourceExportSha256":hashlib.sha256(source.read_bytes()).hexdigest(),
    "migrationSha256":hashlib.sha256(sql).hexdigest(),
    "sourceLedgerHead":ledger[-1], "simulatedPredecessorHead":upstream_applied[-1],
    "simulatedUpstreamMigrations":upstream_applied,
    "foreignKeyViolationsBefore":before_fk,"foreignKeyViolationsAfter":after_fk,
    "historicTableCountsPreserved":len(before_counts),"additionalTables":len(after_tables)-len(before_counts),"historicPassRows":before_counts["open_studio_walkin_passes"],
    "historicAuditEvents":before_counts["open_studio_walkin_pass_events"],
    "oldPassStates":old_states,"existingConsumedWithShift":old_shift,
    "passRowsByteSemanticPreserved":True,"auditHistoryByteSemanticPreserved":True,
    "remoteMutation":False,"cloneOnly":True,
},sort_keys=True))
db.close()
