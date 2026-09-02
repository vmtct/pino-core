import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PianoPracticeCatalogReadService } from "../../modules/catalog/application/piano-practice-catalog-read-service";
import { PianoCatalogService } from "../../modules/catalog/application/piano-catalog-service";
import { PianoProgressService } from "../../modules/learning-progress/application/piano-progress-service";
import { MemberContentMembershipReader } from "../../modules/membership/application/member-content-membership-reader";
import { PianoContentAccessService } from "../../modules/member-content/application/piano-content-access-service";
import { PolicyResolver } from "../../modules/policy-center/application/policy-resolver";
import { MemberContentAuthorityService } from "../../modules/member-content/application/member-content-authority-service";
import { MediaAssetService } from "../../modules/media/application/media-asset-service";
import type { ProtectedMemberMediaStorage } from "../../modules/media/application/protected-member-media-storage";
import { ProtectedMemberMediaUsabilityService } from "../../modules/media/application/protected-member-media-usability-service";
import { R2ProtectedMemberMediaIngestStorage } from "../../modules/media/infrastructure/r2/r2-protected-member-media-ingest-storage";
import { R2ProtectedMemberMediaStorage } from "../../modules/media/infrastructure/r2/r2-protected-member-media-storage";
import { PianoPracticeCreateService } from "../../modules/piano-practice/application/piano-practice-create-service";
import { PianoPracticeMediaIngestService } from "../../modules/piano-practice/application/piano-practice-media-ingest-service";
import { PracticePublicationCertificateService } from "../../modules/piano-practice/application/practice-publication-certificate";
import { PianoPracticeService } from "../../modules/piano-practice/application/piano-practice-service";
import type { PracticeFamily, PracticeResourceVersionId } from "../../modules/piano-practice/domain/piano-practice";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

interface Result { status:number;body:{data:unknown} }
type Permission="practice.resource.view"|"practice.resource.manage"|"practice.resource.publish"|"practice.repertoire_access.manage";

