import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME="0099_pancake_conversation_deep_link.sql";
export const TARGET_FILENAME="0100_pancake_inbound_webhook_lead.sql";
export const EXPECTED_SCHEMA_OBJECTS=[
  ['table','acquisition_leads'],['table','acquisition_intents'],['table','acquisition_pancake_channels'],
  ['table','acquisition_pancake_webhook_claims'],['table','acquisition_pancake_webhook_receipts'],
  ['index','idx_acquisition_intents_pancake_active'],['index','idx_acquisition_pancake_webhook_receipts_identity'],
  ['trigger','acquisition_leads_no_delete'],['trigger','acquisition_intents_no_delete'],
  ['trigger','acquisition_pancake_channels_key_immutable'],['trigger','acquisition_pancake_channels_discovery_transition_guard'],
  ['trigger','acquisition_pancake_webhook_claims_no_delete'],['trigger','acquisition_pancake_webhook_claims_terminal_guard'],
  ['trigger','acquisition_pancake_webhook_receipts_no_update'],['trigger','acquisition_pancake_webhook_receipts_no_delete']
];
export const EXPECTED_SQL_FRAGMENTS={
  acquisition_leads:['external_identity','unique(contact_type, normalized_contact_value)'],
  acquisition_intents:['pancake','general_inquiry'],
  acquisition_pancake_channels:['source_brand'],
  acquisition_pancake_webhook_claims:['provider_message_id','lease_token','processing','completed','unique(provider_page_id,provider_message_id)'],
  acquisition_pancake_webhook_receipts:['external_identity_id','lead_id','intent_id','conversation_id','outcome'],
  idx_acquisition_intents_pancake_active:["source_surface='pancake'"],
  acquisition_pancake_channels_key_immutable:['acquisition_pancake_channel_key_immutable'],
  acquisition_pancake_channels_discovery_transition_guard:['pancake_event','manual','acquisition_pancake_channel_discovery_transition_forbidden'],
  acquisition_pancake_webhook_claims_terminal_guard:['acquisition_pancake_webhook_claim_immutable'],
  acquisition_pancake_webhook_receipts_no_update:['acquisition_pancake_webhook_receipt_immutable']
};

export function canonicalMigrationNames(files){return files.filter(v=>/^\d{4}_.+\.sql$/.test(v)).sort();}
export function canonicalLedger(files,{includeTarget=true}={}){
  const names=canonicalMigrationNames(files);
  const targetIndexes=names.map((name,index)=>name===TARGET_FILENAME?index:-1).filter(index=>index>=0);
  if(targetIndexes.length!==1)throw new Error('Canonical 0100 migration drift: target count '+targetIndexes.length+'.');
  const targetIndex=targetIndexes[0];
  const later=names.slice(targetIndex+1);
  if(later.length>1||(later.length===1&&later[0]!=='0101_lead_crm_detail_followup.sql'))throw new Error('Canonical 0100 successor drift.');
  if(targetIndex<1||names[targetIndex-1]!==BASELINE_FILENAME)throw new Error('Canonical 0100 predecessor drift.');
  const selected=includeTarget?names.slice(0,targetIndex+1):names.slice(0,targetIndex);
  return selected.map((name,index)=>({id:index+1,name}));
}
export function validateCanonicalTargetSet(files){canonicalLedger(files,{includeTarget:true});return[TARGET_FILENAME];}
export function validateIsolatedTargetSet(files){const sql=files.filter(name=>name.endsWith('.sql')).sort();if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error('Isolated 0100 set drift: '+sql.join(', '));return sql;}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=='string'||!name)throw new Error('Production migration ledger contains an invalid id/name row.');return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return 'row count '+applied.length+', expected '+expected.length;for(let i=0;i<expected.length;i+=1)if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return 'row '+(i+1)+' mismatch';return null;}
export function classifyProductionLedger(applied,files){const baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});if(!mismatch(applied,complete))return{state:'ALREADY_COMPLETE',head:'0100'};if(!mismatch(applied,baseline))return{state:'READY',head:'0099'};throw new Error('Production migration ledger is not exact canonical pre-0100 baseline or exact 0100 completion.');}
export function verifyPostflight(applied,files){const expected=canonicalLedger(files,{includeTarget:true}),drift=mismatch(applied,expected);if(drift)throw new Error('Postflight migration ledger is not exact canonical 0100 completion ('+drift+').');return{state:'PASS',head:'0100'};}
export function verifySchemaObjects(payload){const rows=normalizeRows(payload),byName=new Map(rows.filter(row=>typeof row?.type==='string'&&typeof row?.name==='string').map(row=>[row.name,row]));const missing=EXPECTED_SCHEMA_OBJECTS.filter(([type,name])=>byName.get(name)?.type!==type);if(missing.length)throw new Error('0100 schema objects missing: '+missing.map(([type,name])=>type+':'+name).join(', '));for(const [name,fragments] of Object.entries(EXPECTED_SQL_FRAGMENTS)){const sql=String(byName.get(name)?.sql??'').toLowerCase().replace(/\s+/g,' ');for(const fragment of fragments)if(!sql.includes(fragment))throw new Error('0100 schema definition drift for '+name+': missing '+fragment);}return{state:'PASS',objects:EXPECTED_SCHEMA_OBJECTS.length};}
export function verifyInboundInvariant(payload){const row=normalizeRows(payload)[0];if(!row||Number(row.orphan_count)!==0||Number(row.duplicate_active_intents)!==0||Number(row.unbound_external_leads)!==0)throw new Error('0100 Pancake inbound invariant is violated.');return{state:'PASS',orphanCount:0,duplicateActiveIntents:0,unboundExternalLeads:0};}
export function verifyMigrationRunJobs(payload){const jobs=Array.isArray(payload?.jobs)?payload.jobs:[],matches=jobs.filter(job=>job?.name==='migrate');if(matches.length!==1)throw new Error('Expected exactly one migrate job, got '+matches.length+'.');const job=matches[0];if(job.status!=='completed'||job.conclusion!=='success')throw new Error('Migrate job is not terminal success.');return{state:'PASS',job_id:job.id??null};}
function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8'));}function files(dir='migrations'){return fs.readdirSync(path.resolve(dir));}
if(new URL(import.meta.url).pathname===process.argv[1]){const[command,arg]=process.argv.slice(2);try{
  if(command==='verify-files'){validateCanonicalTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0100_FILES: PASS');}
  else if(command==='verify-target-files'){validateIsolatedTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0100_TARGET_FILES: PASS');}
  else if(command==='preflight-ledger')console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));
  else if(command==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));
  else if(command==='postflight-schema')console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));
  else if(command==='inbound-invariant')console.log(JSON.stringify(verifyInboundInvariant(readJson(arg))));
  else if(command==='release-run-jobs')console.log(JSON.stringify(verifyMigrationRunJobs(readJson(arg))));
  else throw new Error('unknown command');
}catch(error){console.error('PROD_MIGRATION_0100_GUARD: FAIL_SAFE '+(error instanceof Error?error.message:String(error)));process.exit(1);}}
