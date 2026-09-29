import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME='0080_pinoria_companion_readiness_preprod_hardening.sql';
export const TARGET_FILENAMES=[
  '0081_delivery_house_shared_syllabus_binding.sql',
  '0082_workforce_unscheduled_checkin_exception.sql',
  '0083_workforce_timekeeping_corrections.sql',
  '0084_pinoria_ward_learner_f2.sql',
  '0085_pinoria_ward_session_f3.sql',
];
export const LATER_CANONICAL_FILENAMES=[
  '0086_pinoria_self_identity.sql',
  '0087_pinoria_unified_presence.sql',
  '0088_ai_data_change_sets.sql',
  '0089_tc_production_synthetic_registry.sql',
  '0090_membership_contractual_end.sql',
  '0091_product_plan_billing.sql',
  '0092_subscription_enrollment_neutralization.sql',
  '0093_term_week_workforce_containment_guard.sql',
  '0094_pancake_external_identity_foundation.sql',
  '0095_pancake_conversation_deep_link.sql',
];
export const EXPECTED_SCHEMA_OBJECTS=[
  ['trigger','session_learning_syllabus_insert_guard'],
  ['trigger','session_learning_syllabus_update_guard'],
  ['table','workforce_unscheduled_checkin_requests'],
  ['trigger','workforce_unscheduled_checkin_insert_guard'],
  ['trigger','workforce_exception_assignment_context_insert'],
  ['table','workforce_timekeeping_corrections'],
  ['trigger','workforce_timekeeping_correction_insert_guard'],
  ['table','pinoria_wearable_variant_revocations'],
  ['trigger','pinoria_variant_revocation_state_guard'],
  ['table','pinoria_ward_session_candidate_sets'],
  ['trigger','pinoria_ward_session_update_guard'],
];

