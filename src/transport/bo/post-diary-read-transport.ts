/** PAP-2390 / PNR-APP-HUB. Unmounted exact private BO workflow read dispatcher. */
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {BoAccessRequest} from "./bo-transport";
import {PostDiaryReadbackService} from "../../modules/piner-post/application/post-diary-readback-service";
import {PostWorkflowAuthority} from "../../modules/piner-post/application/post-workflow-authority";
import {PathDiaryPrivateEvidenceReader} from "../../modules/learning-mission/application/path-diary-private-evidence-reader";
import {PathDiaryError} from "../../modules/learning-mission/domain/path-diary";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId} from "../../platform/ids/canonical-id";
const uuid="[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const route=new RegExp("^learning/piner-posts/("+uuid+")/(workflow-state|diaries(?:/("+uuid+")/photos(?:/("+uuid+"))?)?)$");
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Post workflow read",category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Post workflow read denied",category:"forbidden",httpStatus:403});}
function unavailable():never{throw new DomainError({code:ErrorCode.MemberContentMediaStorageUnavailable,message:"Diary source unavailable",category:"infrastructure",httpStatus:503,retryable:true});}
export async function dispatchBoPostDiaryRead(env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest){
 const raw=request.path.replace(/^\/+/,""),path=raw.split("?")[0]!,match=route.exec(path);
 if(!match)return null;
 if(ctx.environment!=="staging"&&ctx.environment!=="development")denied();
 if(request.method!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Post workflow read only",category:"validation",httpStatus:405});
 const url=new URL(raw,"https://local.invalid/"),postId=match[1]!,operation=match[2]!,diaryId=match[3],evidenceId=match[4];
 if(url.pathname!=="/"+path||url.hash||request.body!==undefined&&request.body!==null||request.idempotencyKey!==undefined)invalid();
 const allowed=operation==="diaries"?["centerId","after","limit"]:["centerId"];
 for(const k of url.searchParams.keys())if(!allowed.includes(k)||url.searchParams.getAll(k).length!==1)invalid();
 const centerId=url.searchParams.get("centerId");
 if(!centerId||!isCanonicalId(centerId)||request.resource&&(request.resource.centerId!==centerId||request.resource.pathId!==undefined||request.resource.runningClassId!==undefined))invalid();
 const scope={centerId,postId},authority=new PostWorkflowAuthority(env.DB,access),service=new PostDiaryReadbackService(env.DB,authority);
 if(operation==="workflow-state")return {status:200,body:{data:await service.read(ctx,principal,scope)}};
 if(operation==="diaries"){
  const after=url.searchParams.get("after"),limit=url.searchParams.get("limit");
  if(after!==null&&!isCanonicalId(after)||limit!==null&&!/^(?:[1-9]|10)$/.test(limit))invalid();
  return {status:200,body:{data:await service.discover(ctx,principal,scope,{...(after===null?{}:{after}),...(limit===null?{}:{limit:Number(limit)})})}};
 }
 if(!diaryId)invalid();
 const reader=new PathDiaryPrivateEvidenceReader(env.DB,{authorize:(c,verb,s)=>verb==="READ"?authority.authorizeDiary(c,principal,{...s,diaryId,runningClassId:s.runningClassId??null}):Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Diary source read only",category:"forbidden",httpStatus:403})),countConfirmedEvidence:()=>Promise.resolve(0),resolveMission:()=>Promise.reject(new Error("Diary source read only"))},env.MEMBER_MEDIA??null,env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
 try{
  return {status:200,body:{data:evidenceId?await service.photo(ctx,principal,scope,diaryId,evidenceId,reader):await service.photos(ctx,principal,scope,diaryId,reader)}};
 }catch(e){
  if(e instanceof PathDiaryError){
   if(e.code==="DIARY_NOT_FOUND"||e.code==="DIARY_EVIDENCE_NOT_FOUND")throw new DomainError({code:ErrorCode.NotFound,message:"Diary source not found",category:"not_found",httpStatus:404});
   if(e.code==="DIARY_EVIDENCE_UNAVAILABLE"||e.code==="DIARY_PRIVATE_MEDIA_UNAVAILABLE")unavailable();
   denied();
  }
  throw e;
 }
}
