/** PAP-2444 / PAP-2004 / PAP-220 — receipt-bound Founder finalization for selected-Center Staff intake. */
import type { FounderActorContext, RequestContext } from "../../app/request-context";
import { StaffRegistrationService } from "../../app/staff-registration-service";
import type { StaffAccessAssignmentInput } from "../../modules/access-control/application/staff-access-provisioning";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import type { FounderRequest } from "../founder/founder-transport";

const ROOT="workforce/staff-registration-finalizations";
type RegistrationEnv=Env & { STAFF_REGISTRATION_PII_KEY?:string };

export async function dispatchFounderStaffRegistrationFinalization(
  env:RegistrationEnv,request:FounderRequest,actor:FounderActorContext,context:RequestContext,
):Promise<{status:number;body:{data:unknown}}|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");
  if(path!==ROOT&&!path.startsWith(ROOT+"/")) return null;
  const method=request.method.toUpperCase();
  if(actor.actorType!=="founder"||!isCanonicalId(actor.subject)) throw denied();
  const user=await env.DB.prepare("SELECT staff_member_id FROM access_users WHERE id=? LIMIT 1")
    .bind(actor.subject).first<{staff_member_id:string|null}>();
  if(!user||(user.staff_member_id!==null&&!isCanonicalId(user.staff_member_id))) throw denied();
  const principal:AccessPrincipal={
    userId:parseCanonicalId<"access_user">(actor.subject),
    staffMemberId:user.staff_member_id?parseCanonicalId<"staff_member">(user.staff_member_id):null,
    email:actor.email??"",externalSubject:actor.subject,externalProvider:"support",
  };
  const service=new StaffRegistrationService(env.DB,env.STAFF_PASSWORD_PEPPER,env.STAFF_REGISTRATION_PII_KEY,env.STAFF_DOCUMENTS);
  if(path===ROOT){
    if(method!=="GET") throw methodDenied();
    noGetBody(request);
    return {status:200,body:{data:await service.listFounderFinalizations(principal)}};
  }
  const detail=/^workforce\/staff-registration-finalizations\/([0-9a-f-]{36})$/.exec(path);
  if(detail){
    if(method!=="GET") throw methodDenied();
    noGetBody(request);
    return {status:200,body:{data:await service.getFounderFinalizationDossier(context,principal,
      parseCanonicalId<"workforce_staff_registration_request">(detail[1]!))}};
  }
  const roles=/^workforce\/staff-registration-finalizations\/([0-9a-f-]{36})\/eligible-roles$/.exec(path);
  if(roles){
    if(method!=="GET") throw methodDenied();
    noGetBody(request);
    return {status:200,body:{data:await service.listFounderFinalizationRoles(principal,
      parseCanonicalId<"workforce_staff_registration_request">(roles[1]!))}};
  }
  const finalize=/^workforce\/staff-registration-finalizations\/([0-9a-f-]{36})\/(finalize|receipt)$/.exec(path);
  if(finalize){
    if(method!=="POST") throw methodDenied();
    const idempotencyKey=request.idempotencyKey?.trim();
    if(!idempotencyKey) throw invalid("Idempotency-Key is required");
    const body=object(request.body);
    exactKeys(body,["expectedVersion","assignments"]);
    if(typeof body.expectedVersion!=="number"||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1)
      throw invalid("Expected review version is required");
    if(finalize[2]==="receipt") return {status:200,body:{data:await service.readFounderFinalizationReceipt(principal,
      parseCanonicalId<"workforce_staff_registration_request">(finalize[1]!),
      {expectedVersion:body.expectedVersion,idempotencyKey,assignments:assignments(body.assignments)})}};
    return {status:201,body:{data:await service.finalizeFromCenterReview(context,principal,
      parseCanonicalId<"workforce_staff_registration_request">(finalize[1]!),
      {expectedVersion:body.expectedVersion,idempotencyKey,assignments:assignments(body.assignments)})}};
  }
  throw invalid("Invalid Staff registration finalization path");
}

function assignments(value:unknown):StaffAccessAssignmentInput[]{
  if(!Array.isArray(value)||value.length!==1) throw invalid("Exactly one explicit Center Staff role assignment is required");
  return value.map((raw)=>{
    const item=object(raw);
    const allowed=["roleId","scopeType","scopeId","effectiveFrom","effectiveUntil"];
    if(Object.keys(item).some(key=>!allowed.includes(key))
      ||!Object.hasOwn(item,"roleId")||!Object.hasOwn(item,"scopeType")||!Object.hasOwn(item,"scopeId"))
      throw invalid("Staff role assignment fields are invalid");
    if(item.scopeType!=="CENTER") throw invalid("Founder finalization requires the receipt's selected Center scope");
    if(typeof item.scopeId!=="string"||!isCanonicalId(item.scopeId)) throw invalid("Canonical Center scope is required");
    if(item.effectiveFrom!==undefined&&typeof item.effectiveFrom!=="string") throw invalid("effectiveFrom is invalid");
    if(item.effectiveUntil!==undefined&&item.effectiveUntil!==null&&typeof item.effectiveUntil!=="string") throw invalid("effectiveUntil is invalid");
    return {
      roleId:parseCanonicalId<"access_role">(requiredString(item.roleId)),
      scopeType:"CENTER",
      scopeId:parseCanonicalId<"center">(item.scopeId),
      ...(item.effectiveFrom===undefined?{}:{effectiveFrom:item.effectiveFrom}),
      ...(item.effectiveUntil===undefined?{}:{effectiveUntil:item.effectiveUntil}),
    };
  });
}
function noGetBody(request:FounderRequest):void{
  if(request.body!==undefined||request.idempotencyKey!==undefined) throw invalid("GET cannot include a body or idempotency key");
}
function exactKeys(value:Record<string,unknown>,keys:string[]):void{
  if(Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key))) throw invalid("Command fields are invalid");
}
function object(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=="object"||Array.isArray(value)) throw invalid("Command body is invalid");
  return value as Record<string,unknown>;
}
function requiredString(value:unknown):string{
  if(typeof value!=="string"||!value.trim()) throw invalid("Required string is invalid");
  return value.trim();
}
function invalid(message:string):DomainError{
  return new DomainError({code:ErrorCode.InvalidInput,message,httpStatus:400,category:"validation"});
}
function denied():DomainError{
  return new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Founder HO required",httpStatus:403,category:"forbidden"});
}
function methodDenied():DomainError{
  return new DomainError({code:ErrorCode.MethodNotAllowed,message:"Staff finalization method denied",httpStatus:405,category:"validation"});
}
