import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal, AccessResourceContext } from "../../modules/access-control/domain/types";
import { CenterService } from "../../modules/center/application/center-service";
import { D1CenterRepository } from "../../modules/center/infrastructure/d1/center-repository";
import { IdentityToppiLearnerEligibilityReader } from "../../modules/identity/application/toppi-learner-eligibility-reader";
import { ToppiEnrollmentService } from "../../modules/toppi/application/toppi-enrollment-service";
import { parseToppiLevel, parseToppiProgram, type ToppiEnrollmentId } from "../../modules/toppi/domain/toppi-enrollment";
import { D1ToppiEnrollmentRepository } from "../../modules/toppi/infrastructure/d1/toppi-enrollment-repository";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import { pinoLocalDate } from "../../platform/time/pino-calendar";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

interface Result{status:number;body:{data:unknown}}

export async function dispatchToppiEnrollmentTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const parsed=parsePath(request.path);if(!parsed.path.startsWith("toppi/"))return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),repository=new D1ToppiEnrollmentRepository(env.DB),centers=new CenterService(new D1CenterRepository(env.DB)),service=new ToppiEnrollmentService(repository,new IdentityToppiLearnerEligibilityReader(env.DB),centers),now=new Date().toISOString(),onLocalDate=optionalString(value(body,parsed.query,"onLocalDate"))??pinoLocalDate(now),effectiveAt=optionalString(value(body,parsed.query,"effectiveAt"))??now;

  if(method==="GET"&&parsed.path==="toppi/students"){
    const centerId=id<"center">(value(body,parsed.query,"centerId"));await centers.requireActiveCenter(centerId);await authorize(access,principal,"toppi.enrollment.view",{centerId});return ok(await service.searchLearners(centerId,optionalString(value(body,parsed.query,"query"))??"",effectiveAt));
  }
  if(parsed.path==="toppi/delivery-slots"){
    if(method==="GET"){const centerId=id<"center">(value(body,parsed.query,"centerId"));await centers.requireActiveCenter(centerId);await authorize(access,principal,"toppi.enrollment.view",{centerId});return ok(await service.listSlots(centerId,onLocalDate));}
    if(method==="POST"){const centerId=id<"center">(body.centerId);await centers.requireActiveCenter(centerId);await authorize(access,principal,"toppi.enrollment.manage",{centerId});const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});return created(await service.createSlot(context,{...replay,actorUserId:principal.userId,centerId,displayName:requiredString(body.displayName),weekdayIso:integer(body.weekdayIso,1),startsLocal:requiredString(body.startsLocal),endsLocal:requiredString(body.endsLocal),capacity:integer(body.capacity,1)},onLocalDate));}
  }
  if(method==="GET"&&parsed.path==="toppi/enrollments"){
    const centerId=id<"center">(value(body,parsed.query,"centerId"));await centers.requireActiveCenter(centerId);await authorize(access,principal,"toppi.enrollment.view",{centerId});return ok(await service.listEnrollments(centerId,onLocalDate,effectiveAt));
  }
  if(method==="GET"&&parsed.path==="toppi/renewals"){
    const centerId=id<"center">(value(body,parsed.query,"centerId"));await centers.requireActiveCenter(centerId);await authorize(access,principal,"toppi.enrollment.view",{centerId});return ok(await service.listRenewals(centerId,onLocalDate,effectiveAt));
  }
  if(method==="POST"&&parsed.path==="toppi/enrollments"){
    const centerId=id<"center">(body.centerId);await centers.requireActiveCenter(centerId);await authorize(access,principal,"toppi.enrollment.manage",{centerId});const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body}),placement=body.deliverySlotId===undefined?null:{deliverySlotId:id<"toppi_delivery_slot">(body.deliverySlotId),effectiveFromLocalDate:requiredString(body.effectiveFromLocalDate)},commercialReference=nullableOptionalString(body.commercialReference);return created(await service.createEnrollment(context,{...replay,actorUserId:principal.userId,studentProfileId:id<"student_profile">(body.studentProfileId),centerId,program:parseToppiProgram(body.program),level:parseToppiLevel(body.level),...(commercialReference===undefined?{}:{commercialReference}),placement},onLocalDate));
  }

  const detail=/^toppi\/enrollments\/([0-9a-f-]{36})$/.exec(parsed.path);
  if(method==="GET"&&detail){const enrollmentId=id<"toppi_enrollment">(detail[1]),current=await requiredEnrollment(repository,enrollmentId,onLocalDate);await authorize(access,principal,"toppi.enrollment.view",{centerId:current.centerId});return ok(await service.getEnrollment(enrollmentId,onLocalDate,effectiveAt));}
  const command=/^toppi\/enrollments\/([0-9a-f-]{36})\/(activate|placement|transfer|renewal)$/.exec(parsed.path);
  if(method==="POST"&&command){
    const enrollmentId=id<"toppi_enrollment">(command[1]),current=await requiredEnrollment(repository,enrollmentId,onLocalDate);await authorize(access,principal,"toppi.enrollment.manage",{centerId:current.centerId});const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});
    if(command[2]==="activate")return ok(await service.activateEnrollment(context,{...replay,actorUserId:principal.userId,enrollmentId,expectedRevision:integer(body.expectedRevision,1),serviceStartsOnLocalDate:requiredString(body.serviceStartsOnLocalDate)},onLocalDate));
    if(command[2]==="placement")return created(await service.placeEnrollment(context,{...replay,actorUserId:principal.userId,enrollmentId,enrollmentExpectedRevision:integer(body.enrollmentExpectedRevision,1),deliverySlotId:id<"toppi_delivery_slot">(body.deliverySlotId),effectiveFromLocalDate:requiredString(body.effectiveFromLocalDate)},onLocalDate));
    if(command[2]==="transfer")return ok(await service.transferPlacement(context,{...replay,actorUserId:principal.userId,enrollmentId,sourcePlacementId:id<"toppi_enrollment_placement">(body.sourcePlacementId),sourceExpectedRevision:integer(body.sourceExpectedRevision,1),destinationSlotId:id<"toppi_delivery_slot">(body.destinationSlotId),transferLocalDate:requiredString(body.transferLocalDate),reason:requiredString(body.reason)},onLocalDate));
    const commercialReference=nullableOptionalString(body.commercialReference);return created(await service.prepareRenewal(context,{...replay,actorUserId:principal.userId,predecessorEnrollmentId:enrollmentId,predecessorExpectedRevision:integer(body.predecessorExpectedRevision,1),...(commercialReference===undefined?{}:{commercialReference})},onLocalDate));
  }
  return null;
}

