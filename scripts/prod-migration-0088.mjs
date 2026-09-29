import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME='0087_pinoria_unified_presence.sql';
export const TARGET_FILENAME='0088_ai_data_change_sets.sql';
export const EXPECTED_SCHEMA_OBJECTS=[
  ['table','ai_change_sets'],
  ['index','idx_ai_change_sets_status_submitted'],
  ['trigger','ai_change_sets_plan_immutable'],
  ['trigger','ai_change_sets_status_transition'],
  ['trigger','ai_change_sets_applied_terminal'],
  ['trigger','ai_change_sets_rejected_terminal'],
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
  for(let n=1;n<=head;n+=1){
    const name=byNumber.get(n);
    if(!name)throw new Error(`Canonical migration ${String(n).padStart(4,'0')} is missing.`);
    out.push({id:n,name});
  }
  if(out[86]?.name!==BASELINE_FILENAME)throw new Error(`Canonical 0087 migration drift: expected ${BASELINE_FILENAME}, got ${out[86]?.name??'missing'}.`);
  if(head>=88&&out[87]?.name!==TARGET_FILENAME)throw new Error(`Canonical 0088 migration drift: expected ${TARGET_FILENAME}, got ${out[87]?.name??'missing'}.`);
  if(head>=89&&out[88]?.name!=='0089_tc_production_synthetic_registry.sql')throw new Error('Canonical 0089 migration drift.');
  if(head>=90&&out[89]?.name!=='0090_membership_contractual_end.sql')throw new Error('Canonical 0090 migration drift.');
  if(head>=91&&out[90]?.name!=='0091_product_plan_billing.sql')throw new Error('Canonical 0091 migration drift.');
  if(head>=92&&out[91]?.name!=='0092_subscription_enrollment_neutralization.sql')throw new Error('Canonical 0092 migration drift.');
  if(head>=93&&out[92]?.name!=='0093_term_week_workforce_containment_guard.sql')throw new Error('Canonical 0093 migration drift.');
  if(head>=94&&out[93]?.name!=='0094_pancake_external_identity_foundation.sql')throw new Error('Canonical 0094 migration drift.');
  if(head>=95&&out[94]?.name!=='0095_pancake_conversation_deep_link.sql')throw new Error('Canonical 0095 migration drift.');
  return out;
}
export function validateCanonicalTargetSet(files){
  const selected=files.filter(n=>/^0088_.+\.sql$/.test(n)).sort();
  if(selected.length!==1||selected[0]!==TARGET_FILENAME)throw new Error(`Canonical 0088 migration drift: expected ${TARGET_FILENAME}, got ${selected.join(', ')}`);
  canonicalLedgerPrefix(files,88); return selected;
}
export function validateIsolatedTargetSet(files){
  const sql=files.filter(n=>n.endsWith('.sql')).sort();
  if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error(`Isolated 0088 set drift: expected only ${TARGET_FILENAME}, got ${sql.join(', ')}`);
  return sql;
}
export function normalizeRows(payload){
  const containers=Array.isArray(payload)?payload:[payload],rows=[];
  for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));
  return rows;
}
export function normalizeLedgerRows(payload){
  return normalizeRows(payload).map(row=>{
    const id=Number(row?.id),name=row?.name;
    if(!Number.isInteger(id)||id<1||typeof name!=='string'||!name)throw new Error('Production migration ledger contains an invalid id/name row.');
    return{id,name};
  });
}
function mismatch(applied,expected){
  if(applied.length!==expected.length)return `row count ${applied.length}, expected ${expected.length}`;
  for(let i=0;i<expected.length;i+=1)if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return `row ${i+1} is ${applied[i].id}:${applied[i].name}, expected ${expected[i].id}:${expected[i].name}`;
  return null;
}
export function classifyProductionLedger(applied,files){
  const e87=canonicalLedgerPrefix(files,87),e88=canonicalLedgerPrefix(files,88),e89=canonicalLedgerPrefix(files,89),e90=canonicalLedgerPrefix(files,90),e91=canonicalLedgerPrefix(files,91),e92=canonicalLedgerPrefix(files,92),e93=canonicalLedgerPrefix(files,93),e94=canonicalLedgerPrefix(files,94),e95=canonicalLedgerPrefix(files,95);
  if(!mismatch(applied,e95))return{state:'ALREADY_COMPLETE',head:'0095'};
  if(!mismatch(applied,e94))return{state:'ALREADY_COMPLETE',head:'0094'};
  if(!mismatch(applied,e93))return{state:'ALREADY_COMPLETE',head:'0093'};
  if(!mismatch(applied,e92))return{state:'ALREADY_COMPLETE',head:'0092'};
  if(!mismatch(applied,e91))return{state:'ALREADY_COMPLETE',head:'0091'};
  if(!mismatch(applied,e90))return{state:'ALREADY_COMPLETE',head:'0090'};
  if(!mismatch(applied,e89))return{state:'ALREADY_COMPLETE',head:'0089'};
  if(!mismatch(applied,e88))return{state:'ALREADY_COMPLETE',head:'0088'};
  if(!mismatch(applied,e87))return{state:'READY',head:'0087'};
  throw new Error(`Production migration ledger is not exact canonical 0001-0087 baseline or exact 0001-0088 completion (0087=${mismatch(applied,e87)}; 0088=${mismatch(applied,e88)}).`);
}
export function verifyPostflight(applied,files){
  const e88=canonicalLedgerPrefix(files,88),drift=mismatch(applied,e88);
  if(drift)throw new Error(`Postflight migration ledger is not exact canonical 0001-0088 (${drift}).`);
  return{state:'PASS',head:'0088'};
}
export function verifySchemaObjects(payload){
  const keys=new Set(normalizeRows(payload).filter(r=>typeof r?.type==='string'&&typeof r?.name==='string').map(r=>`${r.type}:${r.name}`));
  const missing=EXPECTED_SCHEMA_OBJECTS.filter(([t,n])=>!keys.has(`${t}:${n}`));
  if(missing.length)throw new Error(`0088 schema objects missing: ${missing.map(([t,n])=>`${t}:${n}`).join(', ')}`);
  return{state:'PASS',objects:EXPECTED_SCHEMA_OBJECTS.length};
}
export function verifyEmptyChangeSets(payload){
  const row=normalizeRows(payload)[0];
  if(!row||Number(row.change_sets)!==0)throw new Error(`0088 ai_change_sets must be empty immediately after schema migration; got ${row?.change_sets??'missing'}`);
  return{state:'PASS',change_sets:0};
}
export function verifyMigrationRunJobs(payload){
  const jobs=Array.isArray(payload?.jobs)?payload.jobs:[],matches=jobs.filter(j=>j?.name==='migrate');
  if(matches.length!==1)throw new Error(`Expected exactly one migrate job, got ${matches.length}.`);
  const job=matches[0];
  if(job.status!=='completed'||job.conclusion!=='success')throw new Error(`Migrate job is not terminal success (status=${job.status??'missing'}, conclusion=${job.conclusion??'missing'}).`);
  return{state:'PASS',job_id:job.id??null};
}
function readJson(f){return JSON.parse(fs.readFileSync(f,'utf8'));}
function files(dir='migrations'){return fs.readdirSync(path.resolve(dir));}
if(import.meta.url===`file://${process.argv[1]}`){
  const[c,a]=process.argv.slice(2);
  try{
    if(c==='verify-files'){validateCanonicalTargetSet(files(a??'migrations'));console.log('PROD_MIGRATION_0088_FILES: PASS');}
    else if(c==='verify-target-files'){validateIsolatedTargetSet(files(a??'migrations'));console.log('PROD_MIGRATION_0088_TARGET_FILES: PASS');}
    else if(c==='preflight-ledger')console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(a)),files())));
    else if(c==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(a)),files())));
    else if(c==='postflight-schema')console.log(JSON.stringify(verifySchemaObjects(readJson(a))));
    else if(c==='empty-change-sets')console.log(JSON.stringify(verifyEmptyChangeSets(readJson(a))));
    else if(c==='release-run-jobs')console.log(JSON.stringify(verifyMigrationRunJobs(readJson(a))));
    else throw new Error('unknown command');
  }catch(e){console.error(`PROD_MIGRATION_0088_GUARD: FAIL_SAFE ${e instanceof Error?e.message:String(e)}`);process.exit(1);}
}
