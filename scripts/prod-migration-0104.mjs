import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME="0103_workforce_availability_registration_control.sql";
export const TARGET_FILENAME="0104_pancake_conversation_deep_link.sql";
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

export function canonicalMigrationNames(files){
  return files.filter(v=>/^\d{4}_.+\.sql$/.test(v)).sort();
}
export function canonicalLedger(files,{includeTarget=true}={}){
  const names=canonicalMigrationNames(files);
  const targetIndexes=names.map((name,index)=>name===TARGET_FILENAME?index:-1).filter(index=>index>=0);
  if(targetIndexes.length!==1)throw new Error('Canonical 0104 migration drift: target count '+targetIndexes.length+'.');
  const targetIndex=targetIndexes[0];
  if(targetIndex<1||names[targetIndex-1]!==BASELINE_FILENAME)throw new Error('Canonical 0104 predecessor drift.');
  const selected=includeTarget?names.slice(0,targetIndex+1):names.slice(0,targetIndex);
  return selected.map((name,index)=>({id:index+1,name}));
}
export function canonicalFullLedger(files){
  canonicalLedger(files,{includeTarget:true});
  return canonicalMigrationNames(files).map((name,index)=>({id:index+1,name}));
}
export function validateCanonicalTargetSet(files){
  canonicalLedger(files,{includeTarget:true});
  return [TARGET_FILENAME];
}

export function validateIsolatedTargetSet(files){
  const sql=files.filter(name=>name.endsWith('.sql')).sort();
  if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error('Isolated 0104 set drift: '+sql.join(', '));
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
  for(let index=0;index<expected.length;index+=1){
    if(applied[index].id!==expected[index].id||applied[index].name!==expected[index].name)return 'row '+(index+1)+' mismatch';
  }
  return null;
}
export function classifyProductionLedger(applied,files){
  const baseline=canonicalLedger(files,{includeTarget:false});
  const complete=canonicalLedger(files,{includeTarget:true});
  const full=canonicalFullLedger(files);
  if(!mismatch(applied,complete))return{state:'ALREADY_COMPLETE',head:'0104'};
  if(full.length>complete.length&&!mismatch(applied,full))return{state:'ALREADY_SUPERSEDED',head:full.at(-1).name.slice(0,4)};
  if(!mismatch(applied,baseline))return{state:'READY',head:BASELINE_FILENAME.slice(0,4)};
  throw new Error('Production migration ledger is not exact canonical pre-0104 baseline, exact 0104 completion, or an exact canonical superset containing 0104.');
}
export function verifyPostflight(applied,files){
  const expected=canonicalLedger(files,{includeTarget:true}),drift=mismatch(applied,expected);
  if(drift)throw new Error('Postflight migration ledger is not exact canonical 0104 completion ('+drift+').');
  return{state:'PASS',head:'0104'};
}
export function verifySchemaObjects(payload){
  const rows=normalizeRows(payload);
  const byName=new Map(rows.filter(row=>typeof row?.type==='string'&&typeof row?.name==='string').map(row=>[row.name,row]));
  const missing=EXPECTED_SCHEMA_OBJECTS.filter(([type,name])=>byName.get(name)?.type!==type);
  if(missing.length)throw new Error('0104 schema objects missing: '+missing.map(([type,name])=>type+':'+name).join(', '));
  for(const [name,fragments] of Object.entries(EXPECTED_SQL_FRAGMENTS)){
    const sql=String(byName.get(name)?.sql??'').toLowerCase().replace(/\s+/g,' ');
    for(const fragment of fragments)if(!sql.includes(fragment))throw new Error('0104 schema definition drift for '+name+': missing '+fragment);
  }
  return{state:'PASS',objects:EXPECTED_SCHEMA_OBJECTS.length};
}
export function verifyConversationInvariant(payload){
  const row=normalizeRows(payload)[0];
  if(!row||Number(row.orphan_count)!==0||Number(row.setting_count)!==1)throw new Error('0104 Pancake conversation invariant is violated.');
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
    if(command==='verify-files'){validateCanonicalTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0104_FILES: PASS');}
    else if(command==='verify-target-files'){validateIsolatedTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0104_TARGET_FILES: PASS');}
    else if(command==='preflight-ledger')console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==='postflight-schema')console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));
    else if(command==='conversation-invariant')console.log(JSON.stringify(verifyConversationInvariant(readJson(arg))));
    else if(command==='release-run-jobs')console.log(JSON.stringify(verifyMigrationRunJobs(readJson(arg))));
    else throw new Error('unknown command');
  }catch(error){console.error('PROD_MIGRATION_0104_GUARD: FAIL_SAFE '+(error instanceof Error?error.message:String(error)));process.exit(1);}
}
