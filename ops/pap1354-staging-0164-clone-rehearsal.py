"""PAP-1354 / Epic PAP-1097: PRIVATE real-Staging D1 0163->0164 in-memory rehearsal.
Usage: python ops/pap1354-staging-0164-clone-rehearsal.py PRIVATE_EXPORT.sql migrations/0164_pinoria_self_item_loadout.sql
Never prints PII or export SQL. Zero remote D1 writes; not a deployment gate.
"""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

assert len(sys.argv) == 3, "private export and migration required"
source = Path(sys.argv[1]).resolve()
migration = Path(sys.argv[2]).resolve()
assert "pino-private" in {p.lower() for p in source.parts}, "export must be private"
assert migration.name == "0164_pinoria_self_item_loadout.sql", "wrong migration filename"
assert source != migration
sql = migration.read_bytes()
sha = hashlib.sha256(sql).hexdigest()
assert sha == "e712fed60bb5b36b3685e16b1183f0d3a86557810d620215202bd564745de397", "migration draft bytes changed"

db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
db.execute("PRAGMA foreign_keys=OFF")
db.executescript(source.read_text(encoding="utf-8-sig"))
db.execute("PRAGMA foreign_keys=ON")
assert db.execute("PRAGMA foreign_keys").fetchone()[0] == 1

ledger = [row["name"] for row in db.execute("SELECT name FROM d1_migrations ORDER BY id")]
assert ledger[-1] == "0163_open_studio_walkin_e_pass_evidence.sql", "source is not actual Staging 0163"
assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='pinoria_self_loadouts'").fetchone()
before_fk = db.execute("PRAGMA foreign_key_check").fetchall()
assert len(before_fk) == 0, "preexisting FK violations"

def object_map():
    return {
        (r["type"], r["name"]): r["sql"]
        for r in db.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")
    }

def table_digest(name):
    safe = '"' + name.replace('"', '""') + '"'
    records = []
    for row in db.execute("SELECT * FROM " + safe):
        record = {k: (v.hex() if isinstance(v, bytes) else v) for k, v in dict(row).items()}
        records.append(json.dumps(record, sort_keys=True, default=str, separators=(",", ":")))
    h = hashlib.sha256()
    for payload in sorted(records):
        h.update(payload.encode("utf-8"))
        h.update(b"\n")
    return len(records), h.hexdigest()

before_objects = object_map()
tables = [name for (kind, name) in before_objects if kind == "table"]
before_data = {name: table_digest(name) for name in tables}

db.executescript("BEGIN IMMEDIATE;\n" + sql.decode("utf-8") + "\nCOMMIT;")
after_fk = db.execute("PRAGMA foreign_key_check").fetchall()
assert not after_fk, "FK check failed after migration"
after_objects = object_map()
for key, definition in before_objects.items():
    assert after_objects.get(key) == definition, "old schema object mutated or dropped"
for name, evidence in before_data.items():
    assert table_digest(name) == evidence, "historical data altered"

expected_tables = {
    "pinoria_self_loadouts",
    "pinoria_self_loadout_slots",
    "pinoria_self_loadout_events",
    "pinoria_self_loadout_command_receipts",
}
new_tables = {name for (kind, name) in after_objects if kind == "table"} - set(tables)
assert new_tables == expected_tables, "unexpected new tables"
new_triggers = sorted(
    name for (kind, name) in after_objects if kind == "trigger" and (kind, name) not in before_objects
)
assert "pinoria_self_item_revoke_equipped_guard" in new_triggers, "missing atomic-revoke guard"
assert "pinoria_self_loadout_slots_insert_guard" in new_triggers, "missing slot insert guard"
assert "pinoria_self_loadout_receipt_insert_guard" in new_triggers, "missing CAS receipt guard"
assert "pinoria_self_loadout_slots_delete_guard" in new_triggers, "missing slot removal guard"

# Explicitly reject unaudited slot insertion on cloned real Staging data. Roll back only in memory.
probe = db.execute(
    "SELECT o.self_id, o.item_id, i.slot FROM pinoria_self_item_ownership o "
    "JOIN pinoria_items i ON i.id=o.item_id WHERE o.status='REVOKED' "
    "AND i.slot IN ('HAIR','FACE','OUTFIT','BACK','HEADWEAR','AURA_BACK','AURA_GROUND','PATH_MARK') LIMIT 1"
).fetchone()
guard_checked = False
if probe:
    actor = db.execute("SELECT id FROM access_users ORDER BY id LIMIT 1").fetchone()
    assert actor, "no actor fixture"
    db.execute("SAVEPOINT pap1354_guard")
    try:
        db.execute("INSERT INTO pinoria_self_loadouts(self_id,version,last_command_key_hash,updated_at,updated_by_user_id) VALUES(?,0,NULL,?,?)",
                   (probe["self_id"], "2026-11-03T09:30:00.000Z", actor["id"]))
        try:
            db.execute(
                "INSERT INTO pinoria_self_loadout_slots(self_id,slot,item_id,loadout_version,item_revision,display_name_snapshot,"
                "asset_key_snapshot,asset_mime_type_snapshot,asset_sha256_snapshot,position_x_snapshot,position_y_snapshot,"
                "scale_snapshot,rotation_degrees_snapshot) VALUES(?,?,?,1,1,'rehearsal','pinoria/item/uploads/probe.png',"
                "'image/png',?,0,0,1,0)",
                (probe["self_id"], probe["slot"], probe["item_id"], "a" * 64),
            )
            raise AssertionError("missing receipt / revoked ownership was unexpectedly accepted")
        except sqlite3.IntegrityError:
            guard_checked = True
    finally:
        db.execute("ROLLBACK TO SAVEPOINT pap1354_guard")
        db.execute("RELEASE SAVEPOINT pap1354_guard")

assert not db.execute("PRAGMA foreign_key_check").fetchall()
print(json.dumps({
    "result": "PASS", "kind": "PAP1354_PRIVATE_ACTUAL_STAGING_0164_CLONE",
    "sourceLedgerHead": ledger[-1],
    "sourceExportSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
    "migrationSha256": sha, "historicSchemaObjectsPreserved": len(before_objects),
    "historicTablesPreserved": len(tables),
    "historicRowsPreserved": sum(n for n, _ in before_data.values()),
    "newTables": len(new_tables), "newTriggers": len(new_triggers),
    "foreignKeyViolationsBefore": len(before_fk),
    "foreignKeyViolationsAfter": len(after_fk),
    "unauditedRevokedSlotInsertDenied": guard_checked,
    "remoteMutation": False, "productionMutation": False,
}, sort_keys=True))
db.close()
