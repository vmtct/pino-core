import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {Readable} from "node:stream";
import {dormantReceipt,runDormantReceiptCli} from "./pap872-photo-lifecycle-receipt-cli.mjs";
const id="12345678-1234-1234-1234-123456789abc",sha="a".repeat(40),run="42";
const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));

function evidence(){
 return {coreEvidence:{
  schedules:{success:true,result:{schedules:[{cron:"*/15 * * * *"}]}},
  deployments:{success:true,result:{deployments:[{versions:[{version_id:id,percentage:100}],annotations:{"workers/message":"staging sha="+sha+" run="+run}}]}},
  version:{success:true,result:{id,resources:{bindings:[
   {name:"APP_ENV",type:"plain_text",text:"staging"},
   {name:"DB",type:"d1",id:"a1eb92f1-66b8-4f03-a01b-73dfec1480f4"},
   {name:"STAFF_DOCUMENTS",type:"r2_bucket",bucket_name:"pino-staff-documents-staging"},
   {name:"SYNTHETIC_SECRET_MARKER",type:"secret_text",text:"never-echo-marker"}
  ]}}}
 }};
}
async function invoke(args,input,readConfig=()=>config){
 const bytes=Buffer.isBuffer(input)?input:Buffer.from(input);
 const split=Math.floor(bytes.length/2);
 let stdout="",stderr="";
 const status=await runDormantReceiptCli(args,Readable.from([bytes.subarray(0,split),bytes.subarray(split)]),readConfig,
  message=>{stdout+=message+"\n";},message=>{stderr+=message+"\n";});
 return {status,stdout,stderr};
}
test("PAP-872 offline CLI emits only sanitized exact pre/post dormant proof",async()=>{
 const e=JSON.stringify(evidence());
 for(const args of [["pre",id],["post",id,sha,run]]){
  const p=await invoke(args,e);assert.equal(p.status,0,p.stderr);
  const proof=JSON.parse(p.stdout);assert.equal(proof.kind,"PHOTO_LIFECYCLE_DORMANT_RECEIPT");
  assert.equal(proof.phase,args[0]);assert.equal(proof.authorization,"NOT_EVALUATED");
  assert.ok(!p.stdout.includes("never-echo-marker")&&!p.stderr.includes("never-echo-marker"));
 }
});
test("PAP-872 CLI denies altered version, provenance, argument and evidence shapes",async()=>{
 const e=evidence();
 for(const args of [["pre",id,"extra"],["post",id,sha,"0"],["post",id,"b".repeat(40),run],["pre","wrong"],["bad",id]]){
  const p=await invoke(args,JSON.stringify(e));assert.equal(p.status,1);assert.equal(p.stdout,"");assert.match(p.stderr,/PHOTO_LIFECYCLE_RECEIPT_HOLD/);
 }
 for(const bad of [{...e,config},[],null,{coreEvidence:{}}]){
  const p=await invoke(["pre",id],JSON.stringify(bad));assert.equal(p.status,1);assert.equal(p.stdout,"");
 }
});
test("PAP-872 CLI rejects malformed, oversized and non-UTF8 input with sanitized errors",async()=>{
 for(const input of ["{never-echo-marker",Buffer.alloc(1024*1024+1,65),Buffer.from([0xc3,0x28])]){
  const p=await invoke(["pre",id],input);assert.equal(p.status,1);assert.equal(p.stdout,"");
  assert.match(p.stderr,/PHOTO_LIFECYCLE_RECEIPT_HOLD/);assert.ok(!p.stderr.includes("never-echo-marker"));
 }
});
test("PAP-872 dormant-only preparation cannot authorize ON, and cannot silently erase an active mode",()=>{
 const c=structuredClone(config);c.env.staging.vars.WORKFORCE_PHOTO_LIFECYCLE_MODE="ON";c.env.staging.vars.STAFF_DOCUMENTS_BUCKET_IDENTITY="pino-staff-documents-staging";
 assert.throws(()=>dormantReceipt(["pre",id],evidence(),c),/Activation requires separate/);
 assert.throws(()=>dormantReceipt(["post",id,sha,run],evidence(),c),/Activation requires separate/);
 const e=evidence();e.coreEvidence.version.result.resources.bindings.push({name:"WORKFORCE_PHOTO_LIFECYCLE_MODE",type:"plain_text",text:"ON"},{name:"STAFF_DOCUMENTS_BUCKET_IDENTITY",type:"plain_text",text:"pino-staff-documents-staging"});
 assert.throws(()=>dormantReceipt(["pre",id],e,config),/explicit OFF/);
});

test("PAP-872 CLI sanitizes config loader failures",async()=>{
 const p=await invoke(["pre",id],JSON.stringify(evidence()),()=>{throw Error("never-echo-marker");});
 assert.equal(p.status,1);assert.equal(p.stdout,"");
 assert.match(p.stderr,/PHOTO_LIFECYCLE_RECEIPT_HOLD/);assert.ok(!p.stderr.includes("never-echo-marker"));
});
