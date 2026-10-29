"""PAP-1162: isolated in-memory rehearsal of exact 0147 on read-only Cloudflare D1 Staging export.
Never prints personal rows; do not put a staging export in git.
Usage: py -3 ops/pap1162-clone-rehearsal.py <private-staging-export.sql>
"""
import hashlib,json,sqlite3,sys
from pathlib import Path

source=Path(sys.argv[1])
migration=Path(__file__).resolve().parents[1]/"migrations"/"0147_open_studio_walkin_passes.sql"
db=sqlite3.connect(":memory:")
db.row_factory=sqlite3.Row
db.execute("PRAGMA foreign_keys=OFF")
buf=""
with source.open(encoding="utf-8") as dump:
    for line in dump:
        buf+=line
        if sqlite3.complete_statement(buf):
            db.executescript(buf)
            buf=""
if buf.strip(): raise RuntimeError("Incomplete D1 export")
db.execute("PRAGMA foreign_keys=ON")
ledger=[r["name"] for r in db.execute("SELECT name FROM d1_migrations ORDER BY id")]
if len(sys.argv)>2:
    Path(sys.argv[2]).write_text(json.dumps([{"success":True,"results":[{"name":name} for name in ledger]}]),encoding="utf-8")
assert ledger[-1]=="0146_workforce_shift_note_only_edit.sql",(ledger[-1],"unexpected staging ledger head")
assert "0147_open_studio_walkin_passes.sql" not in ledger
protected=("SELECT (SELECT count(*) FROM access_users) users,"
"(SELECT count(*) FROM access_role_assignments) grants,"
"(SELECT count(*) FROM parent_users) parents,"
"(SELECT count(*) FROM student_profiles) students,"
"(SELECT count(*) FROM subscriptions) subscriptions,"
"(SELECT coalesce(sum(quantity_delta),0) FROM service_unit_movements) units,"
"(SELECT count(*) FROM enrollments) enrollments")
before=tuple(db.execute(protected).fetchone())
fk_before=len(db.execute("PRAGMA foreign_key_check").fetchall())
assert fk_before==0, "Staging export already has FK errors"
names=["open_studio_walkin_pass_batches","open_studio_walkin_passes","open_studio_walkin_pass_events"]
for name in names:
    assert not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(name,)).fetchone()
db.executescript(migration.read_text(encoding="utf-8"))
after=tuple(db.execute(protected).fetchone())
fk_after=len(db.execute("PRAGMA foreign_key_check").fetchall())
assert fk_after==0,"Foreign key violation after 0147"
assert before==after, "Protected data changed"
for name in names:
    assert db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(name,)).fetchone()
assert db.execute("SELECT count(*) FROM open_studio_walkin_passes").fetchone()[0]==0
assert db.execute("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_os_walkin_one_active_parent'").fetchone()
triggers=[r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'os_walkin_%'")]
assert len(triggers)>=5
print(json.dumps({"kind":"PAP1162_D1_STAGING_CLONE_REHEARSAL","result":"PASS","stagingLedgerHeadBefore":ledger[-1],"stagingAppliedCountBefore":len(ledger),"migration":migration.name,"migrationSha256":hashlib.sha256(migration.read_bytes()).hexdigest(),"foreignKeyCheckBefore":fk_before,"foreignKeyCheckAfter":fk_after,"protectedRowCountsPreserved":True,"newPassRows":0,"newTables":len(names),"newTriggers":len(triggers),"liveStagingMutation":False}))
db.close()
