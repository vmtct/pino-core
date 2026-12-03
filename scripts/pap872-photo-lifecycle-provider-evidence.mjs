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
export async function collectPhotoLifecycleProviderEvidence({accountId,workerName,versionId,token,fetchImpl=fetch}){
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
 return {coreEvidence:{
  deployments:{success:d?.success,result:{deployments:[{versions:active?.versions?.map(x=>({version_id:x.version_id,percentage:x.percentage})),annotations:{"workers/message":active?.annotations?.["workers/message"]}}]}},
  version:{success:v?.success,result:{id:v?.result?.id,resources:{bindings:safeBindings}}},
  schedules:{success:s?.success,result:{schedules:s?.result?.schedules?.map(x=>({cron:x?.cron}))}}
 }};
}
async function main(){
 const args=process.argv.slice(2),versionId=args[1],config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
 const evidence=await collectPhotoLifecycleProviderEvidence({accountId:process.env.CF_ACCOUNT_ID,workerName:process.env.CORE_STAGING_WORKER,versionId,token:process.env.CLOUDFLARE_API_TOKEN});
 console.log(JSON.stringify(dormantReceipt(args,evidence,config)));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{
 console.error("PHOTO_LIFECYCLE_PROVIDER_HOLD: read-only metadata or dormant receipt check failed");
 process.exitCode=1;
});