export function canonicalLedgerPrefix(files,head){
  if(!Number.isInteger(head)||head<1||head>95)throw new Error(`Unsupported canonical ledger head: ${head}`);
  const byNumber=new Map();
  for(const name of files.filter(v=>/^\d{4}_.+\.sql$/.test(v))){
    const n=Number(name.slice(0,4)); if(n<1||n>head)continue;
    if(byNumber.has(n))throw new Error(`Duplicate canonical migration number ${String(n).padStart(4,'0')}.`);
    byNumber.set(n,name);
  }
  const out=[];
  for(let id=1;id<=head;id+=1){const name=byNumber.get(id);if(!name)throw new Error(`Canonical migration ${String(id).padStart(4,'0')} is missing.`);out.push({id,name});}
  if(head>=80&&out[79]?.name!==BASELINE_FILENAME)throw new Error(`Canonical 0080 migration drift: expected ${BASELINE_FILENAME}, got ${out[79]?.name??'missing'}.`);
  for(let i=81;i<=Math.min(head,85);i+=1){const wanted=TARGET_FILENAMES[i-81];if(out[i-1]?.name!==wanted)throw new Error(`Canonical ${String(i).padStart(4,'0')} migration drift: expected ${wanted}, got ${out[i-1]?.name??'missing'}.`);}
  for(let i=86;i<=Math.min(head,95);i+=1){const wanted=LATER_CANONICAL_FILENAMES[i-86];if(out[i-1]?.name!==wanted)throw new Error(`Canonical ${String(i).padStart(4,'0')} migration drift: expected ${wanted}, got ${out[i-1]?.name??'missing'}.`);}
  return out;
}
export function validateCanonicalTargetSet(files){
  const selected=files.filter(n=>/^008[1-5]_.+\.sql$/.test(n)).sort();
  if(selected.length!==5||selected.some((n,i)=>n!==TARGET_FILENAMES[i]))throw new Error(`Canonical 0081-0085 migration drift: expected ${TARGET_FILENAMES.join(', ')}, got ${selected.join(', ')}`);
  canonicalLedgerPrefix(files,85); return selected;
}
export function validateIsolatedTargetSet(files){
  const sql=files.filter(n=>n.endsWith('.sql')).sort();
  if(sql.length!==5||sql.some((n,i)=>n!==TARGET_FILENAMES[i]))throw new Error(`Isolated 0081-0085 set drift: expected only ${TARGET_FILENAMES.join(', ')}, got ${sql.join(', ')}`);
  return sql;
}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload];const rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=='string'||!name)throw new Error('Production migration ledger contains an invalid id/name row.');return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return `row count ${applied.length}, expected ${expected.length}`;for(let i=0;i<expected.length;i+=1){if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return `row ${i+1} is ${applied[i].id}:${applied[i].name}, expected ${expected[i].id}:${expected[i].name}`;}return null;}
export function classifyProductionLedger(applied,files){
  const e80=canonicalLedgerPrefix(files,80),e85=canonicalLedgerPrefix(files,85),e87=canonicalLedgerPrefix(files,87),e88=canonicalLedgerPrefix(files,88),e89=canonicalLedgerPrefix(files,89),e90=canonicalLedgerPrefix(files,90),e91=canonicalLedgerPrefix(files,91),e92=canonicalLedgerPrefix(files,92),e93=canonicalLedgerPrefix(files,93),e94=canonicalLedgerPrefix(files,94),e95=canonicalLedgerPrefix(files,95);
  if(!mismatch(applied,e95))return{state:'ALREADY_COMPLETE_0095',head:'0095'};
  if(!mismatch(applied,e94))return{state:'ALREADY_COMPLETE_0094',head:'0094'};
  if(!mismatch(applied,e93))return{state:'ALREADY_COMPLETE_0093',head:'0093'};
  if(!mismatch(applied,e92))return{state:'ALREADY_COMPLETE_0092',head:'0092'};
  if(!mismatch(applied,e91))return{state:'ALREADY_COMPLETE_0091',head:'0091'};
  if(!mismatch(applied,e90))return{state:'ALREADY_COMPLETE_0090',head:'0090'};
  if(!mismatch(applied,e89))return{state:'ALREADY_COMPLETE_0089',head:'0089'};
  if(!mismatch(applied,e88))return{state:'ALREADY_COMPLETE_0088',head:'0088'};
  if(!mismatch(applied,e87))return{state:'ALREADY_COMPLETE_0087',head:'0087'};
  if(!mismatch(applied,e85))return{state:'ALREADY_COMPLETE',head:'0085'};
  if(!mismatch(applied,e80))return{state:'READY',head:'0080'};
  throw new Error(`Production migration ledger is not exact canonical 0001-0080 baseline, exact 0001-0085 completion, exact 0001-0087 completion, or exact 0001-0088 completion (0080=${mismatch(applied,e80)}; 0085=${mismatch(applied,e85)}; 0087=${mismatch(applied,e87)}; 0088=${mismatch(applied,e88)}).`);
}
export function verifyPostflight(applied,files){const e85=canonicalLedgerPrefix(files,85);const drift=mismatch(applied,e85);if(drift)throw new Error(`Postflight migration ledger is not exact canonical 0001-0085 (${drift}).`);return{state:'PASS',head:'0085'};}
export function verifySchemaObjects(payload){const keys=new Set(normalizeRows(payload).filter(r=>typeof r?.type==='string'&&typeof r?.name==='string').map(r=>`${r.type}:${r.name}`));const missing=EXPECTED_SCHEMA_OBJECTS.filter(([t,n])=>!keys.has(`${t}:${n}`));if(missing.length)throw new Error(`0081-0085 schema objects missing: ${missing.map(([t,n])=>`${t}:${n}`).join(', ')}`);return{state:'PASS',objects:EXPECTED_SCHEMA_OBJECTS.length};}
export function verifyPreservation(beforePayload,afterPayload){
  const b=normalizeRows(beforePayload)[0],a=normalizeRows(afterPayload)[0]; if(!b||!a)throw new Error('Preservation query returned no row.');
  for(const key of ['sessions','assignments','timekeeping_sessions','loadout_slots','manual_grants'])if(Number(a[key])!==Number(b[key]))throw new Error(`Preservation count changed for ${key}: ${b[key]} -> ${a[key]}`);
  return{state:'PASS'};
}
export function verifyNewTablesEmpty(payload){const r=normalizeRows(payload)[0];if(!r)throw new Error('New-table query returned no row.');for(const key of ['unscheduled_requests','timekeeping_corrections','revocations','ward_sessions'])if(Number(r[key])!==0)throw new Error(`New table ${key} unexpectedly contains ${r[key]} rows.`);return{state:'PASS'};}
export function verifyMigrationRunJobs(payload){const jobs=Array.isArray(payload?.jobs)?payload.jobs:[];const matches=jobs.filter(j=>j?.name==='migrate');if(matches.length!==1)throw new Error(`Expected exactly one migrate job, got ${matches.length}.`);const job=matches[0];if(job.status!=='completed'||job.conclusion!=='success')throw new Error(`Migrate job is not terminal success (status=${job.status??'missing'}, conclusion=${job.conclusion??'missing'}).`);return{state:'PASS',job_id:job.id??null};}
function readJson(f){return JSON.parse(fs.readFileSync(f,'utf8'));} function files(dir='migrations'){return fs.readdirSync(path.resolve(dir));}
if(import.meta.url===`file://${process.argv[1]}`){const[c,a,b]=process.argv.slice(2);try{
  if(c==='verify-files'){validateCanonicalTargetSet(files(a??'migrations'));console.log('PROD_MIGRATION_0081_0085_FILES: PASS');}
  else if(c==='verify-target-files'){validateIsolatedTargetSet(files(a??'migrations'));console.log('PROD_MIGRATION_0081_0085_TARGET_FILES: PASS');}
  else if(c==='preflight-ledger'){console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(a)),files())));}
  else if(c==='postflight-ledger'){console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(a)),files())));}
  else if(c==='postflight-schema'){console.log(JSON.stringify(verifySchemaObjects(readJson(a))));}
  else if(c==='preservation'){console.log(JSON.stringify(verifyPreservation(readJson(a),readJson(b))));}
  else if(c==='new-tables-empty'){console.log(JSON.stringify(verifyNewTablesEmpty(readJson(a))));}
  else if(c==='release-run-jobs'){console.log(JSON.stringify(verifyMigrationRunJobs(readJson(a))));}
  else throw new Error('unknown command');
}catch(e){console.error(`PROD_MIGRATION_0081_0085_GUARD: FAIL_SAFE ${e instanceof Error?e.message:String(e)}`);process.exit(1);}}