export async function dispatchPianoPracticeTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const parsed=parsePath(request.path);if(!parsed.path.startsWith("practice/"))return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),service=practiceService(env);

  if(parsed.path==="practice/authoring-context"&&method==="GET"){
    await access.authorizeSurfaceEntry(principal,"BO");
    const candidates=await new PianoPracticeCatalogReadService(env.DB).activePaths(),paths=[];
    for(const path of candidates){if(await canViewPath(access,principal,path.id))paths.push(path);}
    return ok({paths});
  }
  if(parsed.path==="practice/repertoire-access/context"&&method==="GET"){
    await access.authorizeSurfaceEntry(principal,"BO");
    const candidates=await new PianoPracticeCatalogReadService(env.DB).activePaths(),paths=[];
    for(const path of candidates){if(await canManageRepertoireAccessPath(access,principal,path.id))paths.push({...path,repertoireItems:path.repertoireItems.filter(item=>item.status==="PUBLISHED")});}
    return ok({paths});
  }
  if(parsed.path==="practice/repertoire-access"&&method==="GET"){
    const studentProfileId=id<"student_profile">(parsed.query.get("studentProfileId")),pathProgramId=id<"path_program">(parsed.query.get("pathProgramId")),effectiveAt=canonicalInstant(parsed.query.get("effectiveAt")??new Date().toISOString());
    await authorize(access,principal,"practice.repertoire_access.manage",pathProgramId);
    const catalog=new PianoCatalogService(env.DB),authority=new MemberContentAuthorityService(env.DB),resolver=new PianoContentAccessService(catalog,new PianoProgressService(env.DB,catalog),new MemberContentMembershipReader(env.DB),authority,new PolicyResolver(env.DB));
    const path=(await new PianoPracticeCatalogReadService(env.DB).activePaths()).find(value=>value.id===pathProgramId);if(!path)notFound("Path Program");
    const effectiveAccess=[];for(const item of path.repertoireItems.filter(value=>value.status==="PUBLISHED")){const decision=await resolver.resolvePianoContentAccess({studentProfileId,pianoRepertoireItemId:item.id,effectiveAt});effectiveAccess.push({pianoRepertoireItemId:item.id,state:decision.state,capabilities:decision.capabilities,recommendedAction:decision.recommendedAction,authorityReasons:decision.authorityReasons});}
    return ok({studentProfileId,pathProgramId,effectiveAt,activeGrants:await authority.activeRepertoireGrantsForPath(studentProfileId,pathProgramId,effectiveAt),history:await authority.repertoireAccessHistory(studentProfileId,pathProgramId),effectiveAccess});
  }
  if(parsed.path==="practice/repertoire-access/grants"&&method==="POST"){
    const studentProfileId=id<"student_profile">(body.studentProfileId),pianoRepertoireItemId=id<"piano_repertoire_item">(body.pianoRepertoireItemId),catalog=new PianoCatalogService(env.DB),item=await catalog.getItem(pianoRepertoireItemId);
    if(!item)notFound("Piano Repertoire Item");
    await authorize(access,principal,"practice.repertoire_access.manage",item.pathProgramId);
    const reason=requiredString(body.grantReason),requestedValidFrom=optionalString(body.validFrom),validUntilExclusive=optionalString(body.validUntilExclusive),now=new Date().toISOString(),key=requiredString(request.idempotencyKey);
    const authority=new MemberContentAuthorityService(env.DB);
    return created(await authority.grantRepertoireAccess(context,{studentProfileId,pianoRepertoireItemId,validFrom:canonicalInstant(requestedValidFrom??now),validUntilExclusive:validUntilExclusive?canonicalInstant(validUntilExclusive):null,grantedByUserId:principal.userId,grantReason:reason,grantedAt:now,idempotencyKeyHash:await sha256(key),requestFingerprint:await sha256(JSON.stringify({actorUserId:principal.userId,studentProfileId,pianoRepertoireItemId,validFrom:requestedValidFrom??"NOW",validUntilExclusive:validUntilExclusive??null,grantReason:reason}))}));
  }
  const repertoireRevokeMatch=/^practice\/repertoire-access\/grants\/([0-9a-f-]{36})\/revoke$/.exec(parsed.path);
  if(repertoireRevokeMatch&&method==="POST"){
    const authority=new MemberContentAuthorityService(env.DB),grant=await authority.getRepertoireGrant(id<"piano_repertoire_access_grant">(repertoireRevokeMatch[1])),item=await new PianoCatalogService(env.DB).getItem(grant.pianoRepertoireItemId);
    if(!item)notFound("Piano Repertoire Item");
    await authorize(access,principal,"practice.repertoire_access.manage",item.pathProgramId);
    return ok(await authority.revokeRepertoireAccess(context,grant.id,{revokedAt:new Date().toISOString(),revokedByUserId:principal.userId,reason:requiredString(body.reason)}));
  }
  if(parsed.path==="practice/resources"&&method==="GET"){
    const pathProgramId=id<"path_program">(parsed.query.get("pathProgramId"));await authorize(access,principal,"practice.resource.view",pathProgramId);
    return ok(await service.listResources(pathProgramId));
  }
  if(parsed.path==="practice/resources"&&method==="POST"){
    const pathProgramId=id<"path_program">(body.pathProgramId);await authorize(access,principal,"practice.resource.manage",pathProgramId);
    const family=practiceFamily(body.family),idempotencyKey=requiredString(request.idempotencyKey);
    return created(await new PianoPracticeCreateService(env.DB,service).create(context,principal.userId,{pathProgramId,pianoRepertoireItemId:id<"piano_repertoire_item">(body.pianoRepertoireItemId),family,title:requiredString(body.title),idempotencyKey}));
  }
  if(parsed.path==="practice/media"&&method==="POST"){
    const pathProgramId=id<"path_program">(body.pathProgramId);await authorize(access,principal,"practice.resource.manage",pathProgramId);
    const storage=env.MEMBER_MEDIA?new R2ProtectedMemberMediaIngestStorage(env.MEMBER_MEDIA):null;
    const ingest=new PianoPracticeMediaIngestService(env.DB,storage,env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim()||null);
    return created(await ingest.ingest(context,principal.userId,{pathProgramId,fileName:requiredString(body.fileName),mimeType:requiredString(body.mimeType),bytes:arrayBuffer(body.bytes),idempotencyKey:requiredString(request.idempotencyKey)}));
  }
  const resourceMatch=/^practice\/resources\/([0-9a-f-]{36})$/.exec(parsed.path);
  if(resourceMatch&&method==="GET"){
    const resourceId=id<"practice_resource">(resourceMatch[1]);const detail=await service.getResource(resourceId);await authorize(access,principal,"practice.resource.view",detail.pathProgramId);return ok(detail);
  }
  const draftMatch=/^practice\/resources\/([0-9a-f-]{36})\/drafts$/.exec(parsed.path);
  if(draftMatch&&method==="POST"){
    const resourceId=id<"practice_resource">(draftMatch[1]),detail=await service.getResource(resourceId);await authorize(access,principal,"practice.resource.manage",detail.pathProgramId);return created(await service.ensureDraft(context,principal.userId,resourceId));
  }
  const versionMatch=/^practice\/versions\/([0-9a-f-]{36})$/.exec(parsed.path);
  if(versionMatch&&method==="POST"){
    const versionId=id<"practice_resource_version">(versionMatch[1]),version=await requiredVersion(service,versionId),detail=await service.getResource(version.resourceId);await authorize(access,principal,"practice.resource.manage",detail.pathProgramId);
    return ok(await service.updateDraft(context,principal.userId,versionId,{title:requiredString(body.title),expectedRevision:integer(body.expectedRevision)}));
  }
  const pagesMatch=/^practice\/versions\/([0-9a-f-]{36})\/pages$/.exec(parsed.path);
  if(pagesMatch&&method==="POST"){
    const versionId=id<"practice_resource_version">(pagesMatch[1]),version=await requiredVersion(service,versionId),detail=await service.getResource(version.resourceId);await authorize(access,principal,"practice.resource.manage",detail.pathProgramId);
    return ok(await service.replaceDraftPages(context,principal.userId,versionId,{expectedRevision:integer(body.expectedRevision),pages:pageInputs(body.pages)}));
  }
  const publishMatch=/^practice\/versions\/([0-9a-f-]{36})\/publish$/.exec(parsed.path);
  if(publishMatch&&method==="POST"){
    const versionId=id<"practice_resource_version">(publishMatch[1]),version=await requiredVersion(service,versionId),detail=await service.getResource(version.resourceId);await authorize(access,principal,"practice.resource.publish",detail.pathProgramId);
    return ok(await service.publish(context,principal.userId,versionId,integer(body.expectedRevision)));
  }
  return null;
}

