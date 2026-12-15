#!/usr/bin/env python3
"""OFFLINE ONLY: prototype business-reset preserving auth/role identities. NEVER connects to Cloudflare."""
import sqlite3,json,hashlib,uuid,argparse
from pathlib import Path
import argparse
def _required_audit_dir():
    parser=argparse.ArgumentParser(description='Strictly OFFLINE SQLite rehearsal; never connects to Production')
    parser.add_argument('--audit-dir',required=True,help='Local directory with schema-only SQL and audit manifest')
    return parser.parse_args().audit_dir
p=Path(_required_audit_dir())
m=json.loads((p/'production-minimal-reset-fk-review.json').read_text())
tables=set(m['candidate_wipe_tables'])|{'bill_items','bills'}
keep=set(m['protected_tables'])-{'bill_items','bills'}
assert not tables & keep
assert {'access_users','access_role_assignments','access_roles','centers','workforce_staff_members','parent_users'}.isdisjoint(tables)
s=(p/'prod-schema-no-data.sql').read_text(encoding='utf8')
db=sqlite3.connect(':memory:')
db.executescript(s)
db.execute('PRAGMA foreign_keys=ON')
q=lambda n:'"'+n.replace('"','""')+'"'
# Read only extracted schema: build dependencies child->parent; skip self links. Break single reversible business-only loop by nulling source_attendance_id.
edges={}
for t in tables:
    edges[t]=[(e[2],e[3],e[6]) for e in db.execute(f'PRAGMA foreign_key_list({q(t)})') if e[2] in tables]
break_link={('session_participations','attendance_records','source_attendance_id')}
deps={t:set() for t in tables}
for child in tables:
    for parent,col,on_delete in edges[child]:
        if parent!=child and (child,parent,col) not in break_link:deps[parent].add(child)
ordered=[]
while deps:
    ready=sorted(x for x,v in deps.items() if not v)
    if not ready: raise RuntimeError('CYCLE_HOLD: '+','.join(sorted(deps)))
    ordered.extend(ready)
    for t in ready: del deps[t]
    for v in deps.values():v.difference_update(ready)
