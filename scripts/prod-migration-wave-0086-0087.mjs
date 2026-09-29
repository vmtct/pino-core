import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME='0085_pinoria_ward_session_f3.sql';
export const TARGET_FILENAMES=[
  '0086_pinoria_self_identity.sql',
  '0087_pinoria_unified_presence.sql',
];
export const LATER_CANONICAL_FILENAMES=['0088_ai_data_change_sets.sql','0089_tc_production_synthetic_registry.sql','0090_membership_contractual_end.sql','0091_product_plan_billing.sql','0092_subscription_enrollment_neutralization.sql','0093_term_week_workforce_containment_guard.sql','0094_pancake_external_identity_foundation.sql','0095_pancake_conversation_deep_link.sql'];
export const EXPECTED_SCHEMA_OBJECTS=[
  ['table','persons'],
  ['table','person_student_profile_links'],
  ['table','person_staff_member_links'],
  ['table','pinoria_selfs'],
  ['trigger','person_delete_guard'],
  ['trigger','person_student_profile_link_update_guard'],
  ['trigger','person_student_profile_link_delete_guard'],
  ['trigger','pinoria_self_delete_guard'],
  ['trigger','pinoria_character_self_insert_guard'],
  ['trigger','pinoria_character_self_update_guard'],
  ['table','pinoria_presence_events'],
  ['table','pinoria_presence_projection_stream'],
  ['trigger','pinoria_presence_event_update_guard'],
  ['trigger','pinoria_presence_event_delete_guard'],
  ['trigger','pinoria_presence_projection_update_guard'],
  ['trigger','pinoria_presence_projection_delete_guard'],
  ['table','pinoria_presence_legacy_bridge'],
  ['trigger','pinoria_presence_legacy_house_event_bridge'],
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
  for(let n=1;n<=head;n+=1){const name=byNumber.get(n);if(!name)throw new Error(`Canonical migration ${String(n).padStart(4,'0')} is missing.`);out.push({id:n,name});}
  if(head>=85&&out[84]?.name!==BASELINE_FILENAME)throw new Error(`Canonical 0085 migration drift: expected ${BASELINE_FILENAME}, got ${out[84]?.name??'missing'}.`);
  for(let n=86;n<=Math.min(head,87);n+=1){const wanted=TARGET_FILENAMES[n-86];if(out[n-1]?.name!==wanted)throw new Error(`Canonical ${String(n).padStart(4,'0')} migration drift: expected ${wanted}, got ${out[n-1]?.name??'missing'}.`);}
  for(let n=88;n<=Math.min(head,95);n+=1){const wanted=LATER_CANONICAL_FILENAMES[n-88];if(out[n-1]?.name!==wanted)throw new Error(`Canonical ${String(n).padStart(4,'0')} migration drift: expected ${wanted}, got ${out[n-1]?.name??'missing'}.`);}
  return out;
}
export function validateCanonicalTargetSet(files){
  const selected=files.filter(n=>/^008[6-7]_.+\.sql$/.test(n)).sort();
  if(selected.length!==2||selected.some((n,i)=>n!==TARGET_FILENAMES[i]))throw new Error(`Canonical 0086-0087 migration drift: expected ${TARGET_FILENAMES.join(', ')}, got ${selected.join(', ')}`);
  canonicalLedgerPrefix(files,87); return selected;
}
export function validateIsolatedTargetSet(files){
  const sql=files.filter(n=>n.endsWith('.sql')).sort();
  if(sql.length!==2||sql.some((n,i)=>n!==TARGET_FILENAMES[i]))throw new Error(`Isolated 0086-0087 set drift: expected only ${TARGET_FILENAMES.join(', ')}, got ${sql.join(', ')}`);
  return sql;
}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload];const rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=='string'||!name)throw new Error('Production migration ledger contains an invalid id/name row.');return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return `row count ${applied.length}, expected ${expected.length}`;for(let i=0;i<expected.length;i+=1){if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return `row ${i+1} is ${applied[i].id}:${applied[i].name}, expected ${expected[i].id}:${expected[i].name}`;}return null;}
export function classifyProductionLedger(applied,files){
  const e85=canonicalLedgerPrefix(files,85),e87=canonicalLedgerPrefix(files,87),e88=canonicalLedgerPrefix(files,88),e89=canonicalLedgerPrefix(files,89),e90=canonicalLedgerPrefix(files,90),e91=canonicalLedgerPrefix(files,91),e92=canonicalLedgerPrefix(files,92),e93=canonicalLedgerPrefix(files,93),e94=canonicalLedgerPrefix(files,94),e95=canonicalLedgerPrefix(files,95);
  if(!mismatch(applied,e95))return{state:'ALREADY_COMPLETE_0095',head:'0095'};
  if(!mismatch(applied,e94))return{state:'ALREADY_COMPLETE_0094',head:'0094'};
  if(!mismatch(applied,e93))return{state:'ALREADY_COMPLETE_0093',head:'0093'};
  if(!mismatch(applied,e92))return{state:'ALREADY_COMPLETE_0092',head:'0092'};
  if(!mismatch(applied,e91))return{state:'ALREADY_COMPLETE_0091',head:'0091'};
  if(!mismatch(applied,e90))return{state:'ALREADY_COMPLETE_0090',head:'0090'};
  if(!mismatch(applied,e89))return{state:'ALREADY_COMPLETE_0089',head:'0089'};
  if(!mismatch(applied,e88))return{state:'ALREADY_COMPLETE_0088',head:'0088'};
  if(!mismatch(applied,e87))return{state:'ALREADY_COMPLETE',head:'0087'};
  if(!mismatch(applied,e85))return{state:'READY',head:'0085'};
  throw new Error(`Production migration ledger is not exact canonical 0001-0085 baseline, exact 0001-0087 completion, or exact 0001-0088 completion (0085=${mismatch(applied,e85)}; 0087=${mismatch(applied,e87)}; 0088=${mismatch(applied,e88)}).`);
}
export function verifyPostflight(applied,files){const e87=canonicalLedgerPrefix(files,87);const drift=mismatch(applied,e87);if(drift)throw new Error(`Postflight migration ledger is not exact canonical 0001-0087 (${drift}).`);return{state:'PASS',head:'0087'};}
export function verifySchemaObjects(payload){const keys=new Set(normalizeRows(payload).filter(r=>typeof r?.type==='string'&&typeof r?.name==='string').map(r=>`${r.type}:${r.name}`));const missing=EXPECTED_SCHEMA_OBJECTS.filter(([t,n])=>!keys.has(`${t}:${n}`));if(missing.length)throw new Error(`0086-0087 schema objects missing: ${missing.map(([t,n])=>`${t}:${n}`).join(', ')}`);return{state:'PASS',objects:EXPECTED_SCHEMA_OBJECTS.length};}
export function verifyPreservation(beforePayload,afterPayload){
  const before=normalizeRows(beforePayload)[0],after=normalizeRows(afterPayload)[0]; if(!before||!after)throw new Error('Preservation query returned no row.');
  for(const key of ['student_profiles','pinoria_characters','pinoria_house_events','sessions','assignments','timekeeping_sessions','loadout_slots'])if(Number(after[key])!==Number(before[key]))throw new Error(`Preservation count changed for ${key}: ${before[key]} -> ${after[key]}`);
  return{state:'PASS'};
}
export function verifyIdentityBackfill(payload){
  const r=normalizeRows(payload)[0];if(!r)throw new Error('Identity backfill query returned no row.');
  const students=Number(r.student_profiles),characters=Number(r.pinoria_characters);
  for(const key of ['student_links','student_persons','student_pinoria_selfs'])if(Number(r[key])!==students)throw new Error(`Identity backfill mismatch for ${key}: ${r[key]} vs students ${students}`);
  if(Number(r.characters_with_self)!==characters)throw new Error(`Character self backfill mismatch: ${r.characters_with_self} vs characters ${characters}`);
  return{state:'PASS',students,characters};
}
export function verifySteadyIdentity(payload){
  const r=normalizeRows(payload)[0];if(!r)throw new Error('Steady identity query returned no row.');
  if(Number(r.missing_identity_for_house)!==0)throw new Error(`House learner identity gap: ${r.missing_identity_for_house}`);
  return{state:'PASS',house_students:Number(r.house_students??0)};
}
export function verifyPresenceBackfill(payload){
  const r=normalizeRows(payload)[0];if(!r)throw new Error('Presence backfill query returned no row.');
  const house=Number(r.house_events),learnerEvents=Number(r.learner_presence_events);
  if(learnerEvents!==house)throw new Error(`Learner presence backfill mismatch: ${learnerEvents} vs house events ${house}`);
  for(const key of ['missing_presence_for_house','orphan_learner_presence','missing_projection_for_presence'])if(Number(r[key])!==0)throw new Error(`Presence backfill integrity failure ${key}=${r[key]}`);
  return{state:'PASS',house_events:house,learner_presence_events:learnerEvents};
}
export function verifySteadyPresence(payload){
  const r=normalizeRows(payload)[0];if(!r)throw new Error('Steady presence query returned no row.');
  for(const key of ['missing_transition_evidence','orphan_learner_presence','orphan_learner_reconcile','missing_projection_for_presence'])if(Number(r[key])!==0)throw new Error(`Steady presence integrity failure ${key}=${r[key]}`);
  return{state:'PASS',house_events:Number(r.house_events??0)};
}
export function verifyTemporaryBackfillTableAbsent(payload){
  const rows=normalizeRows(payload);const forbidden=new Set(['person_identity_backfill_v0086','person_student_identity_cutover_insert_v0086']);const present=rows.filter(r=>forbidden.has(r?.name)).map(r=>r.name);if(present.length)throw new Error(`Temporary 0086 migration artifacts still exist: ${present.join(', ')}`);
  return{state:'PASS'};
}
export function verifyLegacyBridge(payload){
  const rows=normalizeRows(payload);if(rows.length!==1||Number(rows[0]?.singleton)!==1||Number(rows[0]?.enabled)!==1)throw new Error('Legacy House-to-Presence bridge is not present and enabled.');
  return{state:'PASS',enabled:1};
}
export function verifyMigrationRunJobs(payload){const jobs=Array.isArray(payload?.jobs)?payload.jobs:[];const matches=jobs.filter(j=>j?.name==='migrate');if(matches.length!==1)throw new Error(`Expected exactly one migrate job, got ${matches.length}.`);const job=matches[0];if(job.status!=='completed'||job.conclusion!=='success')throw new Error(`Migrate job is not terminal success (status=${job.status??'missing'}, conclusion=${job.conclusion??'missing'}).`);return{state:'PASS',job_id:job.id??null};}
function readJson(f){return JSON.parse(fs.readFileSync(f,'utf8'));} function files(dir='migrations'){return fs.readdirSync(path.resolve(dir));}
if(import.meta.url===`file://${process.argv[1]}`){const[c,a,b]=process.argv.slice(2);try{
  if(c==='verify-files'){validateCanonicalTargetSet(files(a??'migrations'));console.log('PROD_MIGRATION_0086_0087_FILES: PASS');}
  else if(c==='verify-target-files'){validateIsolatedTargetSet(files(a??'migrations'));console.log('PROD_MIGRATION_0086_0087_TARGET_FILES: PASS');}
  else if(c==='preflight-ledger'){console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(a)),files())));}
  else if(c==='postflight-ledger'){console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(a)),files())));}
  else if(c==='postflight-schema'){console.log(JSON.stringify(verifySchemaObjects(readJson(a))));}
  else if(c==='preservation'){console.log(JSON.stringify(verifyPreservation(readJson(a),readJson(b))));}
  else if(c==='identity-backfill'){console.log(JSON.stringify(verifyIdentityBackfill(readJson(a))));}
  else if(c==='steady-identity'){console.log(JSON.stringify(verifySteadyIdentity(readJson(a))));}
  else if(c==='presence-backfill'){console.log(JSON.stringify(verifyPresenceBackfill(readJson(a))));}
  else if(c==='steady-presence'){console.log(JSON.stringify(verifySteadyPresence(readJson(a))));}
  else if(c==='temp-table-absent'){console.log(JSON.stringify(verifyTemporaryBackfillTableAbsent(readJson(a))));}
  else if(c==='legacy-bridge'){console.log(JSON.stringify(verifyLegacyBridge(readJson(a))));}
  else if(c==='release-run-jobs'){console.log(JSON.stringify(verifyMigrationRunJobs(readJson(a))));}
  else throw new Error('unknown command');
}catch(e){console.error(`PROD_MIGRATION_0086_0087_GUARD: FAIL_SAFE ${e instanceof Error?e.message:String(e)}`);process.exit(1);}}
