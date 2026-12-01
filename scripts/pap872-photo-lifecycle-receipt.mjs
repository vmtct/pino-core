/** PAP-872: strictly decode raw read-only D1 observations for the lifecycle fence.
 * The caller must independently establish the actual target and acquisition.
 * These functions perform no I/O and never authorize a mutation. */
import assert from "node:assert/strict";
import {assertPhotoLifecycleCdPre,assertPhotoLifecycleCdPost} from "./pap872-photo-lifecycle-cd-guard.mjs";
const database="a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const migrationName=/^[0-9]{4}_[a-z0-9_]+\.sql$/;
const schemaName=/^[a-z][a-z0-9_]+$/;
function object(value){return value!==null&&typeof value==="object"&&!Array.isArray(value);}
function rows(receipt,label){
 assert.ok(Array.isArray(receipt)&&receipt.length===1&&object(receipt[0])&&receipt[0].success===true&&Array.isArray(receipt[0].results),"Invalid "+label+" receipt");
 assert.ok(receipt[0].results.every(object),"Invalid "+label+" rows");
 return receipt[0].results;
}
export function decodePhotoLifecycleD1Evidence({databaseId,ledgerReceipt,schemaReceipt,foreignKeyReceipt,migrationSources}={}){
 assert.equal(databaseId,database,"Exact independently verified Staging D1 target required");
 assert.ok(object(migrationSources)&&Object.keys(migrationSources).length>0&&Object.entries(migrationSources).every(([k,v])=>migrationName.test(k)&&typeof v==="string"&&v.length>0),"Invalid migration source manifest");
 let previous=0;
 const appliedNames=rows(ledgerReceipt,"ledger").map(row=>{
  assert.ok(Number.isSafeInteger(row.id)&&row.id>previous&&typeof row.name==="string"&&migrationName.test(row.name),"Invalid ordered migration row");
  previous=row.id;return row.name;
 });
 assert.ok(new Set(appliedNames).size===appliedNames.length,"Duplicate applied migration");
 const schemaNames=rows(schemaReceipt,"schema").map(row=>{
  assert.ok(Object.keys(row).length===1&&typeof row.name==="string"&&schemaName.test(row.name),"Invalid schema row");
  return row.name;
 });
 assert.ok(new Set(schemaNames).size===schemaNames.length,"Duplicate schema name");
 const foreignKeyViolations=rows(foreignKeyReceipt,"foreign key");
 return {databaseId,appliedNames,schemaNames,foreignKeyViolations,migrationSources};
}
export function evaluatePhotoLifecycleReceipt(input){
 assert.ok(object(input)&&["pre","post"].includes(input.phase),"Invalid lifecycle receipt phase");
 const migrationEvidence=input.d1===undefined?undefined:decodePhotoLifecycleD1Evidence(input.d1);
 if(input.phase==="pre")return assertPhotoLifecycleCdPre({config:input.config,previousVersionId:input.versionId,coreEvidence:input.coreEvidence,migrationEvidence});
 return assertPhotoLifecycleCdPost({config:input.config,versionId:input.versionId,sourceSha:input.sourceSha,runId:input.runId,coreEvidence:input.coreEvidence,migrationEvidence});
}
