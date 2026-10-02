import fs from 'node:fs';
import path from 'node:path';
export const BASELINE_FILENAME='0094_pancake_external_identity_foundation.sql';
export const TARGET_FILENAMES=['0095_access_staff_password_change_required.sql','0095_workforce_shift_role_assignment.sql','0096_workforce_teaching_session_time_basis.sql','0097_workforce_week_control.sql','0098_access_staff_password_reset_challenges.sql'];
export function canonicalLedger(files,{includeTargets=false}={}){const base=files.filter(n=>/^\d{4}_.+\.sql$/.test(n)&&Number(n.slice(0,4))<=94).sort();if(base.at(-1)!==BASELINE_FILENAME)throw new Error('Canonical 0094 baseline drift.');const names=includeTargets?[...base,...TARGET_FILENAMES]:base;return names.map((name,i)=>({id:i+1,name}));}
export function validateCanonicalTargetSet(files){const selected=files.filter(n=>/^009[5-8]_.+\.sql$/.test(n)).sort();if(selected.length!==TARGET_FILENAMES.length||selected.some((n,i)=>n!==TARGET_FILENAMES[i]))throw new Error('Canonical 0095-0098 migration drift: '+selected.join(', '));return selected;}
export function validateIsolatedTargetSet(files){const sql=files.filter(n=>n.endsWith('.sql')).sort();if(sql.length!==TARGET_FILENAMES.length||sql.some((n,i)=>n!==TARGET_FILENAMES[i]))throw new Error('Isolated 0095-0098 set drift: '+sql.join(', '));return sql;}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(r=>({id:Number(r.id),name:r.name}));}
function mismatch(a,e){if(a.length!==e.length)return true;return e.some((r,i)=>a[i]?.id!==r.id||a[i]?.name!==r.name);}
function hasCanonicalPrefix(applied,expected){return applied.length>=expected.length&&expected.every((r,i)=>applied[i]?.id===r.id&&applied[i]?.name===r.name);}
export function classifyProductionLedger(applied,files){const b=canonicalLedger(files),c=canonicalLedger(files,{includeTargets:true});if(hasCanonicalPrefix(applied,c))return{state:'ALREADY_COMPLETE',head:'0098'};if(!mismatch(applied,b))return{state:'READY',head:'0094'};throw new Error('Production migration ledger is neither exact 0094 baseline nor exact 0098 wave completion.');}
export function verifyPostflight(applied,files){const e=canonicalLedger(files,{includeTargets:true});if(mismatch(applied,e))throw new Error('Postflight migration ledger is not exact 0098 wave completion.');return{state:'PASS',head:'0098'};}
export const REQUIRED_SCHEMA_OBJECTS={
'access_staff_password_credentials':{type:'table',requires:['password_change_required integer not null default 0','check(password_change_required in (0,1))']},
'idx_access_staff_password_change_required':{type:'index',requires:['on access_staff_password_credentials(password_change_required,user_id)']},
'workforce_shift_role_assignments':{type:'table',requires:["role_type text not null check (role_type in ('front_desk','teacher'))","target_type text not null check (target_type in ('center','session'))","status text not null check (status in ('active','cancelled'))"]},
'idx_workforce_shift_roles_active_unique':{type:'index',requires:['unique index','on workforce_shift_role_assignments(shift_assignment_id,role_type,target_type,target_id)',"where status='active'"]},
'idx_workforce_shift_roles_assignment':{type:'index',requires:['on workforce_shift_role_assignments(shift_assignment_id,status)']},
'idx_workforce_shift_roles_target':{type:'index',requires:['on workforce_shift_role_assignments(target_type,target_id,status)']},
'workforce_shift_role_context_insert':{type:'trigger',requires:['workforce_shift_role_parent_inactive','workforce_shift_role_center_mismatch','workforce_shift_role_session_invalid']},
'workforce_shift_role_cancel_only':{type:'trigger',requires:['workforce_shift_role_immutable','workforce_shift_role_invalid_transition']},
'workforce_shift_role_owner_handoff_guard':{type:'trigger',requires:['workforce_shift_role_owner_handoff_required','session_learning_owners']},
'workforce_shift_assignment_role_cancel_guard':{type:'trigger',requires:['workforce_shift_role_owner_handoff_required','session_learning_owners']},
'workforce_operational_shift_plan_owner_guard':{type:'trigger',requires:['workforce.operational_shift.plan','workforce_shift_owner_reconciliation_failed','participation.session_learning_owner.assign']},
'workforce_shift_role_no_delete':{type:'trigger',requires:['before delete on workforce_shift_role_assignments','workforce_shift_role_delete_forbidden']},
'workforce_shift_assignments':{type:'table',requires:["time_basis text not null default 'shift_template'","check (time_basis in ('shift_template','teaching_sessions'))"]},
'workforce_shift_time_basis_teacher_only':{type:'trigger',requires:['workforce_teaching_time_basis_front_desk_forbidden','workforce_teaching_time_basis_teacher_required']},
'workforce_shift_front_desk_requires_template_time':{type:'trigger',requires:['workforce_front_desk_requires_shift_template_time',"time_basis='teaching_sessions'"]},
'workforce_operational_shift_time_basis_guard':{type:'trigger',requires:['workforce.operational_shift.plan','workforce_teaching_time_basis_teacher_required','workforce_teaching_time_basis_front_desk_forbidden']},
'workforce_teaching_timekeeping_requires_reconciled_sessions':{type:'trigger',requires:['workforce_teaching_timekeeping_reconciliation_required','workforce_timekeeping_sessions']},
'workforce_week_controls':{type:'table',requires:["availability_override text check (availability_override is null or availability_override in ('force_open','force_locked'))","planning_override text check (planning_override is null or planning_override in ('force_open','force_locked'))",'primary key(center_id, term_week_id)']},
'workforce_week_control_context_insert':{type:'trigger',requires:['workforce_week_control_context_invalid','term_weeks']},
'workforce_week_control_context_update':{type:'trigger',requires:['before update of center_id,term_week_id on workforce_week_controls','workforce_week_control_context_invalid']},
'workforce_availability_submission_update_guard':{type:'trigger',requires:['workforce_availability_identity_immutable','workforce_availability_version_invalid','workforce_availability_transition_invalid']},
'workforce_availability_item_context_insert':{type:'trigger',requires:['workforce_availability_item_context_invalid',"s.status in ('draft','submitted')","st.status = 'active'"]},
'workforce_availability_item_delete_open_lifecycle':{type:'trigger',requires:['before delete on workforce_availability_items','workforce_availability_lifecycle_immutable',"status not in ('draft','submitted')"]},
'access_staff_password_reset_challenges':{type:'table',requires:['token_hash text not null unique check(length(token_hash)=64 and token_hash=lower(token_hash))','credential_version integer not null check(credential_version>0)','check(not(consumed_at is not null and revoked_at is not null))']},
'idx_access_staff_password_reset_active_user':{type:'index',requires:['unique index','on access_staff_password_reset_challenges(user_id)','where consumed_at is null and revoked_at is null']},
'idx_access_staff_password_reset_expiry':{type:'index',requires:['on access_staff_password_reset_challenges(expires_at,user_id)']},
'access_staff_password_reset_identity_immutable':{type:'trigger',requires:['access_staff_password_reset_immutable','credential_version','new.version<>old.version+1']},
'access_staff_password_reset_delete_guard':{type:'trigger',requires:['before delete on access_staff_password_reset_challenges','access_staff_password_reset_immutable']},
};
export const REQUIRED_SCHEMA_NAMES=Object.keys(REQUIRED_SCHEMA_OBJECTS);
export const FORBIDDEN_SCHEMA_NAMES=['workforce_availability_submitted_immutable'];
const normSql=s=>String(s??'').toLowerCase().replace(/\s+/g,' ').trim();
export function verifySchema(payload){const rows=normalizeRows(payload),byName=new Map(rows.map(r=>[r.name,r]));const missing=REQUIRED_SCHEMA_NAMES.filter(n=>!byName.has(n));if(missing.length)throw new Error('Required 0095-0098 schema objects missing: '+missing.join(', '));const forbidden=FORBIDDEN_SCHEMA_NAMES.filter(n=>byName.has(n));if(forbidden.length)throw new Error('Forbidden pre-0097 schema objects remain: '+forbidden.join(', '));for(const[name,spec]of Object.entries(REQUIRED_SCHEMA_OBJECTS)){const row=byName.get(name);if(String(row.type??'').toLowerCase()!==spec.type)throw new Error('Schema object type drift: '+name);const sql=normSql(row.sql);if(!sql||spec.requires.some(fragment=>!sql.includes(normSql(fragment))))throw new Error('Schema object definition drift: '+name);}return{state:'PASS',count:REQUIRED_SCHEMA_NAMES.length};}
function readJson(f){return JSON.parse(fs.readFileSync(f,'utf8'));}function files(dir='migrations'){return fs.readdirSync(path.resolve(dir));}
if(import.meta.url===`file://${process.argv[1]}`){const[c,a]=process.argv.slice(2);try{if(c==='verify-files'){validateCanonicalTargetSet(files(a));console.log('PROD_MIGRATION_0095_0098_FILES: PASS');}else if(c==='verify-target-files'){validateIsolatedTargetSet(files(a));console.log('PROD_MIGRATION_0095_0098_TARGET_FILES: PASS');}else if(c==='preflight-ledger')console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(a)),files())));else if(c==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(a)),files())));else if(c==='postflight-schema')console.log(JSON.stringify(verifySchema(readJson(a))));else throw new Error('unknown command');}catch(e){console.error('PROD_MIGRATION_0095_0098_GUARD: FAIL_SAFE '+e.message);process.exit(1);}}
