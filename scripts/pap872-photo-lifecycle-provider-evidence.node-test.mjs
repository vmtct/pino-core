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

function rollbackFixture(){
 const f=inputs(),id="43bb1ab4-1401-4589-948b-fbefeb8d73cc",commit="f1f243ceb163347fadf2bafb7663d1ff010f2281";
 const tag="staging sha="+commit+" run=52316742657";
 const entry=(key,date,msg)=>({id:key,created_on:date,versions:[{version_id:id,percentage:100}],annotations:{"workers/message":msg}});
 const active=entry("2f6f4d61-f64a-4f2d-9811-9e26d3b5f4ca","2026-12-29T10:12:49Z","staging rollback to 43bb1ab4 (sha="+commit+" run=52316742657) per Founder az 2026-12-29T17:12 ICT");
 const prior=entry("fc81b541-c04c-4eeb-a3ee-f3dceaffdf5e","2026-12-28T14:38:58Z",tag);
 f.d.result.deployments=[active,prior];f.v.result.id=id;f.v.result.annotations={"workers/message":tag};
 const repo={full_name:"vmtct/pino-core"};
 const runInfo={id:52316742657,repository:repo,head_repository:repo,path:".github/workflows/candidate-staging-deploy.yml",head_branch:"main",head_sha:commit,status:"completed",conclusion:"success",updated_at:"2026-12-28T14:39:12Z"};
 const originalFetch=f.opts.fetchImpl;
 Object.assign(f.opts,{phase:"pre",githubToken:"test-github",versionId:id,fetchImpl:async(url,opts)=>{
  assert.equal(opts.method,"GET");assert.equal(opts.redirect,"error");
  if(url==="https://api.github.com/repos/vmtct/pino-core/actions/runs/52316742657"){
   assert.equal(opts.headers.authorization,"Bearer test-github");return Response.json(runInfo);
  }
  assert.equal(opts.headers.authorization,"Bearer synthetic-token");
  return originalFetch(url.replace(id,versionId),opts);
 }});
 return {...f,id,active,prior,runInfo,commit};
}
test("PAP-3171 exact reviewed rollback works for dormant pre only",async()=>{
 const f=rollbackFixture(),e=await collectPhotoLifecycleProviderEvidence(f.opts);
 assert.equal(dormantReceipt(["pre",f.id],e,config).to,"ABSENT");
 assert.equal(e.coreEvidence.rollback.deploymentId,f.active.id);
 assert.doesNotMatch(JSON.stringify(e),/test-github|synthetic-token/);
 assert.throws(()=>dormantReceipt(["post",f.id,f.commit,"52316742657"],e,config));
 const post=await collectPhotoLifecycleProviderEvidence({...f.opts,phase:"post"});
 assert.throws(()=>dormantReceipt(["post",f.id,f.commit,"52316742657"],post,config));
});
test("PAP-3171 rejects mismatching approval, original, version, run, and storage",async()=>{
 for(const change of [
  f=>f.active.id="unknown",f=>f.active.annotations["workers/message"]+=" extra",
  f=>f.active.versions[0].percentage=50,f=>f.prior.versions[0].version_id=versionId,
  f=>f.prior.created_on=f.active.created_on,f=>f.d.result.deployments.pop(),
  f=>f.d.result.deployments.push(f.prior),f=>f.v.result.annotations={},
  f=>f.runInfo.id++,f=>f.runInfo.head_sha=sha,f=>f.runInfo.head_branch="feature",
  f=>f.runInfo.conclusion="failure",f=>f.runInfo.repository={full_name:"other"},
  f=>f.runInfo.path="other",f=>f.opts.githubToken="",f=>f.v.result.resources.bindings[2].bucket_name="wrong"
 ]){
  const f=rollbackFixture();change(f);
  await assert.rejects(async()=>dormantReceipt(["pre",f.id],await collectPhotoLifecycleProviderEvidence(f.opts),config));
 }
});
