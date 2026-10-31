r"""PAP-1226: exact Pinoria 0154+0155 in-memory replay on a PRIVATE real Staging D1 SQL export.

USAGE: py -3 ops/pap1226-staging-pinoria-s2-clone-rehearsal.py \
 D:\pino-private\PAP1226\staging-export.sql migrations
No remote mutations; never prints user data. Requires real Staging ledger 0153.
"""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

assert len(sys.argv) == 3, "Supply private Staging SQL export and migrations directory"
source = Path(sys.argv[1]).resolve()
folder = Path(sys.argv[2]).resolve()
assert "pino-private" in {p.lower() for p in source.parts}, "Export outside private directory"
assert folder.name == "migrations", "Migration directory invalid"
files = ["0154_pinoria_item_variant_relation.sql", "0155_pinoria_set_item_and_members.sql"]
expected_hashes = [
 "2776a34251788071a35dbff081ae40552b8606adfdf873c464a013442fd63299",
 "ee3a327921036fca82b9829abde3b266039a443b701aa204e3bd4b8a552c477d",
]
assert all(hashlib.sha256((folder/n).read_bytes()).hexdigest()==h for n,h in zip(files,expected_hashes)), "Migration bytes drift"
db=sqlite3.connect(":memory:")
db.row_factory=sqlite3.Row
db.execute("PRAGMA foreign_keys=OFF")
db.executescript(source.read_text(encoding="utf-8-sig"))
db.execute("PRAGMA foreign_keys=ON")
ledger=[x["name"] for x in db.execute("SELECT name FROM d1_migrations ORDER BY id")]
assert ledger and ledger[-1]=="0153_learning_path_diary_private_evidence.sql", "Not a real Staging 0153 export"

tables=[x["name"] for x in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
def count(t):
 return db.execute('SELECT COUNT(*) FROM "'+t.replace('"','""')+'"').fetchone()[0]
def schema(t):
 return [r["name"] for r in db.execute('PRAGMA table_info("'+t.replace('"','""')+'")')]
def digest_old_columns(t,columns):
 quoted=", ".join('"'+c.replace('"','""')+'"' for c in columns)
 values=[json.dumps(dict(row),sort_keys=True,ensure_ascii=True,default=str) for row in db.execute('SELECT '+quoted+' FROM "'+t.replace('"','""')+'"')]
 return hashlib.sha256(("\n".join(sorted(values))).encode("utf-8")).hexdigest()
counts={t:count(t) for t in tables}
guarded=["pinoria_items","pinoria_item_revisions","open_studio_walkin_passes","open_studio_walkin_pass_events",
         "access_users","access_role_assignments","parent_users","student_profiles","subscriptions","enrollments"]
columns={t:schema(t) for t in guarded}
before_hash={t:digest_old_columns(t,columns[t]) for t in guarded}
before_fk=db.execute("PRAGMA foreign_key_check").fetchall()
assert not before_fk, "Pre-existing Staging D1 FK violations"
for n in files:
 sql=(folder/n).read_text(encoding="utf-8")
 db.executescript("BEGIN IMMEDIATE;\n"+sql+"\nCOMMIT;\n")
 assert not db.execute("PRAGMA foreign_key_check").fetchall(), "FK violations after "+n
assert db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pinoria_item_set_members'").fetchone(), "SET members table missing"
for t,n in counts.items():
 assert db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(t,)).fetchone(), "Lost historical table "+t
 assert count(t)==n,"Changed historical row count "+t
for t,hash_before in before_hash.items():
 assert digest_old_columns(t,columns[t])==hash_before,"Changed historical row content "+t
for trig in ["pinoria_item_variant_guard_insert","pinoria_item_variant_guard_update",
             "pinoria_item_set_members_validate","pinoria_item_set_members_no_update",
             "pinoria_item_set_members_no_delete","pinoria_item_set_publish_insert_guard",
             "pinoria_item_set_publish_guard","pinoria_item_set_published_member_guard",
             "pinoria_item_revision_must_match_current"]:
 assert db.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?",(trig,)).fetchone(), "Lost safeguard trigger "+trig
for tmp in ["pinoria_s2_item_backup","pinoria_s2_revision_backup","pinoria_items_s2","pinoria_s2_fk_assert"]:
 assert not db.execute("SELECT 1 FROM sqlite_master WHERE name=?",(tmp,)).fetchone(), "Temporary table remains "+tmp
assert not db.execute("PRAGMA foreign_key_check").fetchall(), "Post-migration FK violations"
print(json.dumps({
 "result":"PASS","kind":"PAP1226_PINORIA_S2_REAL_STAGING_CLONE_REHEARSAL",
 "initialLedgerHead":ledger[-1],"simulatedApplied":files,
 "exportSha256":hashlib.sha256(source.read_bytes()).hexdigest(),
 "migrationSha256s":dict(zip(files,expected_hashes)),
 "protectedHistoricalTables":len(tables),"guardedContentDigests":len(guarded),
 "protectedHistoricalRowsPreserved":True,
 "openStudioPassRows":counts["open_studio_walkin_passes"],
 "pinoriaItemRows":counts["pinoria_items"],"pinoriaRevisionRows":counts["pinoria_item_revisions"],
 "foreignKeyViolationsBefore":len(before_fk),"foreignKeyViolationsAfter":0,
 "migrationGuardTriggers":9,"productionMutation":False,"remoteMutation":False,"cloneOnly":True
},sort_keys=True))
db.close()
