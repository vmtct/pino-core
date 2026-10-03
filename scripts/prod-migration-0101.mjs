import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME='0100_pancake_inbound_webhook_lead.sql';
export const TARGET_FILENAME='0101_lead_crm_detail_followup.sql';
export const EXPECTED_SCHEMA_OBJECTS=[
  ['table','acquisition_intent_crm_profiles'],['table','acquisition_intent_activities'],
  ['index','idx_acquisition_crm_followup'],['index','idx_acquisition_crm_owner'],['index','idx_acquisition_intent_activities_timeline'],
  ['trigger','acquisition_intent_crm_profile_key_immutable'],['trigger','acquisition_intent_crm_profile_no_delete'],
  ['trigger','acquisition_intent_activity_immutable'],['trigger','acquisition_intent_activity_no_delete'],
];
export const EXPECTED_SQL_FRAGMENTS={
  acquisition_intent_crm_profiles:['interest_area','path_program_id','product_plan_id','preferred_center_id','owner_staff_member_id','next_follow_up_at','qualification_status','not_a_fit'],
  acquisition_intent_activities:['activity_kind','contact_outcome','actor_user_id','note','contact_outcome'],
  idx_acquisition_crm_followup:['next_follow_up_at','qualification_status','owner_staff_member_id'],
  idx_acquisition_crm_owner:['owner_staff_member_id','updated_at'],
  idx_acquisition_intent_activities_timeline:['intent_id','created_at','id'],
  acquisition_intent_crm_profile_key_immutable:['acquisition_crm_profile_key_immutable'],
  acquisition_intent_crm_profile_no_delete:['acquisition_crm_profile_delete_forbidden'],
  acquisition_intent_activity_immutable:['acquisition_crm_activity_immutable'],
  acquisition_intent_activity_no_delete:['acquisition_crm_activity_delete_forbidden'],
};

export function canonicalMigrationNames(files){return files.filter(v=>/^\d{4}_.+\.sql$/.test(v)).sort();}
export function canonicalLedger(files,{includeTarget=true}={}){
  const names=canonicalMigrationNames(files);
  const targetIndexes=names.map((name,index)=>name===TARGET_FILENAME?index:-1).filter(index=>index>=0);
  if(targetIndexes.length!==1)throw new Error('Canonical 0101 migration drift: target count '+targetIndexes.length+'.');
  const targetIndex=targetIndexes[0];
  if(targetIndex!==names.length-1)throw new Error('Canonical 0101 migration must be terminal in sorted catalog.');
  if(targetIndex<1||names[targetIndex-1]!==BASELINE_FILENAME)throw new Error('Canonical 0101 predecessor drift.');
  const selected=includeTarget?names:names.slice(0,targetIndex);
  return selected.map((name,index)=>({id:index+1,name}));
}
export function validateCanonicalTargetSet(files){canonicalLedger(files,{includeTarget:true});return[TARGET_FILENAME];}
export function validateIsolatedTargetSet(files){const sql=files.filter(name=>name.endsWith('.sql')).sort();if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error('Isolated 0101 set drift: '+sql.join(', '));return sql;}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=='string'||!name)throw new Error('Production migration ledger contains an invalid id/name row.');return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return 'row count '+applied.length+', expected '+expected.length;for(let i=0;i<expected.length;i+=1)if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return 'row '+(i+1)+' mismatch';return null;}
export function classifyProductionLedger(applied,files){const baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});if(!mismatch(applied,complete))return{state:'ALREADY_COMPLETE',head:'0101'};if(!mismatch(applied,baseline))return{state:'READY',head:'0100'};throw new Error('Production migration ledger is not exact canonical pre-0101 baseline or exact 0101 completion.');}
export function verifyPostflight(applied,files){const expected=canonicalLedger(files,{includeTarget:true}),drift=mismatch(applied,expected);if(drift)throw new Error('Postflight migration ledger is not exact canonical 0101 completion ('+drift+').');return{state:'PASS',head:'0101'};}
export function verifySchemaObjects(payload){const rows=normalizeRows(payload),byName=new Map(rows.filter(row=>typeof row?.type==='string'&&typeof row?.name==='string').map(row=>[row.name,row]));const missing=EXPECTED_SCHEMA_OBJECTS.filter(([type,name])=>byName.get(name)?.type!==type);if(missing.length)throw new Error('0101 schema objects missing: '+missing.map(([type,name])=>type+':'+name).join(', '));for(const [name,fragments] of Object.entries(EXPECTED_SQL_FRAGMENTS)){const sql=String(byName.get(name)?.sql??'').toLowerCase().replace(/\s+/g,' ');for(const fragment of fragments)if(!sql.includes(fragment))throw new Error('0101 schema definition drift for '+name+': missing '+fragment);}return{state:'PASS',objects:EXPECTED_SCHEMA_OBJECTS.length};}
export function verifyCrmInvariant(payload){const row=normalizeRows(payload)[0];if(!row||Number(row.intent_count)!==Number(row.profile_count)||Number(row.orphan_profiles)!==0||Number(row.orphan_activities)!==0||Number(row.invalid_not_a_fit)!==0)throw new Error('0101 Lead CRM invariant is violated.');return{state:'PASS',intentCount:Number(row.intent_count),profileCount:Number(row.profile_count),orphanProfiles:0,orphanActivities:0,invalidNotAFit:0};}
export function verifyMigrationRunJobs(payload){const jobs=Array.isArray(payload?.jobs)?payload.jobs:[],matches=jobs.filter(job=>job?.name==='migrate');if(matches.length!==1)throw new Error('Expected exactly one migrate job, got '+matches.length+'.');const job=matches[0];if(job.status!=='completed'||job.conclusion!=='success')throw new Error('Migrate job is not terminal success.');return{state:'PASS',job_id:job.id??null};}
function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8'));}
function files(dir='migrations'){return fs.readdirSync(path.resolve(dir));}
if(new URL(import.meta.url).pathname===process.argv[1]){const[command,arg]=process.argv.slice(2);try{
  if(command==='verify-files'){validateCanonicalTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0101_FILES: PASS');}
  else if(command==='verify-target-files'){validateIsolatedTargetSet(files(arg??'migrations'));console.log('PROD_MIGRATION_0101_TARGET_FILES: PASS');}
  else if(command==='preflight-ledger')console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));
  else if(command==='postflight-ledger')console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));
  else if(command==='postflight-schema')console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));
  else if(command==='crm-invariant')console.log(JSON.stringify(verifyCrmInvariant(readJson(arg))));
  else if(command==='release-run-jobs')console.log(JSON.stringify(verifyMigrationRunJobs(readJson(arg))));
  else throw new Error('unknown command');
}catch(error){console.error('PROD_MIGRATION_0101_GUARD: FAIL_SAFE '+(error instanceof Error?error.message:String(error)));process.exit(1);}}
