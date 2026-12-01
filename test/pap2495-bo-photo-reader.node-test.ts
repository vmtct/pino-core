import assert from "node:assert/strict";
import {test} from "node:test";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {BoTimekeepingPhotoReader,type BoPhotoScope} from "../src/modules/workforce/application/bo-timekeeping-photo-reader";
import {cameraPhotoSha256,type CameraEvidencePhase} from "../src/modules/workforce/application/timekeeping-photo-softgate-service";

async function fixture(phase:CameraEvidencePhase){
 const scope:BoPhotoScope={centerId:createCanonicalId<"center">(),staffMemberId:createCanonicalId<"staff_member">(),sessionId:createCanonicalId<"timekeeping_session">()};
 const principal:AccessPrincipal={userId:createCanonicalId<"access_user">(),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-bo-reader",email:"photo-reader@pino.invalid"};
 const photoId=createCanonicalId<"workforce_checkin_photo_evidence">(),prefix=phase==="CHECK_OUT"?"timekeeping-checkout/":"timekeeping-checkin/",table=phase==="CHECK_OUT"?"workforce_checkout_photo_":"workforce_checkin_photo_";
 const bytes=new Uint8Array(256);bytes.set([255,216,255,224]);bytes.set([255,217],254);
 const sha=await cameraPhotoSha256(bytes.buffer);
 const row={session_id:String(scope.sessionId),staff_member_id:String(scope.staffMemberId),center_id:String(scope.centerId),photo_id:String(photoId),object_key:prefix+scope.centerId+"/"+scope.staffMemberId+"/"+scope.sessionId+"/"+photoId+".jpg",mime_type:"image/jpeg",byte_size:256,sha256:sha,status:"BOUND",delete_after:null as string|null,settlements:0,finalized_at:null as string|null,missing_reason:null as string|null};
 let allowed=true,auditOk=true,protocol=phase==="CHECK_OUT"?"pap2495-checkout-v1":"pap1430-v1";
 const reads:string[]=[],audits:unknown[][]=[],guards:string[]=[];
 const db={prepare(sql:string){return {bind(...args:unknown[]){
  if(sql.includes("INSERT INTO audit_events"))return {run:()=>{audits.push(args);return Promise.resolve({success:auditOk,meta:{changes:auditOk?1:0}});}};
  assert.ok(sql.includes(table+"evidence")&&sql.includes(table+"missing_events"));assert.deepEqual(args,[scope.sessionId,scope.staffMemberId,scope.centerId]);
  return {first:()=>Promise.resolve({...row})};
 }};}} as unknown as D1Database;
 const object=()=>({size:256,customMetadata:{sha256:sha,photoProtocol:protocol},httpMetadata:{contentType:"image/jpeg"},arrayBuffer:()=>Promise.resolve(bytes.buffer)});
 const bucket={head:(key:string)=>{reads.push(key);return Promise.resolve(object());},get:(key:string)=>{reads.push(key);return Promise.resolve(object());}} as unknown as R2Bucket;
 const access={authorizeSurface:()=>{guards.push("BO");return Promise.resolve();},authorize:()=>{guards.push("attendance");return Promise.resolve();}} as unknown as ConstructorParameters<typeof BoTimekeepingPhotoReader>[2];
 const authority:ConstructorParameters<typeof BoTimekeepingPhotoReader>[3]= (p,s)=>{guards.push("photo");if(!allowed||p.userId!==principal.userId||JSON.stringify(s)!==JSON.stringify(scope))return Promise.reject(Error("Synthetic photo authority denied"));return Promise.resolve();};
 const reader=new BoTimekeepingPhotoReader(db,bucket,access,authority,()=>new Date("2026-12-01T00:00:00.000Z"),phase);
 return {reader,scope,principal,row,bytes,reads,audits,guards,deny:()=>{allowed=false;},failAudit:()=>{auditOk=false;},wrongProtocol:()=>{protocol="pap1430-v1";}};
}

for(const phase of ["CHECK_IN","CHECK_OUT"] as const)void test("PAP-2495 scoped BO "+phase+" media preserves exact custody and audit",async()=>{
 const f=await fixture(phase);
 assert.deepEqual(await f.reader.metadata(f.principal,f.scope),{sessionId:f.scope.sessionId,photoEvidenceStatus:"BOUND",missingReason:null});
 const media=await f.reader.media(createRequestContext("development"),f.principal,f.scope);
 assert.deepEqual(media.bytes,f.bytes.buffer);assert.equal(media.mimeType,"image/jpeg");
 assert.deepEqual(f.reads,[f.row.object_key,f.row.object_key]);assert.equal(f.audits.length,1);
 assert.equal(f.audits[0]![5],phase==="CHECK_OUT"?"WORKFORCE_CHECKOUT_PHOTO_READ_AUTHORIZED":"WORKFORCE_CHECKIN_PHOTO_READ_AUTHORIZED");
 const payload=JSON.parse(String(f.audits[0]![10])) as Record<string,unknown>;
 assert.equal(payload.photoId,f.row.photo_id);assert.equal(payload.phase,phase==="CHECK_OUT"?phase:undefined);
 assert.deepEqual(f.guards.slice(0,3),["BO","attendance","photo"]);assert.ok(f.guards.length>=12);
});
void test("PAP-2495 dedicated photo denial precedes any object read",async()=>{
 const f=await fixture("CHECK_OUT");f.deny();
 await assert.rejects(f.reader.media(createRequestContext("development"),f.principal,f.scope),/authority denied/);
 assert.deepEqual(f.reads,[]);assert.deepEqual(f.audits,[]);
});
void test("PAP-2495 checkout rejects cross-phase custody and wrong R2 protocol",async()=>{
 const a=await fixture("CHECK_OUT");a.row.object_key=a.row.object_key.replace("timekeeping-checkout/","timekeeping-checkin/");
 await assert.rejects(a.reader.metadata(a.principal,a.scope),{httpStatus:503});assert.deepEqual(a.reads,[]);
 const b=await fixture("CHECK_OUT");b.wrongProtocol();
 await assert.rejects(b.reader.media(createRequestContext("development"),b.principal,b.scope),{httpStatus:503});assert.deepEqual(b.audits,[]);
});
void test("PAP-2495 expired checkout and failed audit never return bytes",async()=>{
 const a=await fixture("CHECK_OUT");a.row.settlements=1;a.row.finalized_at="2026-11-16T00:00:00.000Z";a.row.delete_after="2026-12-01T00:00:00.000Z";
 await assert.rejects(a.reader.media(createRequestContext("development"),a.principal,a.scope),{httpStatus:403});assert.deepEqual(a.reads,[]);
 const b=await fixture("CHECK_OUT");b.failAudit();
 await assert.rejects(b.reader.media(createRequestContext("development"),b.principal,b.scope),{httpStatus:503});assert.equal(b.audits.length,1);
});
