import fs from "node:fs";
import path from "node:path";

export const BASELINE_FILENAME="0104_pancake_conversation_deep_link.sql";
export const TARGET_FILENAME="0105_specialty_path_archive_fence.sql";
export const EXPECTED_TRIGGERS=["specialty_family_active_path_insert","specialty_family_active_path_update","specialty_module_active_path_insert","specialty_module_active_path_update","specialty_prerequisite_active_path_insert","specialty_prerequisite_active_path_delete","specialty_offer_active_path_insert","specialty_offer_active_path_update","specialty_reward_active_path_insert","specialty_reward_active_path_update","specialty_purchase_active_path_insert","specialty_entitlement_active_path_insert","specialty_claim_active_path_insert","specialty_completion_active_path_insert","specialty_physical_reward_active_path_insert","specialty_physical_reward_active_path_update","pinoria_student_relic_active_path_insert"];

export function canonicalMigrationNames(files){return files.filter(v=>/^\d{4}_.+\.sql$/.test(v)).sort();}
export function validateUniqueMigrationOrdinals(files){
  const names=canonicalMigrationNames(files),byOrdinal=new Map();
  for(const name of names){const ordinal=name.slice(0,4),rows=byOrdinal.get(ordinal)??[];rows.push(name);byOrdinal.set(ordinal,rows);}
  const duplicates=[...byOrdinal.entries()].filter(([ordinal,rows])=>Number(ordinal)>=99&&rows.length>1);
  if(duplicates.length)throw new Error("Canonical release-tail migration ordinal collision: "+duplicates.map(([ordinal,rows])=>ordinal+"=["+rows.join(",")+"]").join("; "));
  return names;
}
export function canonicalLedger(files,{includeTarget=true}={}){
  const names=validateUniqueMigrationOrdinals(files),hits=names.map((name,index)=>name===TARGET_FILENAME?index:-1).filter(index=>index>=0);
  if(hits.length!==1)throw new Error("Canonical 0105 migration drift: target count "+hits.length+".");
  const targetIndex=hits[0];
  if(targetIndex<1||names[targetIndex-1]!==BASELINE_FILENAME)throw new Error("Canonical 0105 predecessor drift.");
  const selected=includeTarget?names.slice(0,targetIndex+1):names.slice(0,targetIndex);
  return selected.map((name,index)=>({id:index+1,name}));
}
export function targetLedgerEntry(files){const row=canonicalLedger(files,{includeTarget:true}).find(row=>row.name===TARGET_FILENAME);if(!row)throw new Error("Canonical 0105 target ledger entry missing.");return row;}
export function validateCanonicalTargetSet(files){canonicalLedger(files,{includeTarget:true});return[TARGET_FILENAME];}
export function validateIsolatedTargetSet(files){const sql=files.filter(name=>name.endsWith(".sql")).sort();if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error("Isolated 0105 set drift: "+sql.join(", "));return sql;}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=="string"||!name)throw new Error("Production migration ledger contains an invalid id/name row.");return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return"row count "+applied.length+", expected "+expected.length;for(let i=0;i<expected.length;i++)if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return"row "+(i+1)+" mismatch";return null;}
export function classifyProductionLedger(applied,files){const baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});if(!mismatch(applied,complete))return{state:"ALREADY_COMPLETE",head:"0105"};if(!mismatch(applied,baseline))return{state:"READY",head:"0104"};throw new Error("Production migration ledger is not exact canonical pre-0105 baseline or exact 0105 completion.");}
export function verifyPostflight(applied,files){const expected=canonicalLedger(files,{includeTarget:true}),drift=mismatch(applied,expected);if(drift)throw new Error("Postflight migration ledger is not exact canonical 0105 completion ("+drift+").");return{state:"PASS",head:"0105"};}
function normalizeTriggerSql(value){return String(value??"").trim().replace(/;\s*$/," ").replace(/\s+/g," ").trim().toLowerCase();}
export function canonicalTriggerDefinitions(sqlText){
  const definitions=new Map();
  const pattern=/CREATE\s+TRIGGER\s+([A-Za-z0-9_]+)\b[\s\S]*?\bEND\s*;/gi;
  for(const match of sqlText.matchAll(pattern)){definitions.set(match[1],normalizeTriggerSql(match[0]));}
  const missing=EXPECTED_TRIGGERS.filter(name=>!definitions.has(name));
  if(missing.length||definitions.size!==EXPECTED_TRIGGERS.length)throw new Error("Canonical 0105 trigger definition drift: "+(missing.join(", ")||("count "+definitions.size)));
  return definitions;
}
export function verifySchemaTriggers(payload,canonicalSqlText=fs.readFileSync(new URL("../migrations/0105_specialty_path_archive_fence.sql",import.meta.url),"utf8")){
  const rows=normalizeRows(payload),byName=new Map(rows.filter(row=>row?.type==="trigger"&&typeof row?.name==="string").map(row=>[row.name,row]));
  const missing=EXPECTED_TRIGGERS.filter(name=>!byName.has(name));
  if(missing.length)throw new Error("0105 Specialty archive fence triggers missing: "+missing.join(", "));
  const expected=canonicalTriggerDefinitions(canonicalSqlText);
  for(const name of EXPECTED_TRIGGERS){
    const actual=normalizeTriggerSql(byName.get(name)?.sql);
    if(actual!==expected.get(name))throw new Error("0105 Specialty archive fence trigger drift: "+name);
  }
  return{state:"PASS",triggers:EXPECTED_TRIGGERS.length};
}
function readJson(file){return JSON.parse(fs.readFileSync(file,"utf8"));}
function files(dir="migrations"){return fs.readdirSync(path.resolve(dir));}
if(new URL(import.meta.url).pathname===process.argv[1]){
  const[command,arg]=process.argv.slice(2);
  try{
    if(command==="verify-files"){validateCanonicalTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0105_FILES: PASS");}
    else if(command==="verify-target-files"){validateIsolatedTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0105_TARGET_FILES: PASS");}
    else if(command==="preflight-ledger")console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==="postflight-ledger")console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==="postflight-schema")console.log(JSON.stringify(verifySchemaTriggers(readJson(arg))));
    else throw new Error("unknown command");
  }catch(error){console.error("PROD_MIGRATION_0105_GUARD: FAIL_SAFE "+(error instanceof Error?error.message:String(error)));process.exit(1);}
}