function practiceService(env:Env){const media=new MediaAssetService(env.DB),storage:ProtectedMemberMediaStorage=env.MEMBER_MEDIA?new R2ProtectedMemberMediaStorage(env.MEMBER_MEDIA):{get:()=>Promise.reject(new Error("MEMBER_MEDIA binding is not configured"))};const usability=new ProtectedMemberMediaUsabilityService(media,storage,env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim()||null),publication=new PracticePublicationCertificateService(env.PRACTICE_PUBLICATION_HMAC_KEY_V1);return new PianoPracticeService(env.DB,()=>new Date(),media,usability,publication);}
async function requiredVersion(service:PianoPracticeService,versionId:PracticeResourceVersionId){const version=await service.version(versionId);if(!version)throw new DomainError({code:ErrorCode.NotFound,message:"Practice version was not found",category:"not_found",httpStatus:404});return version;}
async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission,pathProgramId:CanonicalId<"path_program">){const resource={pathId:pathProgramId};await access.authorizeSurface(principal,"BO",resource);try{await access.authorize(principal,permission,resource);}catch(cause){if(cause instanceof DomainError&&cause.code===ErrorCode.AccessPermissionDenied)throw new DomainError({code:ErrorCode.PracticeForbidden,message:"Practice action is forbidden for this Path",category:"forbidden",httpStatus:403,cause});throw cause;}}
async function canViewPath(access:AccessService,principal:AccessPrincipal,pathProgramId:CanonicalId<"path_program">){const resource={pathId:pathProgramId};try{await access.authorizeSurface(principal,"BO",resource);await access.authorize(principal,"practice.resource.view",resource);return true;}catch(cause){if(cause instanceof DomainError&&(cause.code===ErrorCode.AccessSurfaceDenied||cause.code===ErrorCode.AccessPermissionDenied))return false;throw cause;}}
async function canManageRepertoireAccessPath(access:AccessService,principal:AccessPrincipal,pathProgramId:CanonicalId<"path_program">){const resource={pathId:pathProgramId};try{await access.authorizeSurface(principal,"BO",resource);await access.authorize(principal,"practice.repertoire_access.manage",resource);return true;}catch(cause){if(cause instanceof DomainError&&(cause.code===ErrorCode.AccessSurfaceDenied||cause.code===ErrorCode.AccessPermissionDenied))return false;throw cause;}}
function parsePath(value:string){const normalized=value.replace(/^\/+/,""),index=normalized.indexOf("?");return index<0?{path:normalized.replace(/\/+$/,""),query:new URLSearchParams()}:{path:normalized.slice(0,index).replace(/\/+$/,""),query:new URLSearchParams(normalized.slice(index+1))};}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function requiredString(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function optionalString(value:unknown):string|null{if(value===undefined||value===null)return null;if(typeof value!=="string"||!value.trim())invalid("Optional string is invalid");return value.trim();}
function integer(value:unknown):number{if(!Number.isSafeInteger(value)||Number(value)<1)invalid("Expected revision is invalid");return Number(value);}
function practiceFamily(value:unknown):PracticeFamily{const family=requiredString(value) as PracticeFamily;if(!(["STARTER","JOURNEY","SPECIALTY"] as const).includes(family))invalid("Practice family is invalid");return family;}
function pageInputs(value:unknown){if(!Array.isArray(value)||value.length<1)invalid("At least one Practice page is required");return value.map(entry=>{const item=objectBody(entry);return{sheetMediaAssetId:id<"media_asset">(item.sheetMediaAssetId),worksheetMediaAssetId:item.worksheetMediaAssetId===undefined||item.worksheetMediaAssetId===null?null:id<"media_asset">(item.worksheetMediaAssetId)};});}
function arrayBuffer(value:unknown):ArrayBuffer{if(value instanceof ArrayBuffer)return value;if(ArrayBuffer.isView(value))return value.buffer.slice(value.byteOffset,value.byteOffset+value.byteLength) as ArrayBuffer;invalid("Practice media bytes are invalid");}
function id<T extends string>(value:unknown):CanonicalId<T>{try{return parseCanonicalId<T>(requiredString(value));}catch{invalid("Canonical ID is invalid");}}
function canonicalInstant(value:string):string{const parsed=Date.parse(value);if(!Number.isFinite(parsed)||new Date(parsed).toISOString()!==value)invalid("Canonical UTC instant is invalid");return value;}
async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
function notFound(entity:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${entity} was not found`,category:"not_found",httpStatus:404});}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
