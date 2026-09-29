import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME="0094_pancake_external_identity_foundation.sql";
export const TARGET_FILENAME="0095_pancake_conversation_deep_link.sql";
export const EXPECTED_SCHEMA_OBJECTS=[
  ['table','acquisition_pancake_settings'],['table','acquisition_pancake_channels'],['table','acquisition_pancake_conversations'],
  ['index','idx_acquisition_pancake_channels_channel'],['index','idx_acquisition_pancake_conversations_identity'],
  ['trigger','acquisition_pancake_settings_no_delete'],['trigger','acquisition_pancake_channels_key_immutable'],
  ['trigger','acquisition_pancake_channels_no_delete'],['trigger','acquisition_pancake_conversations_key_immutable'],
  ['trigger','acquisition_pancake_conversations_no_delete']
];
export const EXPECTED_SQL_FRAGMENTS={
  acquisition_pancake_settings:['auto_discover_channels','version'],
  acquisition_pancake_channels:['provider_page_id','display_name','discovered_by','unique'],
  acquisition_pancake_conversations:['provider_conversation_id','provider_deep_link','unique(channel_id, provider_conversation_id)'],
  acquisition_pancake_settings_no_delete:['acquisition_pancake_settings_delete_forbidden'],
  acquisition_pancake_channels_key_immutable:['acquisition_pancake_channel_key_immutable'],
  acquisition_pancake_channels_no_delete:['acquisition_pancake_channel_delete_forbidden'],
  acquisition_pancake_conversations_key_immutable:['acquisition_pancake_conversation_key_immutable'],
  acquisition_pancake_conversations_no_delete:['acquisition_pancake_conversation_delete_forbidden']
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
  if(out[93]?.name!==BASELINE_FILENAME)throw new Error('Canonical 0094 migration drift.');
  if(head>=95&&out[94]?.name!==TARGET_FILENAME)throw new Error('Canonical 0095 migration drift.');
  return out;
}
export function validateCanonicalTargetSet(files){
  const selected=files.filter(name=>/^0095_.+\.sql$/.test(name)).sort();
  if(selected.length!==1||selected[0]!==TARGET_FILENAME)throw new Error('Canonical 0095 migration drift: '+selected.join(', '));
  canonicalLedgerPrefix(files,95); return selected;
}
export function validateIsolatedTargetSet(files){
  const sql=files.filter(name=>name.endsWith('.sql')).sort();
  if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error('Isolated 0095 set drift: '+sql.join(', '));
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
  const baseline=canonicalLedgerPrefix(files,94),complete=canonicalLedgerPrefix(files,95);
  if(!mismatch(applied,complete))return{state:'ALREADY_COMPLETE',head:'0095'};
  if(!mismatch(applied,baseline))return{state:'READY',head:'0094'};
  throw new Error('Production migration ledger is not exact canonical 0001-0094 baseline or exact 0001-0095 completion.');
}
export function verifyPostflight(applied,files){
  const expected=canonicalLedgerPrefix(files,95),drift=mismatch(applied,expected);
  if(drift)throw new Error('Postflight migration ledger is not exact canonical 0001-0095 ('+drift+').');
  return{state:'PASS',head:'0095'};
}
export function verifySchemaObjects(payload){
  const rows=normalizeRows(payload);
  const byName=new Map(rows.filter(row=>typeof row?.type==='string'&&typeof row?.name==='string').map(row=>[row.name,row]));
  const missing=EXPECTED_SCHEMA_OBJECTS.filter(([type,name])=>byName.get(name)?.type!==type);
  if(missing.length)throw new Error('0095 schema objects missing: '+missing.map(([type,name])=>type+':'+name).join(', '));
  for(const [name,fragments] of Object.entries(EXPECTED_SQL_FRAGMENTS)){
    const sql=String(byName.get(name)?.sql??'').toLowerCase().replace(/\s+/g,' ');
    for(const fragment of fragments)if(!sql.includes(fragment))throw new Error('0095 schema definition drift for '+name+': missing '+fragment);
  }
  return{state:'PASS',objects:EXPECTED_SCHEMA_OBJECTS.length};
}
export function verifyConversationInvariant(payload){
  const row=normalizeRows(payload)[0];
  if(!row||Number(row.orphan_count)!==0||Number(row.setting_count)!==1)throw new Error('0095 Pancake conversation invariant is violated.');
  return{state:'PASS',orphanCount:0,settingCount:1};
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
    if(command==='verify-files'){validateCanonicalTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0095_FILES: PASS');}
    else if(command==='verify-target-files'){validateIsolatedTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0095_TARGET_FILES: PASS');}
    else if(command==='preflight-ledger')console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==='postflight-schema')console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));
    else if(command==='conversation-invariant')console.log(JSON.stringify(verifyConversationInvariant(readJson(arg))));
    else if(command==='release-run-jobs')console.log(JSON.stringify(verifyMigrationRunJobs(readJson(arg))));
    else throw new Error('unknown command');
  }catch(error){console.error('PROD_MIGRATION_0095_GUARD: FAIL_SAFE '+(error instanceof Error?error.message:String(error)));process.exit(1);}
}
