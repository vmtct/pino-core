import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME='0105_specialty_path_archive_fence.sql';
export const TARGET_FILENAMES=[
  '0106_workforce_running_class_operational_responsibility.sql',
  '0107_workforce_shift_assignment_coverage.sql',
  '0108_workforce_staff_duty_space_instances.sql',
  '0109_workforce_legacy_teacher_responsibility_bridge.sql',
];

export function canonicalLedger(files,{includeTargets=false}={}){
  const base=files.filter(n=>/^\d{4}_.+\.sql$/.test(n)&&Number(n.slice(0,4))<=105).sort();
  if(base.at(-1)!==BASELINE_FILENAME) throw new Error('Canonical 0105 baseline drift.');
  const names=includeTargets?[...base,...TARGET_FILENAMES]:base;
  return names.map((name,i)=>({id:i+1,name}));
}
export function validateCanonicalTargetSet(files){
  const selected=files.filter(n=>/^010[6-9]_.+\.sql$/.test(n)).sort();
  if(selected.length!==TARGET_FILENAMES.length||selected.some((n,i)=>n!==TARGET_FILENAMES[i])) throw new Error('Canonical 0106-0109 migration drift: '+selected.join(', '));
  return selected;
}
export function validateIsolatedTargetSet(files){
  const sql=files.filter(n=>n.endsWith('.sql')).sort();
  if(sql.length!==TARGET_FILENAMES.length||sql.some((n,i)=>n!==TARGET_FILENAMES[i])) throw new Error('Isolated 0106-0109 set drift: '+sql.join(', '));
  return sql;
}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(r=>({id:Number(r.id),name:r.name}));}
function mismatch(a,e){if(a.length!==e.length)return true;return e.some((r,i)=>a[i]?.id!==r.id||a[i]?.name!==r.name);}
export function classifyProductionLedger(applied,files){
  const baseline=canonicalLedger(files),complete=canonicalLedger(files,{includeTargets:true});
  if(!mismatch(applied,complete)) return {state:'ALREADY_COMPLETE',head:'0109'};
  if(!mismatch(applied,baseline)) return {state:'READY',head:'0105'};
  throw new Error('Production migration ledger is neither exact 0105 baseline nor exact 0109 wave completion.');
}
export function verifyPostflight(applied,files){
  const expected=canonicalLedger(files,{includeTargets:true});
  if(mismatch(applied,expected)) throw new Error('Postflight migration ledger is not exact 0109 wave completion.');
  return {state:'PASS',head:'0109'};
}

