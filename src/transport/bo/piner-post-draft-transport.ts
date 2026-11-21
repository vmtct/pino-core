/** PAP-2133 / PNR-APP-HUB: private BO draft dispatcher, registered only in BO. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {resolvePayrollVerifiedNames} from "../../modules/workforce/application/payroll-verified-name";
import {PostDraftService} from "../../modules/piner-post/application/post-draft-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {PostAttachmentReservationService} from "../../modules/piner-post/application/post-attachment-reservation-service";
import {PostAttachmentConfirmationService} from "../../modules/piner-post/application/post-attachment-confirmation-service";
import {PostAttachmentAccessService} from "../../modules/piner-post/application/post-attachment-access-service";
import {R2PostAttachmentStorage} from "../../modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
import {POST_MEDIA_MAX_BYTES} from "../../modules/piner-post/application/post-image-integrity";

import type {BoAccessRequest} from "./bo-transport";
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function unsupported():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Post draft operation not allowed",category:"validation",httpStatus:405});}
function uid(value:unknown){if(typeof value!=="string"||!isCanonicalId(value))invalid("Canonical identifier required");return value;}
function body(value:unknown,allowed:readonly string[]){if(!value||typeof value!=="object"||Array.isArray(value))invalid("Expected object");const input=value as Record<string,unknown>;if(Object.keys(input).some(k=>!allowed.includes(k)))invalid("Unexpected Post draft field");return input;}
export async function dispatchBoPostDraft(env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,injected?:PostDraftService){
 const raw=request.path.replace(/^\/+/,""),base="learning/piner-posts",rawPath=raw.split("?")[0]!;
 if(rawPath!==base&&!rawPath.startsWith(base+"/"))return null;
 const match=/^learning\/piner-posts\/([0-9a-f-]{36})$/.exec(rawPath),peopleRoute=rawPath===base+"/people";
 const mediaMatch=/^learning\/piner-posts\/([0-9a-f-]{36})\/attachments(?:\/([0-9a-f-]{36})\/(confirm|preview|revoke))?$/.exec(rawPath);
 if(rawPath!==base&&!peopleRoute&&!match&&!mediaMatch)unsupported();
 const url=new URL(raw,"https://local.invalid/");
 if(url.pathname!=="/"+rawPath||url.hash)invalid("Invalid Post draft route");
 const method=request.method.toUpperCase(), allowedQuery=method==="GET"&&rawPath===base?["centerId","limit","beforeId"]:method==="GET"&&peopleRoute?["centerId","programKey","q","after","limit"]:["centerId"];
 if(peopleRoute&&method!=="GET")unsupported();
 for(const name of url.searchParams.keys())if(!allowedQuery.includes(name)||url.searchParams.getAll(name).length!==1)invalid("Unexpected query field");
 const centerId=uid(url.searchParams.get("centerId"));
 if(request.resource&&(request.resource.centerId!==centerId||request.resource.pathId!==undefined||request.resource.runningClassId!==undefined))invalid("Resource scope mismatch");
 const service=injected??new PostDraftService(env.DB,access,undefined,async ids=>(await resolvePayrollVerifiedNames(env.DB,[],ids)).actors);

 if(mediaMatch){
  const postId=uid(mediaMatch[1]),attachmentId=mediaMatch[2]?uid(mediaMatch[2]):null,operation=mediaMatch[3]??null;
  if(method==="GET"&&request.body!==undefined&&request.body!==null)invalid("GET body is not supported");
  if(!((method==="GET"&&!attachmentId&&!operation)||(method==="GET"&&attachmentId&&operation==="preview")||(method==="POST"&&!attachmentId&&!operation)||(method==="POST"&&attachmentId&&(operation==="confirm"||operation==="revoke"))))unsupported();
  // Authorize first, before disclosing storage configuration or decoding image bytes.
  await service.authorizeAttachment(ctx,principal,centerId,postId,method!=="GET");
  const bucket=env.MEMBER_MEDIA,bucketIdentity=env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim();
  if(!bucket||!bucketIdentity)throw new DomainError({code:ErrorCode.MemberContentMediaStorageUnavailable,message:"Post media storage is unavailable",category:"infrastructure",httpStatus:503,retryable:true});
  const storage=new R2PostAttachmentStorage(bucket),media=new PostAttachmentAccessService(env.DB,service,storage,bucketIdentity);
  if(method==="GET"&&!attachmentId)return {status:200,body:{data:await media.list(ctx,principal,centerId,postId)}};
  if(method==="GET"&&attachmentId&&operation==="preview"){
   const result=await media.preview(ctx,principal,{centerId,postId,attachmentId});
   const bytes=new Uint8Array(result.bytes);let binary="";
   for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
   return {status:200,body:{data:{mimeType:result.mimeType,byteSize:result.byteSize,bytesBase64:btoa(binary)}}};
  }
  const idempotencyKey=request.idempotencyKey;
  if(typeof idempotencyKey!=="string")invalid("Idempotency key required");
  if(!attachmentId){
   const input=body(request.body,["expectedPostVersion","mimeType","bytes"]);
   if(typeof input.expectedPostVersion!=="number"||typeof input.mimeType!=="string")invalid("Post version and media type required");
   const result=await new PostAttachmentReservationService(env.DB,service,bucketIdentity).reserve(ctx,principal,{centerId,postId,expectedPostVersion:input.expectedPostVersion,idempotencyKey,mimeType:input.mimeType,body:mediaBytes(input.bytes)});
   return {status:result.replayed?200:201,body:{data:result}};
  }
  const input=body(request.body,operation==="confirm"?["expectedPostVersion","expectedAttachmentVersion","mimeType","bytes"]:["expectedPostVersion","expectedAttachmentVersion"]);
  if(typeof input.expectedPostVersion!=="number"||typeof input.expectedAttachmentVersion!=="number")invalid("Post and attachment versions required");
  const command={centerId,postId,attachmentId,expectedPostVersion:input.expectedPostVersion,expectedAttachmentVersion:input.expectedAttachmentVersion,idempotencyKey};
  if(operation==="confirm"){
   if(typeof input.mimeType!=="string")invalid("Media type required");
   return {status:200,body:{data:await new PostAttachmentConfirmationService(env.DB,service,storage,bucketIdentity).confirm(ctx,principal,{...command,mimeType:input.mimeType,body:mediaBytes(input.bytes)})}};
  }
  return {status:200,body:{data:await media.revoke(ctx,principal,command)}};
 }

 if(method==="GET"){
  if(request.body!==undefined&&request.body!==null)invalid("GET body is not supported");
  if(peopleRoute){
   const selectedProgram=url.searchParams.get("programKey"),q=url.searchParams.get("q"),after=url.searchParams.get("after"),limit=url.searchParams.get("limit");
   if(selectedProgram===null)invalid("Person program is required");
   let size:number|undefined;if(limit!==null){if(!/^[1-9][0-9]{0,2}$/.test(limit))invalid("Invalid Person list limit");size=Number(limit);}
   return {status:200,body:{data:await service.personOptions(ctx,principal,centerId,{programKey:selectedProgram as "AFTERSCHOOL"|"MYTIME",q:q??undefined,after:after??undefined,limit:size})}};
  }
  if(match)return {status:200,body:{data:await service.detail(ctx,principal,centerId,uid(match[1]))}};
  const opts:{limit?:number;beforeId?:string}={};
  const limit=url.searchParams.get("limit"),before=url.searchParams.get("beforeId");
  if(limit!==null){if(!/^[1-9][0-9]{0,2}$/.test(limit))invalid("Invalid list limit");opts.limit=Number(limit);}
  if(before!==null)opts.beforeId=uid(before);
  return {status:200,body:{data:await service.list(ctx,principal,centerId,opts)}};
 }
 if(method==="POST"&&!match){
  const input=body(request.body,["personId","programKey","studentId","caption"]);
  if(typeof request.idempotencyKey!=="string")invalid("Idempotency key required");
  const result=await service.create(ctx,principal,{centerId,...(input.personId===undefined?{}:{personId:uid(input.personId)}),...(input.programKey===undefined?{}:{programKey:input.programKey as "AFTERSCHOOL"|"MYTIME"}),...(input.studentId===undefined?{}:{studentId:uid(input.studentId)}),caption:input.caption,idempotencyKey:request.idempotencyKey});
  return {status:result.replayed?200:201,body:{data:result}};
 }
 if(method==="PATCH"&&match){
  const input=body(request.body,["caption","expectedVersion"]);
  if(typeof request.idempotencyKey!=="string"||typeof input.expectedVersion!=="number"||typeof input.caption!=="string")invalid("Caption, version and idempotency key required");
  return {status:200,body:{data:await service.edit(ctx,principal,{centerId,postId:uid(match[1]),caption:input.caption,expectedVersion:input.expectedVersion,idempotencyKey:request.idempotencyKey})}};
 }
 unsupported();
}

function mediaBytes(value:unknown):ArrayBuffer{
 if(value instanceof ArrayBuffer){if(value.byteLength<1||value.byteLength>POST_MEDIA_MAX_BYTES)invalid("Post image size is invalid");return value;}
 if(ArrayBuffer.isView(value)){if(value.byteLength<1||value.byteLength>POST_MEDIA_MAX_BYTES)invalid("Post image size is invalid");return Uint8Array.from(new Uint8Array(value.buffer,value.byteOffset,value.byteLength)).buffer;}
 invalid("Post image bytes required");
}