async function authorize(access:AccessService,principal:AccessPrincipal,permission:"toppi.enrollment.view"|"toppi.enrollment.manage",resource:AccessResourceContext){await access.authorizeSurface(principal,"BO",resource);try{await access.authorize(principal,permission,resource);}catch(cause){if(cause instanceof DomainError&&cause.code===ErrorCode.AccessPermissionDenied)throw new DomainError({code:ErrorCode.ToppiForbidden,message:"Toppi access is forbidden for this Center",category:"forbidden",httpStatus:403,cause});throw cause;}}
async function requiredEnrollment(repository:D1ToppiEnrollmentRepository,idValue:ToppiEnrollmentId,onLocalDate:string){const value=await repository.getEnrollment(idValue,onLocalDate);if(!value)throw new DomainError({code:ErrorCode.NotFound,message:"Toppi Enrollment was not found",category:"not_found",httpStatus:404});return value;}
function parsePath(value:string):{path:string;query:URLSearchParams}{const normalized=value.replace(/^\/+/,""),index=normalized.indexOf("?");return index<0?{path:normalized.replace(/\/+$/,""),query:new URLSearchParams()}:{path:normalized.slice(0,index).replace(/\/+$/,""),query:new URLSearchParams(normalized.slice(index+1))};}
function value(body:Record<string,unknown>,query:URLSearchParams,key:string):unknown{return body[key]??query.get(key)??undefined;}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function requiredString(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function optionalString(value:unknown):string|undefined{return value===undefined||value===null?undefined:requiredString(value);}
function nullableOptionalString(value:unknown):string|null|undefined{if(value===undefined)return undefined;if(value===null)return null;return requiredString(value);}
function integer(value:unknown,min:number):number{if(!Number.isSafeInteger(value)||Number(value)<min)invalid("Integer field is invalid");return Number(value);}
function id<T extends string>(value:unknown):CanonicalId<T>{try{return parseCanonicalId<T>(requiredString(value));}catch{invalid("Canonical ID is invalid");}}
function ok(data:unknown):Result{return{status:200,body:{data}};}function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
