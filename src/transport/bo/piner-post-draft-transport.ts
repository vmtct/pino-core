import {EditorialCommandService} from "../../modules/piner-post/application/post-editorial-command-service";
import {EditorialMediaProof} from "../../modules/piner-post/application/post-editorial-media-proof";
import {eligibleDirectPost} from "../../modules/piner-post/application/bo-direct-publication-service";
import {BoDirectPublicationBoundary} from "./bo-direct-publication-boundary";
import {BoDirectPublicationAuthority,BoDirectPublicationService} from "../../modules/piner-post/application/bo-direct-publication-service";
import {DraftPublicationMediaProof} from "../../modules/piner-post/application/bo-direct-publication-media-proof";
import {BoEditorialProjectionService} from "../../modules/piner-post/application/bo-editorial-projection-service";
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

import {PostWorkflowAuthority} from "../../modules/piner-post/application/post-workflow-authority";
import {PostDiarySelectionService} from "../../modules/piner-post/application/post-diary-selection-service";
import {PostDiaryProvenanceService} from "../../modules/piner-post/application/post-diary-provenance-service";
import {PathDiaryPrivateEvidenceReader} from "../../modules/learning-mission/application/path-diary-private-evidence-reader";
import {dispatchBoPostDiaryRead} from "./post-diary-read-transport";
import type {BoAccessRequest} from "./bo-transport";
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function unsupported():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Post draft operation not allowed",category:"validation",httpStatus:405});}
function uid(value:unknown){if(typeof value!=="string"||!isCanonicalId(value))invalid("Canonical identifier required");return value;}
function body(value:unknown,allowed:readonly string[]){if(!value||typeof value!=="object"||Array.isArray(value))invalid("Expected object");const input=value as Record<string,unknown>;if(Object.keys(input).some(k=>!allowed.includes(k)))invalid("Unexpected Post draft field");return input;}
export async function dispatchBoPostDraft(env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,injected?:PostDraftService){
 const raw=request.path.replace(/^\/+/,""),base="learning/piner-posts",rawPath=raw.split("?")[0]!;
 if(rawPath!==base&&!rawPath.startsWith(base+"/"))return null;
 const snapshot=/^learning\/piner-posts\/([0-9a-f-]{36})\/recall-state$/.exec(rawPath);
 if(snapshot){
  const postId=snapshot[1]!,centerId=request.resource?.centerId;
  if(!centerId||request.method!=="GET"||request.path!==rawPath+"?centerId="+centerId||request.body!=null||request.idempotencyKey!==undefined||request.resource?.pathId!==undefined||request.resource?.runningClassId!==undefined)return unsupported();
  const authority=new BoDirectPublicationAuthority(env.DB,access);
  await authority.require(ctx,principal,{postId,centerId});
  const row=await env.DB.prepare(`SELECT e.editorial_version version,e.action,e.submitted_version submittedVersion,v.caption,v.media_order_json media
   FROM piner_post_drafts p JOIN piner_post_submissions s ON s.post_id=p.id AND s.submitted_version=p.version
   JOIN audit_events a ON a.id=s.audit_event_id JOIN piner_post_editorial_events e ON e.post_id=p.id AND e.submitted_version=p.version
   JOIN piner_post_editorial_events v ON v.post_id=p.id AND v.submitted_version=p.version AND v.editorial_version=e.editorial_version-CASE WHEN e.action='HIDE' THEN 1 ELSE 0 END
   WHERE p.id=? AND p.center_id=? AND json_extract(a.payload_json,'$.publicationSource')='BO_DIRECT'
   AND e.editorial_version=(SELECT MAX(x.editorial_version) FROM piner_post_editorial_events x WHERE x.post_id=p.id)`).bind(postId,centerId).first<{version:number;action:string;submittedVersion:number;caption:string;media:string}>();
  if(!row)return unsupported();
  const attachmentIds:unknown=JSON.parse(row.media);
  if(!Array.isArray(attachmentIds)||!attachmentIds.length||attachmentIds.length>5||!attachmentIds.every((id:unknown)=>typeof id==="string"&&isCanonicalId(id))||new Set(attachmentIds).size!==attachmentIds.length)return unsupported();
  await authority.require(ctx,principal,{postId,centerId});
  return {status:200,body:{data:{postId,centerId,version:row.version,submittedVersion:row.submittedVersion,hidden:row.action==="HIDE",caption:row.caption,attachmentIds}}};
 }
 const recall=/^learning\/piner-posts\/([0-9a-f-]{36})\/(hide|republish)$/.exec(rawPath);
 if(recall){
  const postId=recall[1]!,centerId=request.resource?.centerId;
  const rejectRecall=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,category:"validation",httpStatus:400,message:"Invalid BO recall"});};
  if(!centerId)return rejectRecall();
  if(request.method!=="POST"||request.path!==rawPath+"?centerId="+centerId||request.resource?.pathId!==undefined||request.resource?.runningClassId!==undefined)return rejectRecall();
  const body=request.body as Record<string,unknown>,hide=recall[2]==="hide";
  if(!body||typeof body!=="object"||Object.keys(body).sort().join()!==(hide?"expectedVersion,reason":"attachmentIds,caption,expectedVersion"))return rejectRecall();
  const {expectedVersion,caption,attachmentIds}=body,idempotencyKey=request.idempotencyKey;
  if(typeof expectedVersion!=="number"||typeof idempotencyKey!=="string")return rejectRecall();
  const reason=typeof body.reason==="string"?body.reason.trim():null;
  if(hide?(!reason||reason.length>500):typeof caption!=="string"||!Array.isArray(attachmentIds)||!attachmentIds.every(x=>typeof x==="string"))return rejectRecall();
  const authority=new BoDirectPublicationAuthority(env.DB,access);
  const authorize=async()=>{
   await authority.require(ctx,principal,{postId,centerId});
   const allowed=await env.DB.prepare("SELECT 1 FROM piner_post_drafts p JOIN piner_post_submissions s ON s.post_id=p.id AND s.submitted_version=p.version JOIN audit_events a ON a.id=s.audit_event_id WHERE p.id=? AND p.center_id=? AND json_extract(a.payload_json,'$.publicationSource')='BO_DIRECT'"+(hide?"":" AND "+eligibleDirectPost)).bind(postId,centerId).first();
   if(!allowed)return rejectRecall();
  };
  const media={verify:(...args:Parameters<EditorialMediaProof["verify"]>)=>{
   const bucket=env.MEMBER_MEDIA,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim();
   if(!bucket||!identity)return rejectRecall();
   return new EditorialMediaProof(env.DB,new R2PostAttachmentStorage(bucket),identity).verify(...args);
  }};
  const common={postId,centerId,expectedVersion,idempotencyKey};
  const data=await new EditorialCommandService(env.DB,{require:authorize},media,undefined,{reason}).execute(ctx,principal,"BO",
   hide?{...common,action:"HIDE"}:{...common,action:"REPUBLISH",caption:caption as string,attachmentIds:attachmentIds as string[]});
  return {status:200,body:{data}};
 }
 if(/^learning\/piner-posts\/[0-9a-f-]{36}\/(publish|editorial-state)$/.test(rawPath)){
  if(ctx.environment!=="staging"&&ctx.environment!=="development")unsupported();
  const bucket=env.MEMBER_MEDIA,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim();
  if(!bucket||!identity)throw new DomainError({code:ErrorCode.MemberContentMediaStorageUnavailable,message:"Post media storage is unavailable",category:"infrastructure",httpStatus:503,retryable:true});
  const posts=injected??new PostDraftService(env.DB,access,undefined,async ids=>(await resolvePayrollVerifiedNames(env.DB,[],ids)).actors,new PostWorkflowAuthority(env.DB,access));
  const proof=new DraftPublicationMediaProof(env.DB,new R2PostAttachmentStorage(bucket),identity);
  const commands=new BoDirectPublicationService(env.DB,new BoDirectPublicationAuthority(env.DB,access),proof);
  return new BoDirectPublicationBoundary(commands,new BoEditorialProjectionService(env.DB,posts)).dispatch(ctx,principal,request);
 }
 const diaryRead=await dispatchBoPostDiaryRead(env,ctx,access,principal,request);
 if(diaryRead)return diaryRead;
 const match=/^learning\/piner-posts\/([0-9a-f-]{36})$/.exec(rawPath),peopleRoute=rawPath===base+"/people";
 const mediaMatch=/^learning\/piner-posts\/([0-9a-f-]{36})\/attachments(?:\/([0-9a-f-]{36})\/(confirm|preview|revoke))?$/.exec(rawPath);
 const workflowMatch=/^learning\/piner-posts\/([0-9a-f-]{36})\/(submit|diary-selection|submission-state)$/.exec(rawPath);
 const provenanceMatch=/^learning\/piner-posts\/([0-9a-f-]{36})\/attachments\/([0-9a-f-]{36})\/diary-provenance$/.exec(rawPath);
 if(rawPath!==base&&!peopleRoute&&!match&&!mediaMatch&&!workflowMatch&&!provenanceMatch)unsupported();
 const url=new URL(raw,"https://local.invalid/");
 if(url.pathname!=="/"+rawPath||url.hash)invalid("Invalid Post draft route");
 const method=request.method.toUpperCase(), allowedQuery=method==="GET"&&rawPath===base?["centerId","limit","beforeId"]:method==="GET"&&peopleRoute?["centerId","programKey","q","after","limit"]:["centerId"];
 if(peopleRoute&&method!=="GET")unsupported();
 for(const name of url.searchParams.keys())if(!allowedQuery.includes(name)||url.searchParams.getAll(name).length!==1)invalid("Unexpected query field");
 const centerId=uid(url.searchParams.get("centerId"));
 if(request.resource&&(request.resource.centerId!==centerId||request.resource.pathId!==undefined||request.resource.runningClassId!==undefined))invalid("Resource scope mismatch");
 const authority=new PostWorkflowAuthority(env.DB,access);
 const service=injected??new PostDraftService(env.DB,access,undefined,async ids=>(await resolvePayrollVerifiedNames(env.DB,[],ids)).actors,authority);
 if(workflowMatch||provenanceMatch){
  if(ctx.environment!=="staging"&&ctx.environment!=="development")unsupported();
  if(workflowMatch?.[2]==="submission-state"){
   if(method!=="GET")unsupported();
   if(request.body!==undefined&&request.body!==null||request.idempotencyKey!==undefined)invalid("Invalid submission read");
   return {status:200,body:{data:await service.submissionState(ctx,principal,centerId,uid(workflowMatch[1]))}};
  }
  if(method!=="POST")unsupported();
  if(typeof request.idempotencyKey!=="string")invalid("Idempotency key required");
  const postId=uid((workflowMatch??provenanceMatch)![1]),idempotencyKey=request.idempotencyKey;
  const version=(v:unknown)=>{if(typeof v!=="number"||!Number.isSafeInteger(v)||v<1||v>=Number.MAX_SAFE_INTEGER)invalid("Invalid version");return v;};
  const ids=(v:unknown,max:number)=>{if(!Array.isArray(v)||v.length>max)invalid("Invalid identifier list");return v.map(uid);};
  if(workflowMatch?.[2]==="submit"){
   const input=body(request.body,["expectedVersion","attachmentIds"]);
   return {status:200,body:{data:await service.submit(ctx,principal,{centerId,postId,expectedVersion:version(input.expectedVersion),attachmentIds:ids(input.attachmentIds,5),idempotencyKey})}};
  }
  if(workflowMatch?.[2]==="diary-selection"){
   const input=body(request.body,["expectedVersion","diaryIds"]);
   return {status:200,body:{data:await new PostDiarySelectionService(env.DB,authority).save(ctx,principal,{centerId,postId,expectedVersion:version(input.expectedVersion),diaryIds:ids(input.diaryIds,20),idempotencyKey})}};
  }
  const input=body(request.body,["expectedVersion","expectedAttachmentVersion","diaryId","evidenceId","transform"]);
  const diaryId=uid(input.diaryId),evidenceId=uid(input.evidenceId),attachmentId=uid(provenanceMatch![2]);
  if(input.transform!=="RAW"&&input.transform!=="RETOUCHED")invalid("Invalid transformation");
  await authority.authorizePost(ctx,principal,{centerId,postId});
  const bucket=env.MEMBER_MEDIA,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim();
  if(!bucket||!identity)throw new DomainError({code:ErrorCode.MemberContentMediaStorageUnavailable,message:"Post media storage is unavailable",category:"infrastructure",httpStatus:503,retryable:true});
  const reader=new PathDiaryPrivateEvidenceReader(env.DB,{authorize:(c,verb,scope)=>verb==="READ"?authority.authorizeDiary(c,principal,{...scope,diaryId,runningClassId:scope.runningClassId??null}):Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Diary source is read only",category:"forbidden",httpStatus:403})),countConfirmedEvidence:()=>Promise.resolve(0),resolveMission:()=>Promise.reject(new Error("Diary source is read only"))},bucket,identity);
  return {status:200,body:{data:await new PostDiaryProvenanceService(env.DB,authority,reader,new R2PostAttachmentStorage(bucket)).link(ctx,principal,{centerId,postId,attachmentId,diaryId,evidenceId,transform:input.transform,expectedVersion:version(input.expectedVersion),expectedAttachmentVersion:version(input.expectedAttachmentVersion),idempotencyKey})}};
 }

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
