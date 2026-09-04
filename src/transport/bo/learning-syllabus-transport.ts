import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal, AccessResourceContext } from "../../modules/access-control/domain/types";
import { LearningSyllabusService } from "../../modules/catalog/application/learning-syllabus-service";
import { PianoSyllabusProfileService } from "../../modules/catalog/application/piano-syllabus-profile-service";
import type { LearningSyllabusOwner } from "../../modules/catalog/domain/shared-learning-syllabus";
import { PianoPracticeService } from "../../modules/piano-practice/application/piano-practice-service";
import { PracticePublicationCertificateService } from "../../modules/piano-practice/application/practice-publication-certificate";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

interface Result { status:number;body:{data:unknown} }
type Permission="catalog.learning.view"|"catalog.learning.manage"|"catalog.learning.publish";

export async function dispatchLearningSyllabusTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const parsed=parsePath(request.path);if(!parsed.path.startsWith("learning/syllabi"))return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),practice=new PianoPracticeService(env.DB,()=>new Date(),undefined,undefined,new PracticePublicationCertificateService(env.PRACTICE_PUBLICATION_HMAC_KEY_V1)),pianoProfile=new PianoSyllabusProfileService(env.DB,practice),service=new LearningSyllabusService(env.DB,()=>new Date(),{PIANOHOUSE:pianoProfile});
  if(parsed.path==="learning/syllabi"&&method==="GET"){
    const owner=optionalOwner(parsed.query);await authorize(access,principal,"catalog.learning.view",owner?resource(owner):{});return ok(await service.list(owner??undefined));
  }
  if(parsed.path==="learning/syllabi/owners"&&method==="GET"){await access.authorizeSurface(principal,"BO",{});const catalog=await service.ownerCatalog();const housePaths=[];for(const path of catalog.housePaths){if(await permitted(access,principal,"catalog.learning.view",{pathId:canonicalId<"path_program">(path.id)}))housePaths.push(path);}const canViewGlobal=await permitted(access,principal,"catalog.learning.view",{});return ok({housePaths,houseCurricula:canViewGlobal?catalog.houseCurricula:[],toppiPrograms:canViewGlobal?catalog.toppiPrograms:[]});}
  if(parsed.path==="learning/syllabi"&&method==="POST"){
    const owner=ownerFromBody(body);await authorize(access,principal,"catalog.learning.manage",resource(owner));const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});return created(await service.createSyllabus(context,{...replay,actorUserId:principal.userId,owner,code:string(body.code),draft:draftInput(body)}));
  }
  const detail=/^learning\/syllabi\/([0-9a-f-]{36})$/.exec(parsed.path);
  if(detail&&method==="GET"){
    const id=canonicalId<"learning_syllabus">(detail[1]!),syllabus=await service.identity(id);await authorize(access,principal,"catalog.learning.view",resource(syllabus.owner));return ok(await service.detail(id));
  }
  const profile=/^learning\/syllabi\/versions\/([0-9a-f-]{36})\/pianohouse-profile$/.exec(parsed.path);
  if(profile){
    const versionId=canonicalId<"learning_syllabus_version">(profile[1]!),profileContext=await service.profileContext(versionId),ownerResource=resource(profileContext.syllabus.owner);
    if(method==="GET"){await authorize(access,principal,"catalog.learning.view",ownerResource);return ok(await pianoProfile.get(versionId));}
    if(method==="PUT"||method==="POST"){
      await authorize(access,principal,"catalog.learning.manage",ownerResource);
      if(profileContext.attachment===null)await service.createProfileAttachment(versionId,{actorUserId:principal.userId,profileKind:"PIANOHOUSE"});
      else if(profileContext.attachment.profileKind!=="PIANOHOUSE")invalid("Profile kind does not match PianoHouse");
      return ok(await pianoProfile.save(versionId,{practiceResourceId:canonicalId<"practice_resource">(string(body.practiceResourceId)),practiceResourceVersionId:canonicalId<"practice_resource_version">(string(body.practiceResourceVersionId)),practicePageId:canonicalId<"practice_page">(string(body.practicePageId)),expectedRevision:body.expectedRevision===null||body.expectedRevision===undefined?null:integer(body.expectedRevision,1)}));
    }
  }
  const command=/^learning\/syllabi\/([0-9a-f-]{36})\/(draft|publish|next-draft|archive)$/.exec(parsed.path);
  if(command){
    const id=canonicalId<"learning_syllabus">(command[1]!),syllabus=await service.identity(id),ownerResource=resource(syllabus.owner);
    if(command[2]==="draft"&&(method==="PUT"||method==="POST")){await authorize(access,principal,"catalog.learning.manage",ownerResource);return ok(await service.saveSyllabusDraft(id,{expectedRevision:integer(body.expectedRevision,1),draft:draftInput(body)}));}
    if(command[2]==="publish"&&method==="POST"){await authorize(access,principal,"catalog.learning.publish",ownerResource);const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});return ok(await service.publishSyllabusDraft(context,id,{...replay,actorUserId:principal.userId,expectedRevision:integer(body.expectedRevision,1)}));}
    if(command[2]==="next-draft"&&method==="POST"){await authorize(access,principal,"catalog.learning.manage",ownerResource);const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});return created(await service.createNextSyllabusDraft(id,{...replay,actorUserId:principal.userId}));}
    if(command[2]==="archive"&&method==="POST"){await authorize(access,principal,"catalog.learning.manage",ownerResource);return ok(await service.archiveSyllabus(context,id,{actorUserId:principal.userId,expectedRevision:integer(body.expectedRevision,1),reason:string(body.reason)}));}
  }
  return null;
}
async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission,resourceContext:AccessResourceContext){await access.authorizeSurface(principal,"BO",resourceContext);await access.authorize(principal,permission,resourceContext);}
async function permitted(access:AccessService,principal:AccessPrincipal,permission:Permission,resourceContext:AccessResourceContext){try{await access.authorize(principal,permission,resourceContext);return true;}catch(error){if(error instanceof DomainError&&(error.code===ErrorCode.AccessPermissionDenied||error.code===ErrorCode.AccessSurfaceDenied))return false;throw error;}}
function resource(owner:LearningSyllabusOwner):AccessResourceContext{return owner.type==='HOUSE_PATH'?{pathId:owner.id}:{};}
function ownerFromBody(body:Record<string,unknown>):LearningSyllabusOwner{const type=string(body.ownerType);if(type==='HOUSE_PATH')return{type,id:canonicalId<"path_program">(string(body.ownerId))};if(type==='TOPPI_PROGRAM')return{type,id:canonicalId<"toppi_program">(string(body.ownerId))};if(type==='HOUSE_CURRICULUM')return{type,id:canonicalId<"learning_curriculum_owner">(string(body.ownerId))};invalid("ownerType");}
function optionalOwner(query:URLSearchParams):LearningSyllabusOwner|null{const type=query.get('ownerType'),id=query.get('ownerId');if(type===null&&id===null)return null;if(!type||!id)invalid("Owner filter requires ownerType and ownerId");return ownerFromBody({ownerType:type,ownerId:id});}
function draftInput(body:Record<string,unknown>){return{title:string(body.title),...(body.shortDescription===undefined?{}:{shortDescription:nullableString(body.shortDescription)}),...(body.publicDescription===undefined?{}:{publicDescription:nullableString(body.publicDescription)}),...(body.tags===undefined?{}:{tags:stringArray(body.tags)}),...(body.thumbnailMediaId===undefined?{}:{thumbnailMediaId:nullableId<"media_asset">(body.thumbnailMediaId)}),...(body.coverMediaId===undefined?{}:{coverMediaId:nullableId<"media_asset">(body.coverMediaId)}),...(body.sourceType===undefined?{}:{sourceType:nullableString(body.sourceType)}),...(body.sourceRef===undefined?{}:{sourceRef:nullableString(body.sourceRef)}),...(body.provenance===undefined?{}:{provenance:nullableObject(body.provenance)})};}
function parsePath(value:string){const normalized=value.replace(/^\/+/,''),index=normalized.indexOf('?');return index<0?{path:normalized.replace(/\/+$/,''),query:new URLSearchParams()}:{path:normalized.slice(0,index).replace(/\/+$/,''),query:new URLSearchParams(normalized.slice(index+1))};}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=='object'||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown){if(typeof value!=='string'||!value.trim())invalid("Required string is missing");return value.trim();}
function nullableString(value:unknown):string|null{if(value===null)return null;return string(value);}
function stringArray(value:unknown):string[]{if(!Array.isArray(value)||value.some(item=>typeof item!=='string'))invalid("tags must be strings");return value.map(item=>String(item));}
function nullableObject(value:unknown):Record<string,unknown>|null{if(value===null)return null;if(!value||typeof value!=='object'||Array.isArray(value))invalid("provenance must be an object");return value as Record<string,unknown>;}
function integer(value:unknown,min:number){if(!Number.isSafeInteger(value)||Number(value)<min)invalid("Integer field is invalid");return Number(value);}
function canonicalId<T extends string>(value:string):CanonicalId<T>{try{return parseCanonicalId<T>(value);}catch{invalid("Canonical ID is invalid");}}
function nullableId<T extends string>(value:unknown):CanonicalId<T>|null{return value===null?null:canonicalId<T>(string(value));}
function ok(data:unknown):Result{return{status:200,body:{data}};}function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
