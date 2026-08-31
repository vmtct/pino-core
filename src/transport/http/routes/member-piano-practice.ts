import type { RequestContext } from "../../../app/request-context";
import { PianoCatalogService } from "../../../modules/catalog/application/piano-catalog-service";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import { ParentStudentAccessService } from "../../../modules/identity/application/parent-student-access-service";
import { PianoProgressService } from "../../../modules/learning-progress/application/piano-progress-service";
import { MediaAssetService } from "../../../modules/media/application/media-asset-service";
import type { ProtectedMemberMediaStorage } from "../../../modules/media/application/protected-member-media-storage";
import { R2ProtectedMemberMediaStorage } from "../../../modules/media/infrastructure/r2/r2-protected-member-media-storage";
import { MemberContentAuthorityService } from "../../../modules/member-content/application/member-content-authority-service";
import { PianoContentAccessService } from "../../../modules/member-content/application/piano-content-access-service";
import { PROTECTED_MEMBER_MEDIA_MIME_TYPES } from "../../../modules/member-content/application/protected-practice-media-service";
import { MemberContentMembershipReader } from "../../../modules/membership/application/member-content-membership-reader";
import { PianoPracticeMemberService, type PracticeMediaRole } from "../../../modules/piano-practice/application/piano-practice-member-service";
import { PianoPracticeService } from "../../../modules/piano-practice/application/piano-practice-service";
import { PolicyResolver } from "../../../modules/policy-center/application/policy-resolver";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { MemberPrincipalResolver } from "../../member/member-principal";

export interface MemberPianoPracticeDependencies {
  resolver:Pick<MemberPrincipalResolver,"resolve"|"requireStudent">;
  practice:Pick<PianoPracticeMemberService,"read"|"mediaAsset">;
  mediaAssets:Pick<MediaAssetService,"get">;storage:ProtectedMemberMediaStorage;bucketIdentity:string|null;clock:()=>Date;
}

export async function memberPianoPractice(request:Request,env:Env,context:RequestContext,dependencies?:MemberPianoPracticeDependencies):Promise<Response|null>{
  const url=new URL(request.url),read=/^\/v1\/member\/students\/([0-9a-f-]{36})\/piano\/practice-resources\/([0-9a-f-]{36})$/.exec(url.pathname),media=/^\/v1\/member\/students\/([0-9a-f-]{36})\/piano\/practice-resources\/([0-9a-f-]{36})\/pages\/([0-9a-f-]{36})\/media\/(SHEET|WORKSHEET)$/.exec(url.pathname);
  if(!read&&!media)return null;if(request.method!=="GET")methodNotAllowed();if(url.search)invalid();
  const services=dependencies??defaults(env),effectiveAt=services.clock().toISOString(),member=await services.resolver.resolve(request,context,effectiveAt);
  const match=(read??media)!,studentId=id<"student_profile">(match[1]!);await services.resolver.requireStudent(member.principal,studentId,effectiveAt);
  const resourceId=id<"practice_resource">(match[2]!);
  if(read)return json(await services.practice.read(studentId,resourceId,effectiveAt));
  const assetId=await services.practice.mediaAsset(studentId,resourceId,id<"practice_page">(media![3]!),media![4]! as PracticeMediaRole,effectiveAt);
  const asset=await services.mediaAssets.get(assetId);if(!asset||asset.status!=="ready"||asset.deliveryClass!=="PROTECTED_MEMBER"||!isAllowedMime(asset.mimeType))mediaUnavailable();
  if(!services.bucketIdentity||asset.bucket!==services.bucketIdentity)mediaUnavailable();
  let object;try{object=await services.storage.get(asset.objectKey);}catch(cause){storageUnavailable(cause);}if(!object)mediaUnavailable();
  if(object.mimeType!==null&&(object.mimeType!==asset.mimeType||!isAllowedMime(object.mimeType)))mediaUnavailable();
  const headers=new Headers({"content-type":asset.mimeType,"cache-control":"private, no-store","x-content-type-options":"nosniff"});
  if(object.byteSize!==null)headers.set("content-length",String(object.byteSize));return new Response(object.body,{status:200,headers});
}

function defaults(env:Env){
  const students=new ParentStudentAccessService(env.DB),auth=new ParentAuthService(env.DB,{deliver:()=>Promise.reject(new Error("Practice read routes do not deliver OTP"))}),catalog=new PianoCatalogService(env.DB),progress=new PianoProgressService(env.DB,catalog);
  const contentAccess=new PianoContentAccessService(catalog,progress,new MemberContentMembershipReader(env.DB),new MemberContentAuthorityService(env.DB),new PolicyResolver(env.DB));
  const practice=new PianoPracticeMemberService(new PianoPracticeService(env.DB),contentAccess);
  const storage:ProtectedMemberMediaStorage=env.MEMBER_MEDIA?new R2ProtectedMemberMediaStorage(env.MEMBER_MEDIA):{get:()=>Promise.reject(new Error("MEMBER_MEDIA binding is not configured"))};
  return{resolver:new MemberPrincipalResolver(auth,students),practice,mediaAssets:new MediaAssetService(env.DB),storage,bucketIdentity:env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim()||null,clock:()=>new Date()};
}
function id<T extends string>(value:string){try{return parseCanonicalId<T>(value);}catch(cause){invalid(cause);}}
function isAllowedMime(value:string){return (PROTECTED_MEMBER_MEDIA_MIME_TYPES as readonly string[]).includes(value);}
function json(data:unknown){return Response.json({data},{headers:{"cache-control":"no-store","x-content-type-options":"nosniff"}});}
function invalid(cause?:unknown):never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Practice member request is invalid",category:"validation",httpStatus:400,...(cause===undefined?{}:{cause})});}
function methodNotAllowed():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Method is not allowed for this Practice member route",category:"validation",httpStatus:405});}
function mediaUnavailable():never{throw new DomainError({code:ErrorCode.MemberContentMediaUnavailable,message:"Protected Practice media is unavailable",category:"not_found",httpStatus:404});}
function storageUnavailable(cause:unknown):never{throw new DomainError({code:ErrorCode.MemberContentMediaStorageUnavailable,message:"Protected Practice media storage is unavailable",category:"infrastructure",httpStatus:503,retryable:true,cause});}
