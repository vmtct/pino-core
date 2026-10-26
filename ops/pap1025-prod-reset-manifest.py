#!/usr/bin/env python3
"""Build audit-only manifest for founder-scoped minimal reset. NEVER invokes Cloudflare, never emits live SQL."""
import json,hashlib,sqlite3,pathlib,argparse
def _required_audit_dir():
    parser=argparse.ArgumentParser(description='Strictly OFFLINE SQLite rehearsal; never connects to Production')
    parser.add_argument('--audit-dir',required=True,help='Local directory with schema-only SQL and audit manifest')
    return parser.parse_args().audit_dir
root=pathlib.Path(_required_audit_dir())
m=json.loads((root/'production-minimal-reset-fk-review.json').read_text())
t=set(m['candidate_wipe_tables'])|{'bills','bill_items'}
protected=set(m['protected_tables'])-{'bills','bill_items'}
db=sqlite3.connect(':memory:');db.executescript((root/'prod-schema-no-data.sql').read_text(encoding='utf8'))
guards=[{'name':n,'table':tbl,'sql_sha256':hashlib.sha256(sql.encode('utf8')).hexdigest()} for n,tbl,sql in db.execute("SELECT name,tbl_name,sql FROM sqlite_master WHERE type='trigger'") if tbl in t and 'BEFORE DELETE' in sql.upper() and 'RAISE(' in sql.upper() and 'WHEN' not in sql.upper()]
guards=sorted(guards,key=lambda a:a['name'])
assert len(guards)==78, 'GUARD_INVENTORY_DRIFT'
assert len(t)==101 and len(protected)==39
out={
'kind':'PAP1017_PROD_RESET_AUDIT_MANIFEST','admission':'HOLD_NOT_APPROVED_FOR_LIVE',
'created_from':'Historical Production schema-only plus read-only live table names',
'target':{'account_id':'952c3c8a236f8e4cbcf6ee10b86ad70c','d1_database_name':'pino-core-prod','database_id':'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71'},
'live_execution':False,'prod_mutation':False,'drop_trigger_in_production_authorized':False,
'required_preflight':{'live_schema_exact_fingerprint':True,'writer_lease_and_pause':True,'PAP185_release_permit':True,'immutable_trigger_original_sql_digest':True,'fresh_time_travel_recovery_bookmark':True,'preserved_user_role_identity_hashes':True,'payment_bill_archive':True,'nonempty_fixture_rehearsal':True,'correct_migration_0137_to_0141_admission':True,'same_transaction_trigger_restore':True,'post_reset_login_denial_acl_and_FK_acceptance':True},
'candidate_wipe_tables':sorted(t),'protected_table_fingerprints_required':sorted(protected),'simulated_immutable_delete_guards':guards,
'counts':{'wipe_table_count':len(t),'protected_table_count':len(protected),'guard_count':len(guards)},
'guard_reality':'All guards intentionally block normal DELETE; simulation only. A production operator must be independently authorized and must not use this audit file to bypass runtime protections.',
'no_schema_change_no_auth_change_default':True
}
p=root/'production-reset-terminal-audit-manifest.json'
p.write_text(json.dumps(out,sort_keys=True,indent=2),encoding='utf8')
print(json.dumps({'file':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'wipe':len(t),'protected':len(protected),'guards':len(guards),'execution':out['admission']},indent=2))
