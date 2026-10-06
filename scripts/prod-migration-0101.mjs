import fs from "node:fs";import path from "node:path";
export const BASELINE_FILENAME="0100_specialty_foundation_v1.sql";
export const TARGET_FILENAME="0101_pinoria_starter_onboarding.sql";
export const EXPECTED_SCHEMA_OBJECTS=[
["table","pinoria_self_wearable_variant_grants"],["index","idx_pinoria_self_variant_grants_self"],["table","pinoria_onboarding_set_bindings"],["table","pinoria_onboarding_grants"],["index","idx_pinoria_onboarding_one_available"],["index","idx_pinoria_onboarding_grant_history"],["table","pinoria_onboarding_sessions"],["index","idx_pinoria_onboarding_sessions_center"],["index","idx_pinoria_onboarding_one_open_session"],["index","idx_pinoria_onboarding_one_committed_session"],["index","idx_pinoria_characters_self"],["index","idx_pinoria_tv_presentation_queue"],["index","idx_pinoria_tv_one_active_center"],["trigger","pinoria_character_self_insert_guard"],["trigger","pinoria_character_self_update_guard"],["trigger","pinoria_character_loadout_insert_subject_guard"],["trigger","pinoria_character_loadout_slot_ownership_guard"],["trigger","pinoria_wish_mirror_tv_presentation"],["trigger","pinoria_tv_presentation_update_guard"],["trigger","pinoria_tv_presentation_delete_guard"]
];
export const EXPECTED_SQL_FRAGMENTS={
"pinoria_self_wearable_variant_grants":["starter_onboarding","pinoria_self_id","variant_id"],
"pinoria_onboarding_grants":["available","consumed","revoked","manual_rerun"],
"pinoria_onboarding_sessions":["open","committed","cancelled","expired","selected_set_id"],
"pinoria_character_loadout_slot_ownership_guard":["pinoria_self_wearable_variant_grants"],
"pinoria_wish_mirror_tv_presentation":["wish_reveal"]
};
export function canonicalMigrationNames(files){return files.filter(v=>/^\d{4}_.+\.sql$/.test(v)).sort();}
export function canonicalLedger(files,{includeTarget=true}={}){
 const names=canonicalMigrationNames(files);
 const hits=names.map((name,index)=>name===TARGET_FILENAME?index:-1).filter(index=>index>=0);
 if(hits.length!==1)throw new Error("Canonical 0101 migration drift: target count "+hits.length+".");
 const targetIndex=hits[0];
 if(targetIndex<1||names[targetIndex-1]!==BASELINE_FILENAME)throw new Error("Canonical 0101 predecessor drift.");
 const selected=includeTarget?names.slice(0,targetIndex+1):names.slice(0,targetIndex);
 return selected.map((name,index)=>({id:index+1,name}));
}
export function validateCanonicalTargetSet(files){canonicalLedger(files,{includeTarget:true});return[TARGET_FILENAME];}
export function validateIsolatedTargetSet(files){const sql=files.filter(name=>name.endsWith(".sql")).sort();if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error("Isolated 0101 set drift: "+sql.join(", "));return sql;}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=="string"||!name)throw new Error("Production migration ledger contains an invalid id/name row.");return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return"row count "+applied.length+", expected "+expected.length;for(let i=0;i<expected.length;i++)if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return"row "+(i+1)+" mismatch";return null;}
export function classifyProductionLedger(applied,files){const baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true}),all=canonicalMigrationNames(files).map((name,index)=>({id:index+1,name}));if(!mismatch(applied,complete))return{state:"ALREADY_COMPLETE",head:"0101"};if(applied.length>complete.length&&!mismatch(applied,all.slice(0,applied.length))&&!mismatch(applied.slice(0,complete.length),complete))return{state:"ALREADY_COMPLETE",head:String(applied.at(-1).name).slice(0,4),superseded:true};if(!mismatch(applied,baseline))return{state:"READY",head:"0100"};throw new Error("Production migration ledger is not exact canonical 0001-0100 baseline or a canonical ledger at/after exact 0001-0101 completion.");}
export function verifyPostflight(applied,files){const expected=canonicalLedger(files,{includeTarget:true}),drift=mismatch(applied,expected);if(drift)throw new Error("Postflight migration ledger is not exact canonical 0001-0101 ("+drift+").");return{state:"PASS",head:"0101"};}
export function verifySchemaObjects(payload){const rows=normalizeRows(payload),byName=new Map(rows.filter(r=>typeof r?.type==="string"&&typeof r?.name==="string").map(r=>[r.name,r]));const missing=EXPECTED_SCHEMA_OBJECTS.filter(([type,name])=>byName.get(name)?.type!==type);if(missing.length)throw new Error("0101 Pinoria onboarding schema objects missing: "+missing.map(([type,name])=>type+":"+name).join(", "));for(const [name,fragments] of Object.entries(EXPECTED_SQL_FRAGMENTS)){const sql=String(byName.get(name)?.sql??"").toLowerCase().replace(/\s+/g," ");for(const fragment of fragments)if(!sql.includes(fragment))throw new Error("0101 Pinoria onboarding schema definition drift for "+name+": missing "+fragment);}return{state:"PASS",objects:EXPECTED_SCHEMA_OBJECTS.length};}
function readJson(file){return JSON.parse(fs.readFileSync(file,"utf8"));}function files(dir="migrations"){return fs.readdirSync(path.resolve(dir));}
if(new URL(import.meta.url).pathname===process.argv[1]){const[command,arg]=process.argv.slice(2);try{if(command==="verify-files"){validateCanonicalTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0101_FILES: PASS");}else if(command==="verify-target-files"){validateIsolatedTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0101_TARGET_FILES: PASS");}else if(command==="preflight-ledger")console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));else if(command==="postflight-ledger")console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));else if(command==="postflight-schema")console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));else throw new Error("unknown command");}catch(error){console.error("PROD_MIGRATION_0101_GUARD: FAIL_SAFE "+(error instanceof Error?error.message:String(error)));process.exit(1);}}
