import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME="0091_product_plan_billing.sql";
export const TARGET_FILENAME="0092_subscription_enrollment_neutralization.sql";
export const EXPECTED_SCHEMA_OBJECTS=[
  ['view','enrollment_recurring_demands'],
  ['view','dated_physical_demands'],
  ['view','dated_capacity_breaches'],
  ['trigger','running_class_enrollment_status_guard'],
  ['trigger','enrollment_subscription_lifecycle_insert_guard']
];
export const EXPECTED_SQL_FRAGMENTS={
  "enrollment_recurring_demands":["join subscriptions", "lifecycle in ('active','draft')"],
  "dated_physical_demands":["join subscriptions", "lifecycle in ('active','draft')"],
  "dated_capacity_breaches":["dated_physical_demands"],
  "running_class_enrollment_status_guard":["join subscriptions", "lifecycle in ('active','draft')"],
  "enrollment_subscription_lifecycle_insert_guard":["subscriptions", "lifecycle in ('active','draft')"]
};

export function canonicalLedgerPrefix(files,head){
  if(!Number.isInteger(head)||head<1||head>95)throw new Error('Unsupported canonical ledger head: '+head);
  const byNumber=new Map();
  for(const name of files.filter(v=>/^\d{4}_.+\.sql$/.test(v))){
    const migrationNumber=Number(name.slice(0,4)); if(migrationNumber<1||migrationNumber>head)continue;
    if(byNumber.has(migrationNumber))throw new Error('Duplicate canonical migration number '+String(migrationNumber).padStart(4,'0')+'.');
    byNumber.set(migrationNumber,name);
  }
  const out=[];
  for(let migrationNumber=1;migrationNumber<=head;migrationNumber+=1){
    const name=byNumber.get(migrationNumber);
    if(!name)throw new Error('Canonical migration '+String(migrationNumber).padStart(4,'0')+' is missing.');
    out.push({id:migrationNumber,name});
  }
  if(out[90]?.name!==BASELINE_FILENAME)throw new Error('Canonical 0091 migration drift.');
  if(head>=92&&out[91]?.name!==TARGET_FILENAME)throw new Error('Canonical 0092 migration drift.');
  if(head>=93&&out[92]?.name!=='0093_term_week_workforce_containment_guard.sql')throw new Error('Canonical 0093 migration drift.');
  if(head>=94&&out[93]?.name!=='0094_pancake_external_identity_foundation.sql')throw new Error('Canonical 0094 migration drift.');
  if(head>=95&&out[94]?.name!=='0095_pancake_conversation_deep_link.sql')throw new Error('Canonical 0095 migration drift.');
  return out;
}
export function validateCanonicalTargetSet(files){
  const selected=files.filter(name=>/^0092_.+\.sql$/.test(name)).sort();
  if(selected.length!==1||selected[0]!==TARGET_FILENAME)throw new Error('Canonical 0092 migration drift: '+selected.join(', '));
  canonicalLedgerPrefix(files,92); return selected;
}
export function validateIsolatedTargetSet(files){
  const sql=files.filter(name=>name.endsWith('.sql')).sort();
  if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error('Isolated 0092 set drift: '+sql.join(', '));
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
  if(applied.length!==expected.length)return 'row count '+applied.length+', expected '+expected.length;
  for(let index=0;index<expected.length;index+=1)if(applied[index].id!==expected[index].id||applied[index].name!==expected[index].name)return 'row '+(index+1)+' mismatch';
  return null;
}
export function classifyProductionLedger(applied,files){
  const baseline=canonicalLedgerPrefix(files,91),complete=canonicalLedgerPrefix(files,92),later=canonicalLedgerPrefix(files,93),latest=canonicalLedgerPrefix(files,94),newest=canonicalLedgerPrefix(files,95);
  if(!mismatch(applied,newest))return{state:'ALREADY_COMPLETE',head:'0095'};
  if(!mismatch(applied,latest))return{state:'ALREADY_COMPLETE',head:'0094'};
  if(!mismatch(applied,later))return{state:'ALREADY_COMPLETE',head:'0093'};
  if(!mismatch(applied,complete))return{state:'ALREADY_COMPLETE',head:'0092'};
  if(!mismatch(applied,baseline))return{state:'READY',head:'0091'};
  throw new Error('Production migration ledger is not exact canonical 0001-0091 baseline or exact 0001-0092 completion.');
}
export function verifyPostflight(applied,files){
  const expected=canonicalLedgerPrefix(files,92),drift=mismatch(applied,expected);
  if(drift)throw new Error('Postflight migration ledger is not exact canonical 0001-0092 ('+drift+').');
  return{state:'PASS',head:'0092'};
}
export function verifySchemaObjects(payload){
  const rows=normalizeRows(payload);
  const byName=new Map(rows.filter(row=>typeof row?.type==='string'&&typeof row?.name==='string').map(row=>[row.name,row]));
  const missing=EXPECTED_SCHEMA_OBJECTS.filter(([type,name])=>byName.get(name)?.type!==type);
  if(missing.length)throw new Error('0092 schema objects missing: '+missing.map(([type,name])=>type+':'+name).join(', '));
  for(const [name,fragments] of Object.entries(EXPECTED_SQL_FRAGMENTS)){
    const sql=String(byName.get(name)?.sql??'').toLowerCase().replace(/\s+/g,' ');
    for(const fragment of fragments)if(!sql.includes(fragment))throw new Error('0092 schema definition drift for '+name+': missing '+fragment);
  }
  return{state:'PASS',objects:EXPECTED_SCHEMA_OBJECTS.length};
}
export function verifyLifecycleProjectionInvariant(payload){
  const row=normalizeRows(payload)[0];
  if(!row||Number(row.recurring_terminal_demands)!==0||Number(row.dated_terminal_demands)!==0)throw new Error('0092 lifecycle projection invariant has terminal-subscription capacity demand.');
  return{state:'PASS',recurringTerminalDemands:0,datedTerminalDemands:0};
}
export function verifyMigrationRunJobs(payload){
  const jobs=Array.isArray(payload?.jobs)?payload.jobs:[],matches=jobs.filter(job=>job?.name==='migrate');
  if(matches.length!==1)throw new Error('Expected exactly one migrate job, got '+matches.length+'.');
  const job=matches[0];
  if(job.status!=='completed'||job.conclusion!=='success')throw new Error('Migrate job is not terminal success.');
  return{state:'PASS',job_id:job.id??null};
}
function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8'));}
function files(dir='migrations'){return fs.readdirSync(path.resolve(dir));}
if(new URL(import.meta.url).pathname===process.argv[1]){
  const[command,arg]=process.argv.slice(2);
  try{
    if(command==='verify-files'){validateCanonicalTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0092_FILES: PASS');}
    else if(command==='verify-target-files'){validateIsolatedTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0092_TARGET_FILES: PASS');}
    else if(command==='preflight-ledger')console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==='postflight-schema')console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));
    else if(command==='lifecycle-projection-invariant')console.log(JSON.stringify(verifyLifecycleProjectionInvariant(readJson(arg))));
    else if(command==='release-run-jobs')console.log(JSON.stringify(verifyMigrationRunJobs(readJson(arg))));
    else throw new Error('unknown command');
  }catch(error){console.error('PROD_MIGRATION_0092_GUARD: FAIL_SAFE '+(error instanceof Error?error.message:String(error)));process.exit(1);}
}
