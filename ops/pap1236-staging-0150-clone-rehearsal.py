"""PAP-1236: read-only Staging D1 export -> private in-memory SQLite rehearsal.
Never print SQL, user/Parent identifiers or PII. The source export must be
private, never added to Git, and disposed separately after rehearsal.
"""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

source = Path(sys.argv[1])
migration = Path(__file__).resolve().parents[1] / "migrations" / "0150_open_studio_parent_center_proofs.sql"
db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
db.execute("PRAGMA foreign_keys=OFF")
pending = ""
with source.open(encoding="utf-8-sig") as stream:
    for line in stream:
        pending += line
        if sqlite3.complete_statement(pending):
            db.executescript(pending)
            pending = ""
assert not pending.strip(), "Incomplete Staging export SQL"
db.execute("PRAGMA foreign_keys=ON")
ledger = [row["name"] for row in db.execute("SELECT name FROM d1_migrations ORDER BY id")]
assert ledger and ledger[-1] == "0149_student_mission_assignments.sql", "Unexpected Staging D1 ledger head"
assert db.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='open_studio_parent_center_proofs'").fetchone()[0] == 0
protected = ("centers","access_users","parent_users","parent_contact_identifiers",
             "student_profiles","subscriptions","open_studio_walkin_passes","audit_events")
before = {name: db.execute(f"SELECT count(*) FROM {name}").fetchone()[0] for name in protected}
before_fk = len(db.execute("PRAGMA foreign_key_check").fetchall())
assert before_fk == 0, f"Staging clone FK violations before 0150: {before_fk}"
sql = migration.read_bytes()
db.executescript(sql.decode("utf-8"))
after = {name: db.execute(f"SELECT count(*) FROM {name}").fetchone()[0] for name in protected}
after_fk = len(db.execute("PRAGMA foreign_key_check").fetchall())
assert before == after and after_fk == 0, "0150 changed protected rows or created FK violations"
assert db.execute("SELECT count(*) FROM open_studio_parent_center_proofs").fetchone()[0] == 0
assert db.execute("SELECT count(*) FROM open_studio_parent_center_proof_events").fetchone()[0] == 0

def reject(action, expected):
    try:
        action()
    except sqlite3.IntegrityError as err:
        assert expected in str(err), (expected, str(err))
        return
    raise AssertionError("Missing D1 guard: " + expected)

def uid(n):
    return "01999999-0000-7000-8000-" + f"{n:012d}"

actor = db.execute("SELECT id FROM access_users ORDER BY id LIMIT 1").fetchone()
center = db.execute("SELECT id FROM centers WHERE status='active' ORDER BY id LIMIT 1").fetchone()
assert actor is not None and center is not None, "Clone has no active Center or actor"
at = "2026-10-31T01:00:00.000Z"
parent, contact, proof, request, event_id = (uid(i) for i in (301,302,303,304,305))
db.execute("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'PAP-1236 CLONE ONLY','ACTIVE',?,?,1)",(parent,at,at))
db.execute("INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at) VALUES(?,?,'EMAIL','pap1236-clone-only@example.invalid',1,NULL,?)",(contact,parent,at))
insert = ("INSERT INTO open_studio_parent_center_proofs"
          "(id,parent_user_id,center_id,verified_contact_id,method,verified_by_user_id,verified_at,request_id)"
          "VALUES(?,?,?,?,'VERIFIED_CONTACT_ONSITE',?,?,?)")
args = (proof,parent,center["id"],contact,actor["id"],at,request)
reject(lambda: db.execute(insert,args), "OS_CONTACT_NOT_VERIFIED")
db.execute("UPDATE parent_contact_identifiers SET verified_at=? WHERE id=?",(at,contact))
db.execute(insert,args)
assert db.execute("SELECT count(*) FROM open_studio_parent_center_proofs WHERE parent_user_id=? AND center_id=? AND revoked_at IS NULL",(parent,center["id"])).fetchone()[0] == 1
assert db.execute("SELECT count(*) FROM open_studio_parent_center_proofs WHERE parent_user_id=? AND center_id=?",(parent,uid(310))).fetchone()[0] == 0
reject(lambda: db.execute(insert,(uid(306),parent,center["id"],contact,actor["id"],at,request)), "UNIQUE constraint failed")
db.execute("INSERT INTO open_studio_parent_center_proof_events(id,proof_id,action,actor_user_id,at) VALUES(?,?,'VERIFIED',?,?)",(event_id,proof,actor["id"],at))
reject(lambda: db.execute("DELETE FROM open_studio_parent_center_proof_events WHERE id=?",(event_id,)), "OS_PARENT_PROOF_EVENT_IMMUTABLE")
db.execute("UPDATE open_studio_parent_center_proofs SET revoked_at=?,revoked_by_user_id=?,version=version+1 WHERE id=?",(at,actor["id"],proof))
reject(lambda: db.execute("UPDATE open_studio_parent_center_proofs SET version=version+1 WHERE id=?",(proof,)), "OS_PARENT_PROOF_REVOKED")
reject(lambda: db.execute("DELETE FROM open_studio_parent_center_proofs WHERE id=?",(proof,)), "OS_PARENT_PROOF_IMMUTABLE")
assert db.execute("SELECT count(*) FROM student_profiles").fetchone()[0] == before["student_profiles"]
assert db.execute("SELECT count(*) FROM open_studio_walkin_passes").fetchone()[0] == before["open_studio_walkin_passes"]
print(json.dumps({
  "kind":"PAP1236_STAGING_0150_PRIVATE_CLONE_REHEARSAL","result":"PASS",
  "previousHead":ledger[-1],"migration":migration.name,
  "sha256":hashlib.sha256(sql).hexdigest(),
  "sourceExportSha256":hashlib.sha256(source.read_bytes()).hexdigest(),
  "foreignKeyViolationsBefore":before_fk,"foreignKeyViolationsAfter":after_fk,
  "protectedRowsPreserved":before==after,"newProofRowsAfterMigration":0,
  "negativeScenarios":["unverified_contact_denied","duplicate_request_denied",
   "cross_center_proof_not_visible","immutable_event","revoked_proof_terminal","physical_delete_denied"],
  "remoteStagingMutations":False,"cloneOnly":True
},sort_keys=True))
db.close()
