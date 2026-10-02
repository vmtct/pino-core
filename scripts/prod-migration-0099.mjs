import fs from "node:fs";import path from "node:path";
export const BASELINE_FILENAME="0098_access_staff_password_reset_challenges.sql";
export const TARGET_FILENAME="0099_display_runtime_platform_foundation.sql";
export const EXPECTED_SCHEMA_OBJECTS=[
["table","display_definitions"],["table","display_devices"],["table","display_runtime_sessions"],
["index","idx_display_definitions_scope"],["index","idx_display_devices_center"],["index","idx_display_runtime_sessions_active"],["index","idx_display_runtime_sessions_device"],
["trigger","display_definition_contract_immutable"],["trigger","display_definition_no_delete"],["trigger","display_device_no_delete"],["trigger","display_runtime_session_no_delete"]
];
export const EXPECTED_SQL_FRAGMENTS={
"display_definitions":["runtime_type","scope_type","orientation","target_aspect_ratio","definition_version"],
"display_devices":["default_display_id","actual_orientation","viewport_width","viewport_height"],
"display_runtime_sessions":["token_hash","launched_by_user_id","effective_scope_type","expires_at"],
"display_definition_contract_immutable":["display_definition_contract_immutable"],
"display_definition_no_delete":["display_definition_delete_forbidden"],
"display_device_no_delete":["display_device_delete_forbidden"],
"display_runtime_session_no_delete":["display_runtime_session_delete_forbidden"]
};
export function canonicalMigrationNames(files){return files.filter(v=>/^\d{4}_.+\.sql$/.test(v)).sort();}
export function canonicalLedger(files,{includeTarget=true}={}){
 const names=canonicalMigrationNames(files);
 const hits=names.map((name,index)=>name===TARGET_FILENAME?index:-1).filter(index=>index>=0);
 if(hits.length!==1)throw new Error("Canonical 0099 migration drift: target count "+hits.length+".");
 const targetIndex=hits[0];
 if(targetIndex<1||names[targetIndex-1]!==BASELINE_FILENAME)throw new Error("Canonical 0099 predecessor drift.");
 const selected=includeTarget?names.slice(0,targetIndex+1):names.slice(0,targetIndex);
 return selected.map((name,index)=>({id:index+1,name}));
}
export function validateCanonicalTargetSet(files){canonicalLedger(files,{includeTarget:true});return[TARGET_FILENAME];}
export function validateIsolatedTargetSet(files){const sql=files.filter(name=>name.endsWith(".sql")).sort();if(sql.length!==1||sql[0]!==TARGET_FILENAME)throw new Error("Isolated 0099 set drift: "+sql.join(", "));return sql;}
export function normalizeRows(payload){const containers=Array.isArray(payload)?payload:[payload],rows=[];for(const item of containers)rows.push(...(item?.results??item?.result?.[0]?.results??item?.result?.results??[]));return rows;}
export function normalizeLedgerRows(payload){return normalizeRows(payload).map(row=>{const id=Number(row?.id),name=row?.name;if(!Number.isInteger(id)||id<1||typeof name!=="string"||!name)throw new Error("Production migration ledger contains an invalid id/name row.");return{id,name};});}
function mismatch(applied,expected){if(applied.length!==expected.length)return"row count "+applied.length+", expected "+expected.length;for(let i=0;i<expected.length;i++)if(applied[i].id!==expected[i].id||applied[i].name!==expected[i].name)return"row "+(i+1)+" mismatch";return null;}
function hasCanonicalPrefix(applied,expected){return applied.length>=expected.length&&expected.every((r,i)=>applied[i]?.id===r.id&&applied[i]?.name===r.name);}
export function classifyProductionLedger(applied,files){const baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});if(hasCanonicalPrefix(applied,complete))return{state:"ALREADY_COMPLETE",head:"0099"};if(!mismatch(applied,baseline))return{state:"READY",head:"0098"};throw new Error("Production migration ledger is not exact canonical 0001-0098 baseline or exact 0001-0099 completion.");}
export function verifyPostflight(applied,files){const expected=canonicalLedger(files,{includeTarget:true}),drift=mismatch(applied,expected);if(drift)throw new Error("Postflight migration ledger is not exact canonical 0001-0099 ("+drift+").");return{state:"PASS",head:"0099"};}
function normalizeSchemaSql(sql){return String(sql??"").trim().replace(/;\s*$/,"").replace(/["`]/g,"").replace(/\s+/g," ").replace(/\s*([(),=<>])\s*/g,"$1").toLowerCase();}
export function expectedSchemaSqlFromMigration(sql){const out=new Map();for(const[type,name]of EXPECTED_SCHEMA_OBJECTS){const kind=type.toUpperCase();const pattern=type==="trigger"?new RegExp("CREATE\\s+TRIGGER\\s+"+name+"[\\s\\S]*?END\\s*;","i"):new RegExp("CREATE\\s+"+kind+"\\s+"+name+"[\\s\\S]*?;","i");const hit=String(sql).match(pattern);if(!hit)throw new Error("Canonical 0099 SQL missing "+type+":"+name);out.set(name,normalizeSchemaSql(hit[0]));}return out;}
export function verifySchemaObjects(payload,migrationSql=fs.readFileSync(path.resolve("migrations",TARGET_FILENAME),"utf8")){const rows=normalizeRows(payload),byName=new Map(rows.filter(r=>typeof r?.type==="string"&&typeof r?.name==="string").map(r=>[r.name,r]));const missing=EXPECTED_SCHEMA_OBJECTS.filter(([type,name])=>byName.get(name)?.type!==type);if(missing.length)throw new Error("0099 schema objects missing: "+missing.map(([type,name])=>type+":"+name).join(", "));const expected=expectedSchemaSqlFromMigration(migrationSql);for(const[type,name]of EXPECTED_SCHEMA_OBJECTS){const actual=normalizeSchemaSql(byName.get(name)?.sql);if(actual!==expected.get(name))throw new Error("0099 schema definition drift for "+type+":"+name);}return{state:"PASS",objects:EXPECTED_SCHEMA_OBJECTS.length,definitions:"EXACT"};}
export function verifyDisplayInvariant(payload){const row=normalizeRows(payload)[0];if(!row||Number(row.invalid_count)!==0)throw new Error("0095 display invariant is violated.");return{state:"PASS",invalidCount:0};}
function readJson(file){return JSON.parse(fs.readFileSync(file,"utf8"));}function files(dir="migrations"){return fs.readdirSync(path.resolve(dir));}
if(new URL(import.meta.url).pathname===process.argv[1]){const[command,arg]=process.argv.slice(2);try{if(command==="verify-files"){validateCanonicalTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0099_FILES: PASS");}else if(command==="verify-target-files"){validateIsolatedTargetSet(files(arg??"migrations"));console.log("PROD_MIGRATION_0099_TARGET_FILES: PASS");}else if(command==="preflight-ledger")console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)),files())));else if(command==="postflight-ledger")console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)),files())));else if(command==="postflight-schema")console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));else if(command==="display-invariant")console.log(JSON.stringify(verifyDisplayInvariant(readJson(arg))));else throw new Error("unknown command");}catch(error){console.error("PROD_MIGRATION_0099_GUARD: FAIL_SAFE "+(error instanceof Error?error.message:String(error)));process.exit(1);}}