export const REQUIRED_SCHEMA_OBJECTS={
  workforce_running_class_responsibilities:{type:'table',requires:["role_type text not null check (role_type in ('teacher','teaching_assistant'))",'running_class_id text not null references running_classes(id)','status text not null check (status in (\'active\',\'cancelled\'))']},
  idx_workforce_running_class_responsibility_active_unique:{type:'index',requires:['unique index','on workforce_running_class_responsibilities(shift_assignment_id,role_type,running_class_id)',"where status='active'"]},
  idx_workforce_running_class_responsibility_assignment:{type:'index',requires:['on workforce_running_class_responsibilities(shift_assignment_id,status)']},
  idx_workforce_running_class_responsibility_class:{type:'index',requires:['on workforce_running_class_responsibilities(running_class_id,status)']},
  workforce_running_class_responsibility_context_insert:{type:'trigger',requires:['workforce_running_class_teacher_conflict','responsibility_session_lineage','workforce_running_class_responsibility_context_invalid']},
  workforce_running_class_responsibility_cancel_only:{type:'trigger',requires:['workforce_running_class_responsibility_immutable','workforce_running_class_responsibility_invalid_transition']},
  workforce_running_class_responsibility_no_delete:{type:'trigger',requires:['workforce_running_class_responsibility_delete_forbidden']},
  workforce_shift_assignments:{type:'table',requires:["coverage_mode text not null default 'full_shift'",'effective_start_local text','effective_end_local text','coverage_source_json text','coverage_decided_by_user_id text references access_users(id)','coverage_decided_at text']},
  workforce_shift_assignment_cancel_only:{type:'trigger',requires:['workforce_assignment_immutable','workforce_assignment_cancel_only']},
  workforce_shift_coverage_insert_guard:{type:'trigger',requires:['workforce_shift_coverage_range_pair_required','workforce_shift_coverage_outside_template','workforce_shift_coverage_decision_required','workforce_classroom_coverage_invalid']},
  workforce_shift_coverage_immutable:{type:'trigger',requires:['workforce_shift_coverage_immutable']},
  workforce_staff_duty_instances:{type:'table',requires:["target_type text not null check (target_type='space')","dedupe_scope text not null check (dedupe_scope='shift_space')",'shift_assignment_id text not null references workforce_shift_assignments(id)']},
  idx_workforce_staff_duty_instances_staff_date:{type:'index',requires:['on workforce_staff_duty_instances(staff_member_id,center_id,work_date)']},
  workforce_staff_duty_instance_context_insert:{type:'trigger',requires:['workforce_staff_duty_shift_context_invalid','workforce_staff_duty_space_center_mismatch']},
  workforce_staff_duty_instance_immutable_update:{type:'trigger',requires:['workforce_staff_duty_instance_immutable']},
  workforce_staff_duty_instance_immutable_delete:{type:'trigger',requires:['workforce_staff_duty_instance_immutable']},
  workforce_staff_duty_instance_sources:{type:'table',requires:['duty_instance_id text not null references workforce_staff_duty_instances(id)','responsibility_id text not null references workforce_running_class_responsibilities(id)','root_session_id text not null references sessions(id)','learning_space_id text not null references learning_spaces(id)']},
  idx_workforce_staff_duty_instance_sources_instance:{type:'index',requires:['on workforce_staff_duty_instance_sources(duty_instance_id,running_class_id,session_id)']},
  workforce_staff_duty_instance_source_context_insert:{type:'trigger',requires:['workforce_staff_duty_source_lineage_not_unique','workforce_staff_duty_source_outside_assignment_coverage','workforce_staff_duty_source_target_mismatch']},
  workforce_staff_duty_instance_source_immutable_update:{type:'trigger',requires:['workforce_staff_duty_source_immutable']},
  workforce_staff_duty_instance_source_immutable_delete:{type:'trigger',requires:['workforce_staff_duty_source_immutable']},
  workforce_shift_role_teacher_lineage_authority_insert:{type:'trigger',requires:['workforce_shift_role_session_invalid','workforce_running_class_teacher_conflict']},
  workforce_running_class_responsibility_legacy_sources:{type:'table',requires:['responsibility_id text not null references workforce_running_class_responsibilities(id)','legacy_role_assignment_id text primary key not null references workforce_shift_role_assignments(id)','migrated_by_user_id text not null references access_users(id)','migrated_at text not null']},
  idx_workforce_running_class_responsibility_legacy_sources_responsibility:{type:'index',requires:['on workforce_running_class_responsibility_legacy_sources(responsibility_id)']},
  workforce_running_class_responsibility_legacy_source_insert_guard:{type:'trigger',requires:['workforce_legacy_teacher_bridge_context_invalid']},
  workforce_running_class_responsibility_legacy_source_immutable_update:{type:'trigger',requires:['workforce_legacy_teacher_bridge_immutable']},
  workforce_running_class_responsibility_legacy_source_immutable_delete:{type:'trigger',requires:['workforce_legacy_teacher_bridge_immutable']},
};
export const REQUIRED_SCHEMA_NAMES=Object.keys(REQUIRED_SCHEMA_OBJECTS);
const normSql=s=>String(s??'').toLowerCase().replace(/\s+/g,' ').trim();
export function verifySchema(payload){
  const rows=normalizeRows(payload),byName=new Map(rows.map(r=>[r.name,r]));
  const missing=REQUIRED_SCHEMA_NAMES.filter(n=>!byName.has(n));if(missing.length)throw new Error('Required 0106-0109 schema objects missing: '+missing.join(', '));
  for(const [name,spec] of Object.entries(REQUIRED_SCHEMA_OBJECTS)){
    const row=byName.get(name);if(String(row.type??'').toLowerCase()!==spec.type)throw new Error('Schema object type drift: '+name);
    const sql=normSql(row.sql);if(!sql||spec.requires.some(fragment=>!sql.includes(normSql(fragment))))throw new Error('Schema object definition drift: '+name);
  }
  return {state:'PASS',count:REQUIRED_SCHEMA_NAMES.length};
}
function readJson(f){return JSON.parse(fs.readFileSync(f,'utf8'));}
function files(dir='migrations'){return fs.readdirSync(path.resolve(dir));}
if(import.meta.url===`file://${process.argv[1]}`){
  const [cmd,arg]=process.argv.slice(2);
  try{
    if(cmd==='verify-files'){validateCanonicalTargetSet(files(arg));console.log('PROD_MIGRATION_0106_0109_FILES: PASS');}
    else if(cmd==='verify-target-files'){validateIsolatedTargetSet(files(arg));console.log('PROD_MIGRATION_0106_0109_TARGET_FILES: PASS');}
    else if(cmd==='preflight-ledger')console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));
    else if(cmd==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));
    else if(cmd==='postflight-schema')console.log(JSON.stringify(verifySchema(readJson(arg))));
    else throw new Error('unknown command');
  }catch(e){console.error('PROD_MIGRATION_0106_0109_GUARD: FAIL_SAFE '+e.message);process.exit(1);}
}
