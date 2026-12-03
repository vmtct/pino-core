import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync,readdirSync} from "node:fs";
import {decodePhotoLifecycleD1Evidence,evaluatePhotoLifecycleReceipt} from "./pap872-photo-lifecycle-receipt.mjs";
const db="a1eb92f1-66b8-4f03-a01b-73dfec1480f4",bucket="pino-staff-documents-staging",id="12345678-1234-1234-1234-123456789abc",sourceSha="a".repeat(40),runId="42";
const dir=new URL("../migrations/",import.meta.url);
const migrationSources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
const names=Object.keys(migrationSources).sort();
const schema=["workforce_checkout_photo_evidence","workforce_checkout_photo_missing_events","workforce_checkout_photo_orphan_claims","workforce_photo_lifecycle_cursor"];
const receipt=results=>[{success:true,results}];
function fixture(){return {databaseId:db,ledgerReceipt:receipt(names.map((name,i)=>({id:i+1,name,applied_at:"synthetic"}))),schemaReceipt:receipt(schema.map(name=>({name}))),foreignKeyReceipt:receipt([]),migrationSources};}
const baseConfig=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
function cfg(on){const c=structuredClone(baseConfig);if(on){c.env.staging.vars.WORKFORCE_PHOTO_LIFECYCLE_MODE="ON";c.env.staging.vars.STAFF_DOCUMENTS_BUCKET_IDENTITY=bucket;}return c;}
function serving(on){
 const bindings=[{name:"APP_ENV",type:"plain_text",text:"staging"},{name:"DB",type:"d1",id:db},{name:"STAFF_DOCUMENTS",type:"r2_bucket",bucket_name:bucket}];
 if(on)bindings.push({name:"WORKFORCE_PHOTO_LIFECYCLE_MODE",type:"plain_text",text:"ON"},{name:"STAFF_DOCUMENTS_BUCKET_IDENTITY",type:"plain_text",text:bucket});
 return {schedules:{success:true,result:{schedules:[{cron:"*/15 * * * *"}]}},deployments:{success:true,result:{deployments:[{versions:[{version_id:id,percentage:100}],annotations:{"workers/message":"staging sha="+sourceSha+" run="+runId}}]}},version:{success:true,result:{id,resources:{bindings}}}};
}
test("PAP-872 decode exact single successful D1 envelopes in order without granting authority",()=>{
 const result=decodePhotoLifecycleD1Evidence(fixture());
 assert.deepEqual(result.appliedNames,names);
 assert.deepEqual(result.schemaNames,schema);
 assert.deepEqual(result.foreignKeyViolations,[]);
 assert.equal(result.databaseId,db);
});
test("PAP-872 reject missing target, invalid manifest, multiple, unsuccessful or malformed envelopes",()=>{
 const mutations=[
 f=>{f.databaseId="other";},f=>{f.migrationSources={};},f=>{f.migrationSources={"invalid.sql":"x"};},
 f=>{f.ledgerReceipt.push({success:true,results:[]});},f=>{f.schemaReceipt[0].success=false;},f=>{delete f.foreignKeyReceipt;},
 f=>{f.ledgerReceipt[0].results=null;},f=>{f.schemaReceipt[0].results=[null];}
 ];
 for(const change of mutations){const f=fixture();change(f);assert.throws(()=>decodePhotoLifecycleD1Evidence(f));}
});
test("PAP-872 reject invalid ordered IDs, names and duplicate ledger/schema rows",()=>{
 const mutations=[
 f=>{f.ledgerReceipt[0].results[1].id=1;},f=>{f.ledgerReceipt[0].results[0].id="1";},
 f=>{f.ledgerReceipt[0].results[0].name="bad";},f=>{f.ledgerReceipt[0].results[1].name=names[0];},
 f=>{f.schemaReceipt[0].results.push({name:schema[0]});},f=>{f.schemaReceipt[0].results[0].extra=true;}
 ];
 for(const change of mutations){const f=fixture();change(f);assert.throws(()=>decodePhotoLifecycleD1Evidence(f));}
});
test("PAP-872 full pre/post raw evidence path fails closed and never evaluates authorization",()=>{
 const pre={phase:"pre",config:cfg(true),versionId:id,coreEvidence:serving(false),d1:fixture()};
 assert.equal(evaluatePhotoLifecycleReceipt(pre).requiresActivationAdmission,true);
 assert.equal(evaluatePhotoLifecycleReceipt(pre).authorization,"NOT_EVALUATED");
 const post={phase:"post",config:cfg(true),versionId:id,sourceSha,runId,coreEvidence:serving(true),d1:fixture()};
 assert.equal(evaluatePhotoLifecycleReceipt(post).mode,"ON");
 assert.equal(evaluatePhotoLifecycleReceipt(post).authorization,"NOT_EVALUATED");
 assert.equal(evaluatePhotoLifecycleReceipt({phase:"pre",config:cfg(false),versionId:id,coreEvidence:serving(false)}).to,"ABSENT");
 assert.throws(()=>evaluatePhotoLifecycleReceipt({...pre,d1:undefined}));
 assert.throws(()=>evaluatePhotoLifecycleReceipt({...pre,phase:"wrong"}));
 const pending=fixture();pending.ledgerReceipt[0].results.pop();assert.throws(()=>evaluatePhotoLifecycleReceipt({...pre,d1:pending}));
 const fk=fixture();fk.foreignKeyReceipt=receipt([{table:"synthetic"}]);assert.throws(()=>evaluatePhotoLifecycleReceipt({...post,d1:fk}));
 const incomplete=fixture();incomplete.schemaReceipt[0].results.pop();assert.throws(()=>evaluatePhotoLifecycleReceipt({...post,d1:incomplete}));
});
