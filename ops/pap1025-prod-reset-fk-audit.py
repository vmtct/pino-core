#!/usr/bin/env python3
"""READ-ONLY offline reset planning from schema-only Production D1 dump. Never talks to prod."""
from pathlib import Path
import sqlite3, json, argparse
def _required_audit_dir():
    parser=argparse.ArgumentParser(description='Strictly OFFLINE SQLite rehearsal; never connects to Production')
    parser.add_argument('--audit-dir',required=True,help='Local directory with schema-only SQL and audit manifest')
    return parser.parse_args().audit_dir
root=Path(_required_audit_dir())
src=root/'prod-schema-no-data.sql'
live_path=root/'prod-live-table-names-20261026.json'
conn=sqlite3.connect(':memory:')
conn.executescript(src.read_text(encoding='utf-8'))
tables={row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
live=set(json.loads(live_path.read_text())['table_names'])
edges=[]
for table in sorted(tables):
    for f in conn.execute('PRAGMA foreign_key_list("'+table+'")'):
        edges.append({'child':table,'parent':f[2],'child_column':f[3],'on_delete':f[6]})
# Protection is deliberate and includes all login/auth/role surfaces, immutable finance & audit, staff identity and center identities.
hard_keep={t for t in tables if
 t.startswith(('access_','parent_','payroll_')) or t in {
 '_cf_KV','d1_migrations','audit_events','payment_transactions','bills','bill_items','command_receipts',
 'centers','workforce_staff_members','persons','person_staff_member_links',
 'zalo_oa_token_states','policy_streams','policy_versions'
 }}
roots={t for t in tables if t.startswith((
 'student_','subscription_','enrollment','house_memberships','guardian_relationships','registration',
 'classroom_','running_class','session_participations','sessions','attendance_records',
 'term_weeks','terms','workforce_shift','workforce_availability','workforce_timekeeping',
 'workforce_week_controls','workforce_staff_duty','workforce_running_class_responsibility',
 'workforce_unscheduled_checkin'
 ))}
roots-=hard_keep
# Compute FK child closure; a protected child is a hard blocker and never auto-deleted.
wipe=set(roots)
while True:
    new=wipe|{e['child'] for e in edges if e['parent'] in wipe and e['child'] not in hard_keep}
    if new==wipe: break
    wipe=new
blocked=[e for e in edges if e['parent'] in wipe and e['child'] in hard_keep]
outside_parents=sorted({e['parent'] for e in edges if e['child'] in wipe and e['parent'] in hard_keep})
# Kahn topological plan (child before parent) - cycles must be reviewed, not auto-bypassed.
deps={t:set() for t in wipe}
for e in edges:
    if e['child'] in wipe and e['parent'] in wipe and e['parent']!=e['child']:
        deps[e['parent']].add(e['child'])
ordered=[]
while deps:
    ready=sorted(t for t,children in deps.items() if not children)
    if not ready: break
    ordered.extend(ready)
    for t in ready: del deps[t]
    for children in deps.values(): children.difference_update(ready)
self_refs=sorted({e['child'] for e in edges if e['child']==e['parent'] and e['child'] in wipe})
report={
 'mode':'PREPARE_ONLY',
 'prod_mutation':False,
 'schema_source':str(src),
 'live_table_names_source':str(live_path),
 'schema_table_count':len(tables),
 'live_table_count':len(live),
 'live_only':sorted(live-tables),
 'schema_only':sorted(tables-live),
 'protected_count':len(hard_keep),
 'protected_tables':sorted(hard_keep),
 'root_wipe_count':len(roots),
 'candidate_wipe_table_count':len(wipe),
 'candidate_wipe_tables':sorted(wipe),
 'root_wipe_tables':sorted(roots),
 'ordered_candidate_count':len(ordered),
 'remaining_cycles':sorted(deps),
 'self_fk_tables':self_refs,
 'protected_children_referencing_reset':blocked,
 'external_preserved_parents_used_by_wipe':outside_parents,
 'approval':'NOT_APPROVED_FOR_LIVE',
 'notes':'Historical schema only; no production SQL generated. Need live exact schema, synthetic fixture, user/role count checks and financial/audit scope review.'
}
out=root/'production-minimal-reset-fk-review.json'
out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({k:report[k] for k in ['schema_table_count','live_table_count','live_only','schema_only','protected_count','root_wipe_count','candidate_wipe_table_count','ordered_candidate_count','remaining_cycles','self_fk_tables','protected_children_referencing_reset','external_preserved_parents_used_by_wipe','approval']},ensure_ascii=False,indent=2))
print('Saved',out)
