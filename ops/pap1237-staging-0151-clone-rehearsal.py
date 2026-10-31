"""PAP-1237: exact 0151 Billing migration on a read-only private Staging D1 clone.
Usage: py -3 ops/pap1237-staging-0151-clone-rehearsal.py PRIVATE_EXPORT.sql migration-0151.sql
Does not run against remote D1. Do not print or commit raw export, identifiers or financial PII.
"""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

source = Path(sys.argv[1])
migration = Path(sys.argv[2])
assert migration.name == "0151_open_studio_walkin_billing.sql", "Wrong migration"
db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
db.execute("PRAGMA foreign_keys=OFF")
pending = ""
with source.open(encoding="utf-8-sig") as f:
    for line in f:
        pending += line
        if sqlite3.complete_statement(pending):
            db.executescript(pending)
            pending = ""
assert not pending.strip(), "Incomplete private Staging SQL dump"
db.execute("PRAGMA foreign_keys=ON")
ledger = [r["name"] for r in db.execute("SELECT name FROM d1_migrations ORDER BY id")]
assert ledger and ledger[-1] == "0150_open_studio_parent_center_proofs.sql", "Staging D1 ledger is not 0150"
assert not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='open_studio_walkin_bill_items'").fetchone()
protected = ("centers", "access_users", "parent_users", "student_profiles", "subscriptions",
             "bills", "bill_items", "specialty_bill_items", "payment_transactions", "audit_events",
             "open_studio_parent_center_proofs")
before = {table: db.execute("SELECT count(*) FROM "+table).fetchone()[0] for table in protected}
financial_before = db.execute(
    "SELECT COALESCE(SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END),0)"
    " FROM payment_transactions WHERE status='CONFIRMED'").fetchone()[0]
fk_before = len(db.execute("PRAGMA foreign_key_check").fetchall())
assert fk_before == 0, "Staging clone already has broken FK"
raw = migration.read_bytes()
db.executescript(raw.decode("utf-8"))
after = {table: db.execute("SELECT count(*) FROM "+table).fetchone()[0] for table in protected}
fk_after = len(db.execute("PRAGMA foreign_key_check").fetchall())
assert before == after and fk_after == 0, "0151 mutated historical rows or introduced FK violations"
assert db.execute("SELECT count(*) FROM open_studio_walkin_bill_items").fetchone()[0] == 0
assert financial_before == db.execute(
    "SELECT COALESCE(SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END),0)"
    " FROM payment_transactions WHERE status='CONFIRMED'").fetchone()[0]

def uid(n):
    return "01999999-0000-7000-8000-" + f"{n:012d}"
def reject(fn, match):
    try:
        fn()
    except sqlite3.IntegrityError as e:
        assert match in str(e), (match,str(e))
        return
    raise AssertionError("Expected guard: "+match)

now = "2026-10-31T01:00:00.000Z"
older = "2026-10-30T01:00:00.000Z"
actor = db.execute("SELECT id FROM access_users ORDER BY id LIMIT 1").fetchone()
center = db.execute("SELECT id FROM centers WHERE status='active' ORDER BY id LIMIT 1").fetchone()
assert actor is not None and center is not None
parent,contact,proof,bill,item = [uid(n) for n in range(401,406)]
db.execute("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version)"
           " VALUES(?,'PAP1237 CLONE ONLY','ACTIVE',?,?,1)",(parent,older,older))
db.execute("INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at)"
           " VALUES(?,?,'EMAIL','pap1237-clone-only@example.invalid',1,?,?)",(contact,parent,older,older))
db.execute("INSERT INTO open_studio_parent_center_proofs(id,parent_user_id,center_id,verified_contact_id,method,verified_by_user_id,verified_at,request_id)"
           " VALUES(?,?,?,?,'VERIFIED_CONTACT_ONSITE',?,?,?)",(proof,parent,center["id"],contact,actor["id"],older,uid(406)))
db.execute("INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,created_at,updated_at)"
           " VALUES(?,?,'VND',0,?,?)",(bill,parent,now,now))
insert = ("INSERT INTO open_studio_walkin_bill_items"
          "(id,bill_id,center_id,parent_user_id,parent_center_proof_id,path_code,child_name,created_by_user_id,created_at)"
          " VALUES(?,?,?,?,?,'LPA','PAP1237 CLONE ONLY',?,?)")
valid=(item,bill,center["id"],parent,proof,actor["id"],now)
reject(lambda: db.execute(insert,(uid(410),bill,uid(411),parent,proof,actor["id"],now)),
       "OS_BILL_UNVERIFIED_CENTER")
db.execute(insert,valid)
reject(lambda: db.execute(insert,(uid(412),bill,center["id"],parent,proof,actor["id"],now)),
       "UNIQUE constraint failed")
assert db.execute("SELECT unit_price_minor FROM open_studio_walkin_bill_items WHERE id=?",(item,)).fetchone()[0] == 190000
reject(lambda: db.execute("UPDATE open_studio_walkin_bill_items SET path_code='PH' WHERE id=?",(item,)),
       "OS_BILL_ITEM_IMMUTABLE")
reject(lambda: db.execute("DELETE FROM open_studio_walkin_bill_items WHERE id=?",(item,)),
       "OS_BILL_ITEM_IMMUTABLE")
def transaction(n,kind,amount):
    db.execute("INSERT INTO payment_transactions(id,bill_id,transaction_kind,amount_minor,occurred_at,method,reference,note,status,created_by_user_id,created_at,updated_at)"
      " VALUES(?,?,?,?,?,'CASH',NULL,NULL,'CONFIRMED',?,?,?)",
      (uid(n),bill,kind,amount,now,actor["id"],now,now))
transaction(413,"PAYMENT",190000)
reject(lambda: transaction(414,"PAYMENT",1),"BILLING_PAYMENT_EXCEEDS_BALANCE")
transaction(415,"REFUND",190000)
reject(lambda: transaction(416,"REFUND",1),"BILLING_REFUND_EXCEEDS_COLLECTED")
assert db.execute("SELECT count(*) FROM student_profiles").fetchone()[0] == before["student_profiles"]
assert db.execute("SELECT count(*) FROM subscriptions").fetchone()[0] == before["subscriptions"]
print(json.dumps({
 "kind":"PAP1237_STAGING_0151_PRIVATE_CLONE_REHEARSAL",
 "result":"PASS","previousHead":ledger[-1],"migration":migration.name,
 "sha256":hashlib.sha256(raw).hexdigest(),
 "sourceExportSha256":hashlib.sha256(source.read_bytes()).hexdigest(),
 "foreignKeyViolationsBefore":fk_before,"foreignKeyViolationsAfter":fk_after,
 "protectedRowsPreserved":before==after,"historicalFinancialBalancePreserved":True,
 "newRowsBeforeFixture":0,"remoteStagingMutations":False,"cloneOnly":True,
 "negativeScenarios":["foreign_center_denied","duplicate_bill_denied","immutable_item",
 "overpayment_denied","excess_refund_denied","no_synthetic_student_or_subscription"]
},sort_keys=True))
db.close()