# Pre-reset keep empty or synthetic identities; never derive actual user data from Production.
mk=lambda i:'00000000-0000-7000-8000-'+format(i,'012x')
seed=[
 ('centers',dict(id=mk(1),center_key='test-pino',display_name='Test Center',time_zone='Asia/Ho_Chi_Minh',status='active',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('workforce_staff_members',dict(id=mk(2),display_label='Synthetic Staff',status='active',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('access_users',dict(id=mk(3),staff_member_id=mk(2),status='active',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('access_roles',dict(id=mk(4),role_key='SYNTHETIC_OWNER',display_name='Synthetic Role',role_type='system',status='active',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('access_role_assignments',dict(id=mk(5),user_id=mk(3),role_id=mk(4),scope_type='CENTER',scope_id=mk(1),effective_from='2020-01-01T00:00:00Z',status='active',created_at='2020-01-01T00:00:00Z')),
 ('student_profiles',dict(id=mk(6),display_name='Synthetic Learner',birth_year=2018,birth_precision='YEAR_ONLY',version=1,status='ACTIVE',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
]
errors=[]
for t,v in seed:
    cols=list(v)
    try:
        db.execute(f"INSERT INTO {q(t)}({','.join(q(c) for c in cols)}) VALUES ({','.join('?' for c in cols)})",tuple(v[c] for c in cols))
    except Exception as e: errors.append({'table':t,'reason':str(e)})
if errors: raise RuntimeError('SEED_HOLD '+json.dumps(errors))
# Nonempty relationship fixture: paid subscription, predecessor chain, bill, class, session, shift and timekeeping.
more=[
 ('parent_users',dict(id=mk(7),display_name='Synthetic Parent',status='ACTIVE',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z',version=1)),
 ('path_programs',dict(id=mk(8),code='art',display_name='Art',status='ACTIVE',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('product_plans',dict(id=mk(9),cadence=2,term_weeks=12,list_price_minor=130000000,currency='VND',enabled=1,badge='STANDARD',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('learning_spaces',dict(id=mk(10),center_id=mk(1),code='room-a',display_name='Art room',optimal_concurrent_capacity=10,hard_concurrent_capacity=12,status='ACTIVE',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('terms',dict(id=mk(11),center_id=mk(1),code='term1',display_name='Term 1',start_date='2026-10-01',end_date='2026-12-31',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('term_weeks',dict(id=mk(12),term_id=mk(11),code='week1',ordinal=1,start_date='2026-10-26',end_date='2026-11-01',rhythm_key='W1',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('subscriptions',dict(id=mk(13),student_profile_id=mk(6),path_program_id=mk(8),lifecycle='ACTIVE',service_starts_on='2026-10-01',weekly_session_commitment=2,activated_at='2026-10-01T00:00:00Z',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z',product_plan_id=mk(9),term_weeks=12,contractual_starts_on='2026-10-01',contractual_ends_on='2026-12-24')),
 ('subscriptions',dict(id=mk(14),student_profile_id=mk(6),path_program_id=mk(8),lifecycle='ACTIVE',service_starts_on='2026-10-08',weekly_session_commitment=2,predecessor_subscription_id=mk(13),transition_kind='RENEWAL',activated_at='2026-10-08T00:00:00Z',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z',product_plan_id=mk(9),term_weeks=12,contractual_starts_on='2026-10-01',contractual_ends_on='2026-12-24')),
 ('guardian_relationships',dict(id=mk(22),student_id=mk(6),parent_user_id=mk(7),relationship_type='PARENT',is_primary_guardian=1,status='ACTIVE',effective_from='2019-01-01T00:00:00Z',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z',version=1)),
 ('bills',dict(id=mk(15),payer_parent_user_id=mk(7),currency='VND',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('bill_items',dict(id=mk(16),bill_id=mk(15),product_plan_id=mk(9),student_profile_id=mk(6),subscription_id=mk(14),quantity=1,unit_price_minor=130000000,description_snapshot='Synthetic membership bill',created_at='2020-01-01T00:00:00Z')),
 ('running_classes',dict(id=mk(17),center_id=mk(1),path_program_id=mk(8),learning_space_id=mk(10),operational_name='Synthetic class',weekday_iso=1,window_starts_local='18:00',window_ends_local='19:30',delivery_topology='FIXED_COHORT',optimal_concurrent_capacity=10,hard_concurrent_capacity=12,created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('workforce_shift_templates',dict(id=mk(18),center_id=mk(1),code='evening',display_label='Evening',start_local_time='18:00',end_local_time='21:00',status='ACTIVE',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('workforce_shift_assignments',dict(id=mk(19),staff_member_id=mk(2),center_id=mk(1),work_date='2026-10-26',shift_template_id=mk(18),term_week_id=mk(12),status='ACTIVE',assigned_by_user_id=mk(3),assigned_at='2026-10-25T00:00:00Z',coverage_decided_by_user_id=mk(3),coverage_decided_at='2026-10-25T00:00:00Z',effective_start_local='2026-10-26T18:00',effective_end_local='2026-10-26T21:00',coverage_source_json=json.dumps({'sourceType':'SHIFT_TEMPLATE','shiftTemplateId':mk(18)}),created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('workforce_timekeeping_sessions',dict(id=mk(20),staff_member_id=mk(2),center_id=mk(1),assignment_id=mk(19),work_date='2026-10-26',status='OPEN',check_in_at='2026-10-26T11:00:00Z',created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z')),
 ('sessions',dict(id=mk(21),center_id=mk(1),path_program_id=mk(8),learning_space_id=mk(10),running_class_id=mk(17),running_class_version=1,resolver_version='v1',delivery_topology='FIXED_COHORT',local_date='2026-10-26',scheduled_starts_local='2026-10-26T18:00',scheduled_ends_local='2026-10-26T19:30',scheduled_starts_at='2026-10-26T11:00:00Z',scheduled_ends_at='2026-10-26T12:30:00Z',learning_space_optimal_concurrent_capacity=10,learning_space_hard_concurrent_capacity=12,optimal_concurrent_capacity=10,hard_concurrent_capacity=12,time_zone='Asia/Ho_Chi_Minh',created_by_user_id=mk(3),created_at='2020-01-01T00:00:00Z',updated_at='2020-01-01T00:00:00Z'))
]
for t,v in more:
    desired_activation=v.get('activated_at') if t=='subscriptions' else None
    if t=='subscriptions': v={**v,'lifecycle':'DRAFT','activated_at':None}
    cols=list(v)
    try:
        db.execute(f"INSERT INTO {q(t)}({','.join(q(c) for c in cols)}) VALUES ({','.join('?' for c in cols)})",tuple(v[c] for c in cols))
        if t=='subscriptions':
            db.execute('INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES (?,?,?,?,?)',(mk(60 if v['id']==mk(13) else 61),v['id'],'PURCHASED',24,'2026-10-01T00:00:00Z'))
            db.execute('UPDATE subscriptions SET lifecycle=?,activated_at=? WHERE id=?',('ACTIVE',desired_activation,v['id']))
    except Exception as e:
        raise RuntimeError('NONEMPTY_FIXTURE_ERROR '+t+': '+str(e)) from e
db.commit()
fixture_before={t:db.execute('SELECT COUNT(*) FROM '+q(t)).fetchone()[0] for t in ('student_profiles','subscriptions','service_unit_movements','bills','bill_items','running_classes','sessions','guardian_relationships','workforce_shift_assignments','workforce_timekeeping_sessions','access_users','access_role_assignments','centers')}
assert all(v>0 for v in fixture_before.values()), 'NONEMPTY_FIXTURE_REQUIRED'
# Negative control: Production's canonical identity guard must block an ordinary Student delete.
try:
    db.execute('DELETE FROM student_profiles WHERE id=?',(mk(6),))
    raise AssertionError('STUDENT_GUARD_UNEXPECTEDLY_BYPASSED')
except sqlite3.IntegrityError as exc:
    assert 'CANONICAL_IDENTITY_DELETE_FORBIDDEN' in str(exc)
db.rollback()
def fingerprint(t):
    rows=[list(row) for row in db.execute('SELECT * FROM '+q(t)+' ORDER BY 1')]
    return (len(rows),hashlib.sha256(json.dumps(rows,default=str).encode()).hexdigest())
preserved={t:fingerprint(t) for t in sorted(keep)}
assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
def all_fks_valid():
    failures=db.execute('PRAGMA foreign_key_check').fetchall()
    if failures:raise RuntimeError('FK_CHECK_FAIL '+repr(failures[:8]))
try:
    db.execute('BEGIN')
    # ISOLATED REHEARSAL ONLY. Simulate restoring every immutable business DELETE guard.
    immutable_guards=[
       (name,tbl,sql) for name,tbl,sql in db.execute("SELECT name,tbl_name,sql FROM sqlite_master WHERE type='trigger'")
       if tbl in tables and 'BEFORE DELETE' in sql.upper() and 'RAISE(' in sql.upper() and 'WHEN' not in sql.upper()
    ]
    assert any(g[0]=='student_profile_delete_guard' for g in immutable_guards)
    trigger_hashes={name:hashlib.sha256(sql.encode('utf8')).hexdigest() for name,tbl,sql in immutable_guards}
    for name,tbl,sql in immutable_guards: db.execute('DROP TRIGGER '+q(name))
    db.execute('PRAGMA defer_foreign_keys=ON')
    db.execute('UPDATE session_participations SET source_attendance_id=NULL WHERE source_attendance_id IS NOT NULL')
    # Self-FKs are deferred; do not UPDATE immutable business rows as a deletion workaround.
    selfnull=[]
    for t in ordered:
        try:db.execute('DELETE FROM '+q(t))
        except Exception as exc:raise RuntimeError(f'RESET_BLOCKED_TABLE={t} error={exc}') from exc
    for name,tbl,sql in immutable_guards: db.execute(sql)
    restored={name:hashlib.sha256(sql.encode('utf8')).hexdigest() for name,sql in db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger'") if name in trigger_hashes}
    assert restored==trigger_hashes, 'IMMUTABLE_DELETE_GUARD_RESTORE_MISMATCH'
    all_fks_valid()
    assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
    assert all(db.execute('SELECT COUNT(*) FROM '+q(t)).fetchone()[0]==0 for t in tables)
    after={t:fingerprint(t) for t in sorted(keep)}
    assert preserved==after, 'PROTECTED_TABLE_CHANGED'
    db.commit()
except Exception:
    db.rollback()
    raise
result={'mode':'ISOLATED_SQLITE_ONLY','status':'PASS','schema_tables':m['schema_table_count'],'wipe_tables_tested':len(tables),'protected_tables_tested':len(keep),'synthetic_preserved_users':db.execute('SELECT COUNT(*) FROM access_users').fetchone()[0],'synthetic_preserved_role_assignments':db.execute('SELECT COUNT(*) FROM access_role_assignments').fetchone()[0],'synthetic_student_after':db.execute('SELECT COUNT(*) FROM student_profiles').fetchone()[0],'fk_violations':len(db.execute('PRAGMA foreign_key_check').fetchall()),'ordered_tables':ordered,'self_references_cleared':selfnull,'production_mutation':False,'nonempty_fixture_counts_before':fixture_before,'immutable_business_delete_guards_dropped_and_restored':len(immutable_guards),'student_delete_denied_without_maintenance_waiver':True,'student_delete_guard_restored_after_maintenance_waiver':True,'known_live_preconditions':['parent_auth_sessions count 0','payroll_extra_time_requests count 0','payment_transactions count 0'],'live_release_ready':False}
(p/'production-reset-isolated-rehearsal-result.json').write_text(json.dumps(result,indent=2))
print(json.dumps({k:result[k] for k in ['mode','status','schema_tables','wipe_tables_tested','protected_tables_tested','synthetic_preserved_users','synthetic_preserved_role_assignments','synthetic_student_after','fk_violations','production_mutation','live_release_ready']},indent=2))
