import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {collectPhotoLifecycleProviderEvidence} from "./pap872-photo-lifecycle-provider-evidence.mjs";
import {dormantReceipt} from "./pap872-photo-lifecycle-receipt-cli.mjs";
const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
const accountId="952c3c8a236f8e4cbcf6ee10b86ad70c",workerName="pino-core-staging",versionId="12345678-1234-1234-1234-123456789abc",sha="a".repeat(40),run="42";
const base="https://api.cloudflare.com/client/v4/accounts/"+accountId+"/workers/scripts/"+workerName;
function inputs(){
 const calls=[],d={success:true,result:{deployments:[{versions:[{version_id:versionId,percentage:100}],annotations:{"workers/message":"staging sha="+sha+" run="+run,other:"synthetic-private-marker"}}]}};
 const v={success:true,result:{id:versionId,resources:{bindings:[
  {name:"APP_ENV",type:"plain_text",text:"staging"},
  {name:"DB",type:"d1",id:"a1eb92f1-66b8-4f03-a01b-73dfec1480f4"},
  {name:"STAFF_DOCUMENTS",type:"r2_bucket",bucket_name:"pino-staff-documents-staging"},
  {name:"SECRET",type:"secret_text",text:"synthetic-private-marker"}
 ]}}};
 const s={success:true,result:{schedules:[{cron:"*/15 * * * *",extra:"synthetic-private-marker"}]}};
 const map=new Map([[base+"/deployments?per_page=5",d],[base+"/versions/"+versionId,v],[base+"/schedules",s]]);
 const fetchImpl=async(url,opts)=>{calls.push({url,opts});assert.ok(map.has(url));return new Response(JSON.stringify(map.get(url)));};
 return {calls,d,v,s,opts:{accountId,workerName,versionId,token:"synthetic-token",fetchImpl}};
}
test("PAP-872 fixed read-only requests, sanitized evidence and exact dormant pre/post",async()=>{
 const f=inputs(),e=await collectPhotoLifecycleProviderEvidence(f.opts);
 assert.equal(f.calls.length,3);
 for(const c of f.calls){assert.equal(c.opts.method,"GET");assert.equal(c.opts.redirect,"error");assert.equal(c.opts.headers.authorization,"Bearer synthetic-token");}
 assert.ok(!JSON.stringify(e).includes("synthetic-private-marker")&&!JSON.stringify(e).includes("synthetic-token"));
 assert.equal(dormantReceipt(["pre",versionId],e,config).to,"ABSENT");
 assert.equal(dormantReceipt(["post",versionId,sha,run],e,config).mode,"ABSENT");
});
test("PAP-872 wrong account, worker, version or missing token stop before fetch",async()=>{
 for(const patch of [{accountId:"wrong"},{workerName:"pino-core"},{versionId:"bad"},{token:""}]){
  const f=inputs();await assert.rejects(()=>collectPhotoLifecycleProviderEvidence({...f.opts,...patch}));assert.equal(f.calls.length,0);
 }
});
test("PAP-872 transport errors and oversized provider response stop",async()=>{
 for(const response of [new Response("",{status:403}),new Response("x".repeat(1024*1024+1)),new Response("{")]){
  const f=inputs();await assert.rejects(()=>collectPhotoLifecycleProviderEvidence({...f.opts,fetchImpl:async()=>response}));
 }
});
test("PAP-872 raw incomplete/ambiguous provider evidence cannot produce dormant proof",async()=>{
 for(const change of [f=>{f.d.result.deployments[0].versions[0].percentage=99;},f=>{f.v.result.id="wrong";},f=>{f.s.result.schedules=[];},f=>{f.v.result.resources.bindings.push(f.v.result.resources.bindings[0]);}]){
  const f=inputs();change(f);const e=await collectPhotoLifecycleProviderEvidence(f.opts);assert.throws(()=>dormantReceipt(["pre",versionId],e,config));
 }
});
