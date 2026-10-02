import type {RequestContext} from "../../app/request-context";
import {StaffPinoriaIdentityService} from "../../app/staff-pinoria-identity-service";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PersonIdentityService} from "../../modules/identity/application/person-identity-service";
import {PinoriaOnboardingService} from "../../modules/pinoria/application/pinoria-onboarding-service";
import {PinoriaSelfService} from "../../modules/pinoria/application/pinoria-self-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";

type Result={status:number;body:{data:unknown}};

export async function dispatchPinoriaOnboardingTransport(
  env:Env,
  context:RequestContext,
  access:AccessService,
  principal:AccessPrincipal,
  request:BoAccessRequest,
):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");
  if(!path.startsWith("pinoria/onboarding"))return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),service=new PinoriaOnboardingService(env.DB);

  if(path==="pinoria/onboarding/sets"&&method==="GET"){
    await authorize(access,principal,null);
    return ok(await service.starterSets());
  }
  const set=/^pinoria\/onboarding\/sets\/([0-9a-f-]{36})$/.exec(path);
  if(set&&method==="PUT"){
    await authorize(access,principal,null);
    if(typeof body.enabled!=="boolean")invalid("enabled must be boolean");
    return ok(await service.setStarterBinding(context,{setId:id<"pinoria_ward_set">(set[1]),enabled:body.enabled,updatedByUserId:principal.userId}));
  }

  const recipient=/^pinoria\/onboarding\/(students|staff)\/([0-9a-f-]{36})(?:\/(grant))?$/.exec(path);
  if(!recipient)return null;
  const centerId=optionalCenter(body.centerId??request.resource?.centerId);
  await authorize(access,principal,centerId);
  const selfId=recipient[1]==="students"
    ?await studentSelf(env.DB,context,id<"student_profile">(recipient[2]))
    :await staffSelf(env.DB,context,id<"staff_member">(recipient[2]));
  if(!recipient[3]&&method==="GET")return ok(await service.grantStatus(selfId));
  if(recipient[3]==="grant"&&method==="POST")return created(await service.grant(context,{pinoriaSelfId:selfId,grantedByUserId:principal.userId}));
  if(recipient[3]==="grant"&&method==="DELETE")return ok(await service.revokeGrant(context,{pinoriaSelfId:selfId,revokedByUserId:principal.userId}));
  invalid("Unsupported onboarding management method");
}

async function studentSelf(db:D1Database,context:RequestContext,studentProfileId:CanonicalId<"student_profile">){
  const person=await new PersonIdentityService(db).ensureForStudent(context,studentProfileId);
  return (await new PinoriaSelfService(db).ensureForPerson(context,person.id)).id;
}
async function staffSelf(db:D1Database,context:RequestContext,staffMemberId:CanonicalId<"staff_member">){
  return (await new StaffPinoriaIdentityService(db).resolveOrCreate(context,staffMemberId)).pinoriaSelfId;
}
async function authorize(access:AccessService,principal:AccessPrincipal,centerId:CanonicalId<"center">|null){
  await access.authorizeSurface(principal,"BO",centerId?{centerId}:{});
  await access.authorize(principal,"pinoria.onboarding.manage",centerId?{centerId}:{});
}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function optionalCenter(value:unknown):CanonicalId<"center">|null{if(value===undefined||value===null||value==="")return null;if(typeof value!=="string")invalid("centerId is invalid");return id<"center">(value);}
function id<T extends string>(value:unknown):CanonicalId<T>{if(typeof value!=="string")invalid("Canonical ID is required");try{return parseCanonicalId<T>(value);}catch{invalid("Canonical ID is invalid");}}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
