/** PAP-872 read-only provider observation for dormant-only Staging CD.
 * No D1/R2 calls, writes, activation, credential output or grant authority. */
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {dormantReceipt} from "./pap872-photo-lifecycle-receipt-cli.mjs";
const account="952c3c8a236f8e4cbcf6ee10b86ad70c",worker="pino-core-staging";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxBytes=1024*1024;
async function boundedJson(response){
 assert.ok(response.ok&&response.body,"Provider metadata unavailable");
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;assert.ok(size<=maxBytes,"Provider receipt too large");chunks.push(value);}
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
}
// PAP-3171: only reviewed rollback deployment IDs may enter the preflight.
// An annotation alone is not approval. Never apply this path to post-deploy.
const reviewedRollbacks = new Map([
 ["2f6f4d61-f64a-4f2d-9811-9e26d3b5f4ca", {
  original: "fc81b541-c04c-4eeb-a3ee-f3dceaffdf5e",
  version: "43bb1ab4-1401-4589-948b-fbefeb8d73cc",
  sha: "f1f243ceb163347fadf2bafb7663d1ff010f2281",
  run: "52316742657",
  approvedAt: "2026-12-29T17:12 ICT"
 }]
]);
async function verifiedRollback(d,v,versionId,githubToken,fetchImpl){
 const [active,...history]=d.result.deployments;
 const proof=reviewedRollbacks.get(active.id);
 assert.ok(proof && proof.version===versionId && d.success===true && v.success===true && v.result.id===versionId,"Rollback scope mismatch");
 const {original,version,sha,run,approvedAt}=proof;
 const expected="staging sha="+sha+" run="+run;
 const message=row=>row?.annotations?.["workers/message"];
 const sole=row=>row?.versions?.length===1 && row.versions[0].version_id===version && row.versions[0].percentage===100;
 const matches=history.filter(row=>row.id===original);
 assert.ok(sole(active) && message(active)==="staging rollback to "+version.slice(0,8)+" (sha="+sha+" run="+run+") per Founder az "+approvedAt,"Unexpected rollback");
 assert.ok(matches.length===1 && sole(matches[0]) && message(matches[0])===expected &&
  Date.parse(matches[0].created_on)<Date.parse(active.created_on) && message(v.result)===expected,"Missing original deployment proof");
 assert.ok(typeof githubToken==="string" && githubToken.trim(),"Missing Actions read credential");
 const repo="vmtct/pino-core";
 const result=await boundedJson(await fetchImpl("https://api.github.com/repos/"+repo+"/actions/runs/"+run,{
  method:"GET",headers:{authorization:"Bearer "+githubToken,accept:"application/vnd.github+json"},redirect:"error",signal:AbortSignal.timeout(20000)
 }));
 assert.ok(result.id===Number(run) && result.repository?.full_name===repo && result.head_repository?.full_name===repo &&
  result.path===".github/workflows/candidate-staging-deploy.yml" && result.head_branch==="main" &&
  result.head_sha===sha && result.status==="completed" && result.conclusion==="success" &&
  Date.parse(result.updated_at)<Date.parse(active.created_on),"Invalid original Staging CD run");
 return {deploymentId:active.id,original,version,sha,run,source:expected};
}
export async function collectPhotoLifecycleProviderEvidence({accountId,workerName,versionId,token,phase,githubToken,fetchImpl=fetch}){
 assert.ok(accountId===account&&workerName===worker&&uuid.test(versionId??"")&&typeof token==="string"&&token.trim()!=="" ,"Wrong read-only provider scope");
 const base="https://api.cloudflare.com/client/v4/accounts/"+account+"/workers/scripts/"+worker;
 const get=async path=>boundedJson(await fetchImpl(base+path,{method:"GET",headers:{authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(20000)}));
 const d=await get("/deployments?per_page=5"),v=await get("/versions/"+versionId),s=await get("/schedules");
 const active=d?.result?.deployments?.[0],bindings=v?.result?.resources?.bindings;
 assert.ok(Array.isArray(bindings)&&bindings.every(x=>typeof x?.name==="string"&&typeof x.type==="string"),"Missing provider bindings");
 const safeBindings=bindings.map(x=>({
  name:x.name,type:x.type,
  ...(["APP_ENV","WORKFORCE_PHOTO_LIFECYCLE_MODE","STAFF_DOCUMENTS_BUCKET_IDENTITY"].includes(x.name)&&x.type==="plain_text"?{text:x.text}:{}),
  ...(x.name==="DB"&&x.type==="d1"?{id:x.id}:{}),
  ...(x.name==="STAFF_DOCUMENTS"&&x.type==="r2_bucket"?{bucket_name:x.bucket_name}:{})
 }));
 const annotation=active?.annotations?.["workers/message"];
 const rollback=phase==="pre" && annotation?.startsWith("staging rollback to ")
  ? await verifiedRollback(d,v,versionId,githubToken,fetchImpl) : undefined;
 return {coreEvidence:{
  ...(rollback?{rollback}:{}),
  deployments:{success:d?.success,result:{deployments:[{versions:active?.versions?.map(x=>({version_id:x.version_id,percentage:x.percentage})),annotations:{"workers/message":rollback?.source??annotation}}]}},
  version:{success:v?.success,result:{id:v?.result?.id,resources:{bindings:safeBindings}}},
  schedules:{success:s?.success,result:{schedules:s?.result?.schedules?.map(x=>({cron:x?.cron}))}}
 }};
}
async function main(){
 const args=process.argv.slice(2),versionId=args[1],config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
 const evidence=await collectPhotoLifecycleProviderEvidence({accountId:process.env.CF_ACCOUNT_ID,workerName:process.env.CORE_STAGING_WORKER,versionId,phase:args[0],githubToken:process.env.GH_TOKEN,token:process.env.CLOUDFLARE_API_TOKEN});
 const receipt=dormantReceipt(args,evidence,config);
 if(evidence.coreEvidence.rollback)receipt.rollback=evidence.coreEvidence.rollback;
 console.log(JSON.stringify(receipt));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{
 console.error("PHOTO_LIFECYCLE_PROVIDER_HOLD: read-only metadata or dormant receipt check failed");
 process.exitCode=1;
});
