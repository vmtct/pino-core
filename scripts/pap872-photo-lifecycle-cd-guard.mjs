/** PAP-872: pure Staging photo lifecycle CD evidence checks.
 * No network, credentials, config writes, deployment or R2 deletion authority.
 * A protected exact-main release must independently acquire these observations
 * and check the feature's actual JIT admission before any activation. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {verifyStagingMigrationLedger} from "./staging-cd-guard.mjs";

const worker="pino-core-staging",db="a1eb92f1-66b8-4f03-a01b-73dfec1480f4",bucket="pino-staff-documents-staging";
const mode="WORKFORCE_PHOTO_LIFECYCLE_MODE",identity="STAFF_DOCUMENTS_BUCKET_IDENTITY";
const migration="0219_workforce_checkout_photo_evidence.sql",predecessor="0218_pinoria_guest_house_visit.sql";
const digest=v=>createHash("sha256").update(v).digest("hex");
const migrationHash="80e9f83467493bb61b94ced1a310cfc74701468d073203e45c5a0176d31f5b14";
const predecessorHash="f54798183c61da986c0a03f89b47e4919524dedf93e0dc24f8c351a0ad0b760e";
const tables=["workforce_checkout_photo_evidence","workforce_checkout_photo_missing_events","workforce_checkout_photo_orphan_claims","workforce_photo_lifecycle_cursor"];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{40}$/,run=/^[1-9][0-9]*$/;
function readMode(has,get){
 if(!has(mode)){assert.ok(!has(identity),"Orphan photo bucket identity");return "ABSENT";}
 const value=get(mode);
 assert.ok(value==="ON"||value==="OFF","Invalid photo lifecycle mode");
 assert.ok(has(identity)&&get(identity)===bucket,"Exact staging photo bucket identity required");
 return value;
}
export function readPhotoLifecycleSource(c){
 const s=c?.env?.staging,p=c?.env?.production;
 assert.ok(c?.keep_vars===true&&c.vars?.APP_ENV==="development"&&s?.name===worker&&s.vars?.APP_ENV==="staging"&&p?.name==="pino-core"&&p.vars?.APP_ENV==="production","Wrong Core environment");
 for(const [name,e] of [["development",c],...Object.entries(c.env)]){
  if(name==="staging")continue;
  assert.ok(!Object.hasOwn(e.vars??{},mode)&&!Object.hasOwn(e.vars??{},identity),"Lifecycle settings must be staging-only");
  assert.ok(!(e.d1_databases??[]).some(x=>x.database_id===db)&&!(e.r2_buckets??[]).some(x=>x.bucket_name===bucket),"Nonstaging storage aliases staging");
 }
 const d=s.d1_databases?.filter(x=>x.binding==="DB"),r=s.r2_buckets?.filter(x=>x.binding==="STAFF_DOCUMENTS");
 assert.ok(d?.length===1&&d[0].database_id===db&&d[0].database_name===worker&&d[0].migrations_dir==="migrations","Wrong staging D1");
 assert.ok(r?.length===1&&r[0].bucket_name===bucket,"Wrong staging R2");
 assert.deepEqual(s.triggers?.crons,["*/15 * * * *"],"Unexpected photo lifecycle cron");
 return readMode(k=>Object.hasOwn(s.vars,k),k=>s.vars[k]);
}
function readServing(e,versionId){
 assert.ok(e?.schedules?.success===true&&Array.isArray(e.schedules.result?.schedules),"Missing provider cron evidence");
 assert.deepEqual(e.schedules.result.schedules.map(x=>x?.cron),["*/15 * * * *"],"Unexpected served photo lifecycle cron");
 const a=e?.deployments?.result?.deployments?.[0],v=a?.versions,b=e?.version?.result?.resources?.bindings;
 assert.ok(uuid.test(versionId??"")&&e?.deployments?.success===true&&v?.length===1&&v[0].version_id===versionId&&v[0].percentage===100&&e?.version?.success===true&&e.version.result.id===versionId&&Array.isArray(b)&&b.every(x=>typeof x?.name==="string"&&typeof x.type==="string")&&new Set(b.map(x=>x.name)).size===b.length,"Ambiguous photo serving evidence");
 const bindings=new Map(b.map(x=>[x.name,x])),annotation=a.annotations?.["workers/message"];
 assert.ok(/^staging sha=[0-9a-f]{40} run=[1-9][0-9]*$/.test(annotation??""),"Guarded staging provenance required");
 assert.ok(bindings.get("APP_ENV")?.type==="plain_text"&&bindings.get("APP_ENV").text==="staging"&&bindings.get("DB")?.type==="d1"&&bindings.get("DB").id===db&&bindings.get("STAFF_DOCUMENTS")?.type==="r2_bucket"&&bindings.get("STAFF_DOCUMENTS").bucket_name===bucket,"Wrong served staging storage");
 const current=readMode(k=>bindings.has(k),k=>{const v=bindings.get(k);assert.equal(v?.type,"plain_text","Unexpected lifecycle binding type");return v.text;});
 return {mode:current,annotation};
}
export function assertPhotoLifecycleMigration(e,phase){
 assert.ok(e?.databaseId===db&&Array.isArray(e.appliedNames)&&e.migrationSources&&Array.isArray(e.schemaNames)&&Array.isArray(e.foreignKeyViolations),"Missing migration evidence");
 assert.equal(digest(e.migrationSources[migration]??""),migrationHash,"Camera migration bytes drift");
 assert.equal(digest(e.migrationSources[predecessor]??""),predecessorHash,"Camera predecessor bytes drift");
 const at=e.appliedNames.indexOf(migration);
 assert.ok(at>0&&e.appliedNames[at-1]===predecessor&&e.appliedNames.lastIndexOf(migration)===at,"Camera migration not actually applied in order");
 assert.deepEqual([...e.schemaNames].sort(),[...tables].sort(),"Incomplete Camera schema");
 assert.deepEqual(e.foreignKeyViolations,[],"D1 foreign key violations");
 const proof=verifyStagingMigrationLedger({mode:phase,appliedNames:e.appliedNames,migrationSources:e.migrationSources});
 assert.deepEqual(proof.pending,[],"Photo lifecycle requires complete applied source ledger");
 return proof;
}
export function assertPhotoLifecycleCdPre({config,previousVersionId,coreEvidence,migrationEvidence}){
 const to=readPhotoLifecycleSource(config),from=readServing(coreEvidence,previousVersionId).mode;
 if(to==="ABSENT")assert.equal(from,"ABSENT","keep_vars requires explicit OFF after a configured lifecycle");
 const requiresActivationAdmission=to==="ON"&&from!=="ON";
 if(to==="ON")assertPhotoLifecycleMigration(migrationEvidence,"before");
 return {from,to,previousVersionId,requiresActivationAdmission,authorization:"NOT_EVALUATED"};
}
export function assertPhotoLifecycleCdPost({config,coreEvidence,versionId,sourceSha,runId,migrationEvidence}){
 assert.ok(sha.test(sourceSha??"")&&run.test(runId??""),"Invalid exact deployment identity");
 assert.ok(!coreEvidence?.rollback,"Rollback proof is preflight only");
 const to=readPhotoLifecycleSource(config),actual=readServing(coreEvidence,versionId);
 assert.equal(actual.annotation,"staging sha="+sourceSha+" run="+runId,"Lifecycle serving provenance drift");
 assert.equal(actual.mode,to,"Lifecycle serving mode drift");
 if(to==="ON")assertPhotoLifecycleMigration(migrationEvidence,"after");
 return {mode:to,versionId,authorization:"NOT_EVALUATED"};
}
