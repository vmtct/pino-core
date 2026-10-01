import fs from "node:fs";import path from "node:path";
export const BASELINE_FILENAME="0099_display_runtime_platform_foundation.sql";
export const TARGET_FILENAME="0100_specialty_foundation_v1.sql";
export const EXPECTED_SCHEMA_OBJECTS=[
["table","specialty_offers"],["table","pinoria_relics"],["table","specialty_reward_definitions"],["table","specialty_purchases"],["table","specialty_bill_items"],["table","specialty_allocations"],["table","specialty_unit_claims"],["table","specialty_completions"],["table","specialty_physical_reward_grants"],["table","pinoria_student_relic_grants"],
["trigger","specialty_offer_delete_guard"],["trigger","specialty_purchase_offer_snapshot_guard"],["trigger","specialty_purchase_subscription_guard"],["trigger","specialty_bill_item_snapshot_guard"],["trigger","specialty_allocation_purchase_guard"],["trigger","specialty_unit_claim_path_guard"],["trigger","specialty_unit_claim_balance_guard"],["trigger","specialty_unit_claim_service_unit_guard"],["trigger","specialty_physical_reward_lineage_guard"],["trigger","pinoria_student_relic_grant_lineage_guard"],["trigger","bill_void_financial_guard"],["trigger","payment_transaction_confirmed_insert_guard"],["trigger","payment_transaction_void_financial_guard"]
];
export const EXPECTED_SQL_FRAGMENTS={
"specialty_offers":["specialty_module_id","offer_mode","list_price_minor"],
"specialty_purchases":["specialty_offer_id","bill_id","policy_source"],
"specialty_bill_items":["specialty_purchase_id","unit_price_minor"],
"specialty_allocations":["specialty_purchase_id","allocated_units"],
"specialty_unit_claims":["specialty_allocation_id","session_id","quantity"],
"specialty_completions":["specialty_allocation_id","policy_source"],
"bill_void_financial_guard":["billing_"],
"payment_transaction_confirmed_insert_guard":["billing_"],
"payment_transaction_void_financial_guard":["billing_"]
};
export function canonicalMigrationNames(files){return files.filter(v=>/^\d{4}_.+\.sql$/.test(v)).sort();}
export function canonicalLedger(files,{includeTarget=true}={}){
 const names=canonicalMigrationNames(files);
 const hits=names.map((name,index)=>name===TARGET_FILENAME?index:-1).filter(index=>index>=0);
 if(hits.length!==1)throw new Error("Canonical 0100 migration drift: target count "+hits.length+".");
 const targetIndex=hits[0];
 if(targetIndex<1||names[targetIndex-1]!==BASELINE_FILENAME)throw new Error("Canonical 0100 predecessor drift.");
 const selected=includeTarget?names:names.slice(0,targetIndex);
 return selected.map((name,index)=>({id:index+1,name}));
}
export function validateCanonicalTargetSet(files){canonicalLedger(files,{includeTarget:true});return[TARGET_FILENAME];}
export function validateIsolatedTargetSet(files){const sql=files.filter(name=>name.endsWith(".sql")).sort();if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error("Isolated 0100 set drift: "+sql.join(", "));return sql;}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=="string"||!name)throw new Error("Production migration ledger contains an invalid id/name row.");return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return"row count "+applied.length+", expected "+expected.length;for(let i=0;i<expected.length;i++)if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return"row "+(i+1)+" mismatch";return null;}
export function classifyProductionLedger(applied,files){const baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});if(!mismatch(applied,complete))return{state:"ALREADY_COMPLETE",head:"0100"};if(!mismatch(applied,baseline))return{state:"READY",head:"0099"};throw new Error("Production migration ledger is not exact canonical 0001-0099 baseline or exact 0001-0100 completion.");}
export function verifyPostflight(applied,files){const expected=canonicalLedger(files,{includeTarget:true}),drift=mismatch(applied,expected);if(drift)throw new Error("Postflight migration ledger is not exact canonical 0001-0100 ("+drift+").");return{state:"PASS",head:"0100"};}
export function verifySchemaObjects(payload){const rows=normalizeRows(payload),byName=new Map(rows.filter(r=>typeof r?.type==="string"&&typeof r?.name==="string").map(r=>[r.name,r]));const missing=EXPECTED_SCHEMA_OBJECTS.filter(([type,name])=>byName.get(name)?.type!==type);if(missing.length)throw new Error("0100 specialty schema objects missing: "+missing.map(([type,name])=>type+":"+name).join(", "));for(const [name,fragments] of Object.entries(EXPECTED_SQL_FRAGMENTS)){const sql=String(byName.get(name)?.sql??"").toLowerCase().replace(/\s+/g," ");for(const fragment of fragments)if(!sql.includes(fragment))throw new Error("0100 specialty schema definition drift for "+name+": missing "+fragment);}return{state:"PASS",objects:EXPECTED_SCHEMA_OBJECTS.length};}
export function verifySpecialtyInvariant(payload){const row=normalizeRows(payload)[0];if(!row||Number(row.invalid_count)!==0)throw new Error("0100 specialty invariant is violated.");return{state:"PASS",invalidCount:0};}
function readJson(file){return JSON.parse(fs.readFileSync(file,"utf8"));}function files(dir="migrations"){return fs.readdirSync(path.resolve(dir));}
if(new URL(import.meta.url).pathname===process.argv[1]){const[command,arg]=process.argv.slice(2);try{if(command==="verify-files"){validateCanonicalTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0100_FILES: PASS");}else if(command==="verify-target-files"){validateIsolatedTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0100_TARGET_FILES: PASS");}else if(command==="preflight-ledger")console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));else if(command==="postflight-ledger")console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));else if(command==="postflight-schema")console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));else if(command==="specialty-invariant")console.log(JSON.stringify(verifySpecialtyInvariant(readJson(arg))));else throw new Error("unknown command");}catch(error){console.error("PROD_MIGRATION_0100_GUARD: FAIL_SAFE "+(error instanceof Error?error.message:String(error)));process.exit(1);}}
