import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync,readdirSync} from "node:fs";
import {readPhotoLifecycleSource,assertPhotoLifecycleCdPre,assertPhotoLifecycleCdPost,assertPhotoLifecycleMigration} from "./pap872-photo-lifecycle-cd-guard.mjs";
const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
const db="a1eb92f1-66b8-4f03-a01b-73dfec1480f4",bucket="pino-staff-documents-staging";
const mode="WORKFORCE_PHOTO_LIFECYCLE_MODE",identity="STAFF_DOCUMENTS_BUCKET_IDENTITY",id="12345678-1234-1234-1234-123456789abc",sourceSha="1".repeat(40),runId="1234";
const name="0219_workforce_checkout_photo_evidence.sql";
const dir=new URL("../migrations/",import.meta.url);
const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
const names=Object.keys(sources).sort();
const evidence={databaseId:db,appliedNames:names,migrationSources:sources,schemaNames:["workforce_checkout_photo_evidence","workforce_checkout_photo_missing_events","workforce_checkout_photo_orphan_claims","workforce_photo_lifecycle_cursor"],foreignKeyViolations:[]};
function cfg(value){const c=structuredClone(config);if(value!==undefined){c.env.staging.vars[mode]=value;c.env.staging.vars[identity]=bucket;}return c;}
function serving(value){
 const bindings=[{name:"APP_ENV",type:"plain_text",text:"staging"},{name:"DB",type:"d1",id:db},{name:"STAFF_DOCUMENTS",type:"r2_bucket",bucket_name:bucket}];
 if(value!==undefined)bindings.push({name:mode,type:"plain_text",text:value},{name:identity,type:"plain_text",text:bucket});
 return {schedules:{success:true,result:{schedules:[{cron:"*/15 * * * *"}]}},deployments:{success:true,result:{deployments:[{versions:[{version_id:id,percentage:100}],annotations:{"workers/message":"staging sha="+sourceSha+" run="+runId}}]}},version:{success:true,result:{id,resources:{bindings}}}};
}
const pre=(c,coreEvidence,migrationEvidence)=>assertPhotoLifecycleCdPre({config:c,previousVersionId:id,coreEvidence,migrationEvidence});
const post=(c,coreEvidence,migrationEvidence)=>assertPhotoLifecycleCdPost({config:c,coreEvidence,versionId:id,sourceSha,runId,migrationEvidence});
test("PAP-872 current dormant config and explicit OFF never imply activation",()=>{
 assert.equal(readPhotoLifecycleSource(config),"ABSENT");
 assert.deepEqual(pre(cfg(),serving()),{from:"ABSENT",to:"ABSENT",previousVersionId:id,requiresActivationAdmission:false,authorization:"NOT_EVALUATED"});
 assert.equal(pre(cfg("OFF"),serving("ON")).to,"OFF");
 assert.equal(post(cfg("OFF"),serving("OFF")).mode,"OFF");
 for(const value of ["ON","OFF"])assert.throws(()=>pre(cfg(),serving(value)),/keep_vars/);
});
test("PAP-872 initial ON needs actual ordered Camera migration and external admission; no authority inferred",()=>{
 for(const from of [undefined,"OFF"]){assert.throws(()=>pre(cfg("ON"),serving(from)),/Missing migration evidence/);assert.equal(pre(cfg("ON"),serving(from),evidence).requiresActivationAdmission,true);}
 assert.equal(pre(cfg("ON"),serving("ON"),evidence).requiresActivationAdmission,false);
 assert.equal(post(cfg("ON"),serving("ON"),evidence).authorization,"NOT_EVALUATED");
 assert.throws(()=>post(cfg("ON"),serving("ON")),/Missing migration evidence/);
});
test("PAP-872 deny development/production flag or staging storage alias, wrong source bucket, DB, cron or mode",()=>{
 const mutations=[
 c=>{c.vars[mode]="ON";},c=>{c.env.production.vars[identity]=bucket;},c=>{c.env.production.r2_buckets[0].bucket_name=bucket;},c=>{c.env.staging.r2_buckets.find(x=>x.binding==="STAFF_DOCUMENTS").bucket_name="pino-staff-documents-prod";},c=>{c.env.staging.d1_databases.find(x=>x.binding==="DB").database_id="wrong";},c=>{c.env.staging.triggers.crons=["* * * * *"];},c=>{c.env.staging.vars[mode]="true";},c=>{delete c.env.staging.vars[mode];}
 ];
 for(const mutate of mutations){const c=cfg("ON");mutate(c);assert.throws(()=>readPhotoLifecycleSource(c));}
});
test("PAP-872 deny ambiguous provider, wrong binding type, production R2, unexpected mode and serving drift",()=>{
 const mutations=[
 e=>{e.deployments.result.deployments[0].versions[0].percentage=99;},e=>{e.version.result.id="wrong";},e=>{e.version.result.resources.bindings.push(e.version.result.resources.bindings[0]);},e=>{e.version.result.resources.bindings.find(b=>b.name==="STAFF_DOCUMENTS").bucket_name="pino-staff-documents-prod";},e=>{e.version.result.resources.bindings.find(b=>b.name===mode).type="secret_text";},e=>{e.version.result.resources.bindings.find(b=>b.name===identity).text="wrong";},e=>{e.deployments.result.deployments[0].annotations["workers/message"]="wrong";}];
 for(const mutate of mutations){const e=serving("ON");mutate(e);assert.throws(()=>post(cfg("ON"),e,evidence));}
 assert.throws(()=>post(cfg("ON"),serving("OFF"),evidence),/mode drift/);
 const e=serving("ON");e.deployments.result.deployments[0].annotations["workers/message"]="staging sha="+"2".repeat(40)+" run="+runId;assert.throws(()=>post(cfg("ON"),e,evidence),/provenance drift/);
});
test("PAP-872 provider cron must be actual, exact and unique before and after",()=>{
 const mutations=[e=>{delete e.schedules;},e=>{e.schedules.success=false;},e=>{e.schedules.result.schedules=[];},e=>{e.schedules.result.schedules.push({cron:"*/15 * * * *"});},e=>{e.schedules.result.schedules[0].cron="* * * * *";}];
 for(const mutate of mutations){const e=serving("OFF");mutate(e);assert.throws(()=>pre(cfg("ON"),e,evidence));assert.throws(()=>post(cfg("OFF"),e));}
});
test("PAP-872 requires fully applied source ledger before enabling, not only applied Camera migration",()=>{
 const next={...evidence,migrationSources:{...sources,"0220_synthetic_pending.sql":"CREATE TABLE synthetic_pending (id TEXT PRIMARY KEY);"}};
 assert.throws(()=>assertPhotoLifecycleMigration(next,"before"));
 assert.throws(()=>pre(cfg("ON"),serving("OFF"),next));
});
test("PAP-872 deny missing, duplicate, altered migration, missing schema or FK violations",()=>{
 assert.equal(assertPhotoLifecycleMigration(evidence,"after").result,"PASS");
 for(const invalid of [
 {...evidence,databaseId:"other"},{...evidence,appliedNames:names.slice(0,-1)},{...evidence,appliedNames:[...names,name]},
 {...evidence,migrationSources:{...sources,[name]:sources[name]+"\n-- drift"}},
 {...evidence,migrationSources:{...sources,"0218_pinoria_guest_house_visit.sql":sources["0218_pinoria_guest_house_visit.sql"]+"\n-- drift"}},
 {...evidence,schemaNames:evidence.schemaNames.slice(0,-1)},{...evidence,foreignKeyViolations:[{}]}
 ])assert.throws(()=>assertPhotoLifecycleMigration(invalid,"after"));
});
