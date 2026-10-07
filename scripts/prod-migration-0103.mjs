import fs from "node:fs";
import path from "node:path";

export const BASELINE_FILENAME="0102_pinoria_world_foundation_v1.sql";
export const TARGET_FILENAME="0103_workforce_availability_registration_control.sql";
export const EXPECTED_COLUMN="availability_registration_open";
export const EXPECTED_INDEX="idx_workforce_week_controls_availability_registration";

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
  if(hits.length!==1)throw new Error("Canonical 0103 migration drift: target count "+hits.length+".");
  const targetIndex=hits[0];
  if(targetIndex<1||names[targetIndex-1]!==BASELINE_FILENAME)throw new Error("Canonical 0103 predecessor drift.");
  const selected=includeTarget?names.slice(0,targetIndex+1):names.slice(0,targetIndex);
  return selected.map((name,index)=>({id:index+1,name}));
}
export function targetLedgerEntry(files){const row=canonicalLedger(files,{includeTarget:true}).find(row=>row.name===TARGET_FILENAME);if(!row)throw new Error("Canonical 0103 target ledger entry missing.");return row;}
export function validateCanonicalTargetSet(files){canonicalLedger(files,{includeTarget:true});return[TARGET_FILENAME];}
export function validateIsolatedTargetSet(files){const sql=files.filter(name=>name.endsWith(".sql")).sort();if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error("Isolated 0103 set drift: "+sql.join(", "));return sql;}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=="string"||!name)throw new Error("Production migration ledger contains an invalid id/name row.");return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return"row count "+applied.length+", expected "+expected.length;for(let i=0;i<expected.length;i++)if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return"row "+(i+1)+" mismatch";return null;}
export function classifyProductionLedger(applied,files){const baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});if(!mismatch(applied,complete))return{state:"ALREADY_COMPLETE",head:"0103"};if(!mismatch(applied,baseline))return{state:"READY",head:"0102"};throw new Error("Production migration ledger is not exact canonical 0001-0102 baseline or exact 0001-0103 completion.");}
export function verifyPostflight(applied,files){const expected=canonicalLedger(files,{includeTarget:true}),drift=mismatch(applied,expected);if(drift)throw new Error("Postflight migration ledger is not exact canonical 0001-0103 ("+drift+").");return{state:"PASS",head:"0103"};}
export function verifyColumnDefinition(payload){
  const row=normalizeRows(payload).find(row=>row?.name===EXPECTED_COLUMN);
  if(!row)throw new Error("0103 Workforce availability registration column is missing.");
  const type=String(row.type??"").toUpperCase(),notnull=Number(row.notnull),defaultValue=String(row.dflt_value??"").replace(/[()'\s]/g,"");
  if(type!=="INTEGER"||notnull!==1||defaultValue!=="0")throw new Error("0103 Workforce availability registration column definition drift.");
  return{state:"PASS",column:EXPECTED_COLUMN};
}
export function verifyIndexDefinition(payload){
  const row=normalizeRows(payload).find(row=>row?.type==="index"&&row?.name===EXPECTED_INDEX);
  if(!row)throw new Error("0103 Workforce availability registration index is missing.");
  const sql=String(row.sql??"").toLowerCase().replace(/\s+/g," ");
  if(!sql.includes("on workforce_week_controls(center_id, availability_registration_open, term_week_id)"))throw new Error("0103 Workforce availability registration index definition drift.");
  return{state:"PASS",index:EXPECTED_INDEX};
}
function readJson(file){return JSON.parse(fs.readFileSync(file,"utf8"));}
function files(dir="migrations"){return fs.readdirSync(path.resolve(dir));}
if(new URL(import.meta.url).pathname===process.argv[1]){
  const[command,arg]=process.argv.slice(2);
  try{
    if(command==="verify-files"){validateCanonicalTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0103_FILES: PASS");}
    else if(command==="verify-target-files"){validateIsolatedTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0103_TARGET_FILES: PASS");}
    else if(command==="preflight-ledger")console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==="postflight-ledger")console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));
    else if(command==="postflight-column")console.log(JSON.stringify(verifyColumnDefinition(readJson(arg))));
    else if(command==="postflight-index")console.log(JSON.stringify(verifyIndexDefinition(readJson(arg))));
    else throw new Error("unknown command");
  }catch(error){console.error("PROD_MIGRATION_0103_GUARD: FAIL_SAFE "+(error instanceof Error?error.message:String(error)));process.exit(1);}
}
