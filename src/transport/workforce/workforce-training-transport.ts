import { academyResults } from "./academy-results";
import { createRequestContext } from "../../app/request-context";
import { AccessService } from "../../modules/access-control/application/access-service";
import { preflightAccessRuntime } from "../../modules/access-control/application/access-runtime-preflight";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../../modules/access-control/domain/types";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import { WorkforceInternalTrainingService, type TrainingDraftInput } from "../../modules/workforce/application/internal-training-service";
import type { TrainingLesson } from "../../modules/workforce/domain/internal-training";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export interface WorkforceTrainingRequest {
  method:string;
  path:string;
  body?:unknown;
  idempotencyKey?:string;
}
export interface WorkforceTrainingResponse {status:number;body:unknown;requestId:string}

export async function executeWorkforceTrainingRequest(env:Env,request:WorkforceTrainingRequest,identity:VerifiedAccessIdentity):Promise<WorkforceTrainingResponse>{ return executeWorkforceTrainingWithPrincipal(env,request,async access=>access.resolvePrincipal(identity)); }
export async function executeWorkforceTrainingAsPrincipal(env:Env,request:WorkforceTrainingRequest,principal:AccessPrincipal):Promise<WorkforceTrainingResponse>{ return executeWorkforceTrainingWithPrincipal(env,request,async access=>access.validatePrincipal(principal)); }
export async function executeWorkforceTrainingPasswordRequest(env:Env,request:WorkforceTrainingRequest,token:string):Promise<WorkforceTrainingResponse>{ return executeWorkforceTrainingWithPrincipal(env,request,async()=>new StaffPasswordService(env.DB,env.STAFF_PASSWORD_PEPPER??"").resolve(token)); }
async function executeWorkforceTrainingWithPrincipal(env:Env,request:WorkforceTrainingRequest,resolve:(access:AccessService)=>Promise<AccessPrincipal>):Promise<WorkforceTrainingResponse>{
  const context=createRequestContext(env.APP_ENV);
  try{
    preflightAccessRuntime(env.DB,context);
    const access=new AccessService(env.DB); const principal=await resolve(access);

    const service=new WorkforceInternalTrainingService(env.DB,access);
    const method=request.method.toUpperCase(); const path=request.path.replace(/^\/+|\/+$/g,""); const body=objectBody(request.body);
    if(env.APP_ENV==="staging" && method==="GET" && path==="academy/results"){
      const centerId=parseCanonicalId<"center">(stringField(body.centerId));
      await access.authorizeSurface(principal,"BO",{centerId});
      await access.authorize(principal,"workforce.training.view",{centerId});
      return ok({data:await academyResults(env.DB,centerId)},context.requestId);
    }
    await access.authorizeSurface(principal,"BO",{});
    if(env.APP_ENV==="staging"&&method==="GET"&&path==="academy/feedback"){
      const centerId=parseCanonicalId<"center">(stringField(body.centerId));
      await access.authorize(principal,"workforce.training.view",{centerId});
      const offset=queryInt(body.offset,0,0,1_000_000,"offset");
      const rows=await env.DB.prepare("SELECT request_id AS id,module_code AS code,content_revision AS version,slide_id AS slideId,message AS text,created_at AS created FROM workforce_academy_feedback WHERE center_id=? ORDER BY created_at,request_id LIMIT 100 OFFSET ?").bind(centerId,offset).all();
      return ok({data:rows.results},context.requestId);
    }
    if(path==="catalog"&&method==="GET")return ok({data:await service.listCatalog(principal)},context.requestId);
    if(path==="assignments"&&method==="GET")return ok({data:await service.listAssignments(principal,{
      limit:queryInt(body.limit,25,1,100,"limit"),offset:queryInt(body.offset,0,0,1_000_000,"offset"),query:optionalString(body.query),
      status:assignmentStatus(body.status),staffMemberId:body.staffMemberId?parseCanonicalId<"staff_member">(stringField(body.staffMemberId)):null,
      sort:assignmentSort(body.sort),direction:sortDirection(body.direction),
    })},context.requestId);
    const staffMatch=path.match(/^staff\/([0-9a-f-]{36})$/);
    if(staffMatch&&method==="GET")return ok({data:await service.listStaffAssignments(principal,parseCanonicalId<"staff_member">(staffMatch[1]!))},context.requestId);

    if(path==="modules"&&method==="POST"){
      const replay=await replayEvidence(request,body);
      const data=await service.createDraft(context,principal,{moduleKey:stringField(body.moduleKey),draft:draftInput(body),replay});
      return created({data},context.requestId);
    }
    const draftMatch=path.match(/^versions\/([0-9a-f-]{36})\/draft$/);
    if(draftMatch&&method==="POST"){
      const replay=await replayEvidence(request,body);
      const data=await service.saveDraft(context,principal,parseCanonicalId<"workforce_training_module_version">(draftMatch[1]!),{expectedRevision:positiveInt(body.expectedRevision),draft:draftInput(body),replay});
      return ok({data},context.requestId);
    }
    const publishMatch=path.match(/^versions\/([0-9a-f-]{36})\/publish$/);
    if(publishMatch&&method==="POST"){
      const replay=await replayEvidence(request,body);
      const data=await service.publish(context,principal,parseCanonicalId<"workforce_training_module_version">(publishMatch[1]!),{expectedRevision:positiveInt(body.expectedRevision),replay});
      return ok({data},context.requestId);
    }
    const nextDraftMatch=path.match(/^modules\/([0-9a-f-]{36})\/next-draft$/);
    if(nextDraftMatch&&method==="POST"){
      const replay=await replayEvidence(request,body);
      const data=await service.createNextDraft(context,principal,parseCanonicalId<"workforce_training_module">(nextDraftMatch[1]!),{replay});
      return created({data},context.requestId);
    }
    const retireMatch=path.match(/^modules\/([0-9a-f-]{36})\/retire$/);
    if(retireMatch&&method==="POST"){
      const replay=await replayEvidence(request,body);
      const data=await service.retireModule(context,principal,parseCanonicalId<"workforce_training_module">(retireMatch[1]!),{reason:stringField(body.reason),replay});
      return ok({data},context.requestId);
    }
    const revokeMatch=path.match(/^qualifications\/([0-9a-f-]{36})\/revoke$/);
    if(revokeMatch&&method==="POST"){
      const replay=await replayEvidence(request,body);
      const data=await service.revokeQualification(context,principal,parseCanonicalId<"workforce_staff_qualification">(revokeMatch[1]!),{reason:stringField(body.reason),replay});
      return ok({data},context.requestId);
    }
    if(path==="assignments"&&method==="POST"){
      const replay=await replayEvidence(request,body);
      const data=await service.assign(context,principal,{
        staffMemberId:parseCanonicalId<"staff_member">(stringField(body.staffMemberId)),
        moduleVersionId:parseCanonicalId<"workforce_training_module_version">(stringField(body.moduleVersionId)),
        dueDate:optionalString(body.dueDate),reason:stringField(body.reason),replay,
      });
      return created({data},context.requestId);
    }
    const signoffMatch=path.match(/^assignments\/([0-9a-f-]{36})\/signoff$/);
    if(signoffMatch&&method==="POST"){
      const replay=await replayEvidence(request,body);
      const data=await service.signOff(context,principal,parseCanonicalId<"workforce_training_assignment">(signoffMatch[1]!),{note:optionalString(body.note),replay});
      return ok({data},context.requestId);
    }
    throw new DomainError({code:ErrorCode.NotFound,message:"Workforce training operation not found",category:"not_found",httpStatus:404});
  }catch(error){
    const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"Workforce training operation failed",category:"internal",httpStatus:500,cause:error});
    return {status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,details:failure.details,requestId:context.requestId}},requestId:context.requestId};
  }
}

