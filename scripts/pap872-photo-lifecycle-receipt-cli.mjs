/** PAP-872 offline receipt CLI; no provider calls, credentials or mutation authority.
 * First integration is dormant-only: ON requires a separately admitted release design.
 * Evidence is supplied by the protected caller, not obtained or authenticated here. */
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {evaluatePhotoLifecycleReceipt} from "./pap872-photo-lifecycle-receipt.mjs";
import {readPhotoLifecycleSource} from "./pap872-photo-lifecycle-cd-guard.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{40}$/,run=/^[1-9][0-9]*$/;
const maxBytes=1024*1024;
export function dormantReceipt(args,evidence,config){
 const [phase,versionId,sourceSha,runId]=args;
 assert.ok(uuid.test(versionId??"")&&((phase==="pre"&&args.length===2)||(phase==="post"&&args.length===4&&sha.test(sourceSha??"")&&run.test(runId??""))),"Invalid receipt invocation");
 assert.ok(evidence&&typeof evidence==="object"&&!Array.isArray(evidence)&&Object.keys(evidence).length===1&&Object.hasOwn(evidence,"coreEvidence"),"Invalid receipt envelope");
 assert.notEqual(readPhotoLifecycleSource(config),"ON","Activation requires separate delivery admission");
 const proof=evaluatePhotoLifecycleReceipt({phase,versionId,sourceSha,runId,config,coreEvidence:evidence.coreEvidence});
 return {kind:"PHOTO_LIFECYCLE_DORMANT_RECEIPT",phase,...proof};
}
export async function runDormantReceiptCli(args,input,readConfig,stdout,stderr){
 try{
  const chunks=[];let size=0;
  for await(const chunk of input){
   size+=chunk.length;assert.ok(size<=maxBytes,"Receipt too large");chunks.push(chunk);
  }
  const raw=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
  const proof=dormantReceipt(args,JSON.parse(raw),readConfig());
  stdout(JSON.stringify(proof));
  return 0;
 }catch{
  stderr("PHOTO_LIFECYCLE_RECEIPT_HOLD: invalid invocation, source mode or provider evidence");
  return 1;
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 process.exitCode=await runDormantReceiptCli(process.argv.slice(2),process.stdin,
  ()=>JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8")),
  message=>console.log(message),message=>console.error(message));
}