function ok(body:unknown,requestId:string):WorkforceTrainingResponse{return{status:200,body,requestId};}
function created(body:unknown,requestId:string):WorkforceTrainingResponse{return{status:201,body,requestId};}

function draftInput(body:Record<string,unknown>):TrainingDraftInput{
  const raw=body.lessons; if(!Array.isArray(raw))invalid("lessons must be an array");
  const lessons:TrainingLesson[]=raw.map((value,index)=>{
    const item=objectBody(value); const kind=stringField(item.kind);
    if(kind!=="READ"&&kind!=="CHECKLIST"&&kind!=="QUIZ")invalid(`lessons[${index}].kind is invalid`);
    return {key:stringField(item.key),title:stringField(item.title),kind,estimatedMinutes:item.estimatedMinutes===null||item.estimatedMinutes===undefined?null:positiveInt(item.estimatedMinutes)};
  });
  return {
    title:stringField(body.title),summary:optionalString(body.summary),track:optionalString(body.track),lessons,
    assessmentThreshold:body.assessmentThreshold===null||body.assessmentThreshold===undefined?null:boundedInt(body.assessmentThreshold,0,100),
    requiresSignoff:Boolean(body.requiresSignoff),qualificationCode:optionalString(body.qualificationCode),policyReference:optionalString(body.policyReference),
  };
}

function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function stringField(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function optionalString(value:unknown):string|null{if(value===undefined||value===null||value==="")return null;if(typeof value!=="string")invalid("Optional field must be string or null");return value.trim()||null;}
function queryInt(value:unknown,fallback:number,min:number,max:number,field:string):number{if(value===undefined||value===null||value==="")return fallback;if(typeof value!=="string"||!/^(?:0|[1-9]\d*)$/.test(value))invalid(`${field} must be an integer`);return boundedInt(Number(value),min,max);}
function assignmentStatus(value:unknown):"ASSIGNED"|"IN_PROGRESS"|"COMPLETION_PENDING"|"COMPLETED"|null{const status=optionalString(value);if(status===null)return null;if(status==="ASSIGNED"||status==="IN_PROGRESS"||status==="COMPLETION_PENDING"||status==="COMPLETED")return status;invalid("status is invalid");}
function assignmentSort(value:unknown):"staff"|"training"|"status"|"assignedAt"|"updatedAt"{const sort=optionalString(value)??"updatedAt";if(sort==="staff"||sort==="training"||sort==="status"||sort==="assignedAt"||sort==="updatedAt")return sort;invalid("sort is invalid");}
function sortDirection(value:unknown):"asc"|"desc"{const direction=optionalString(value)??"desc";if(direction==="asc"||direction==="desc")return direction;invalid("direction is invalid");}
function positiveInt(value:unknown):number{return boundedInt(value,1,Number.MAX_SAFE_INTEGER);}
function boundedInt(value:unknown,min:number,max:number):number{if(!Number.isSafeInteger(value)||Number(value)<min||Number(value)>max)invalid("Expected bounded integer");return Number(value);}

async function replayEvidence(request:WorkforceTrainingRequest,body:Record<string,unknown>){
  const key=request.idempotencyKey;if(typeof key!=="string"||!key.trim())invalid("Idempotency-Key is required");
  const path=request.path.replace(/^\/+|\/+$/g,"");
  return {idempotencyKeyHash:await sha256(key.trim()),requestFingerprint:await sha256(JSON.stringify({method:request.method.toUpperCase(),path,body}))};
}
async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),(byte)=>byte.toString(16).padStart(2,"0")).join("");}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
