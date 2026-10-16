import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PINORIA_WARDROBE_SLOTS,PinoriaWardrobeService,type PinoriaWardrobeSlot} from "../../modules/pinoria/application/pinoria-wardrobe-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import {commandReplayEvidence} from "../command-replay-evidence";
import type {BoAccessRequest} from "./bo-transport";

type Result={status:number;body:{data:unknown}};
type Permission="pinoria.ward.learner.view"|"pinoria.ward.learner.manage"|"pinoria.ward.learner.grant";

export async function dispatchPinoriaWardLearnerTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");if(!path.startsWith("pinoria/ward/learners"))return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),service=new PinoriaWardrobeService(env.DB);
  if(path==="pinoria/ward/learners"&&method==="GET"){await authorize(access,principal,"pinoria.ward.learner.view");return ok(await service.learners());}
  const detail=/^pinoria\/ward\/learners\/([0-9a-f-]{36})$/.exec(path);
  if(detail&&method==="GET"){await authorize(access,principal,"pinoria.ward.learner.view");const studentProfileId=id<"student_profile">(detail[1]);return ok({inventory:await service.inventory(studentProfileId),render:await service.renderProjection(studentProfileId)});}
  const accessories=/^pinoria\/ward\/learners\/([0-9a-f-]{36})\/accessories$/.exec(path);
  if(accessories&&method==="GET"){await authorize(access,principal,"pinoria.ward.learner.view");return ok(await service.accessoryLoadout(id<"student_profile">(accessories[1])));}
  if(accessories&&method==="PUT"){
    await authorize(access,principal,"pinoria.ward.learner.manage");
    const studentProfileId=id<"student_profile">(accessories[1]);
    const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    if(!Array.isArray(body.slots)||body.slots.length!==8)invalid("Exactly eight accessory slots are required");
    const selected=body.slots.map(value=>value===null?null:id<"pinoria_wearable_variant">(value));
    return ok(await service.applyAccessories(context,{...evidence,studentProfileId,expectedVersion:nonNegative(body.expectedVersion),slots:selected,appliedByUserId:principal.userId}));
  }
  const grant=/^pinoria\/ward\/learners\/([0-9a-f-]{36})\/grants$/.exec(path);
  if(grant&&method==="POST"){
    await authorize(access,principal,"pinoria.ward.learner.grant");const studentProfileId=id<"student_profile">(grant[1]);
    const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    return created(await service.grant(context,{...evidence,studentProfileId,variantId:id<"pinoria_wearable_variant">(body.variantId),provenance:"STAFF_GRANT",sourceReference:string(body.sourceReference),grantedByUserId:principal.userId,grantPolicy:"CATALOG_ACTIVE"}));
  }
  const revoke=/^pinoria\/ward\/learners\/([0-9a-f-]{36})\/revocations$/.exec(path);
  if(revoke&&method==="POST"){
    await authorize(access,principal,"pinoria.ward.learner.grant");const studentProfileId=id<"student_profile">(revoke[1]);
    const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    return ok(await service.revoke(context,{...evidence,studentProfileId,variantId:id<"pinoria_wearable_variant">(body.variantId),reason:string(body.reason),revokedByUserId:principal.userId}));
  }
  const loadout=/^pinoria\/ward\/learners\/([0-9a-f-]{36})\/loadout$/.exec(path);
  if(loadout&&method==="PUT"){
    await authorize(access,principal,"pinoria.ward.learner.manage");const studentProfileId=id<"student_profile">(loadout[1]);
    const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    return ok(await service.apply(context,{...evidence,studentProfileId,expectedVersion:nonNegative(body.expectedVersion),slots:slots(body.slots),appliedByUserId:principal.userId}));
  }
  return null;
}
async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission){await access.authorizeSurfaceEntry(principal,"BO");await access.authorize(principal,permission,{});}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown){if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function nonNegative(value:unknown){if(!Number.isSafeInteger(value)||Number(value)<0)invalid("Non-negative integer is required");return Number(value);}
function id<T extends string>(value:unknown):CanonicalId<T>{try{return parseCanonicalId<T>(string(value));}catch{invalid("Canonical ID is invalid");}}
function slots(value:unknown):Record<PinoriaWardrobeSlot,CanonicalId<"pinoria_wearable_variant">|null>{const body=objectBody(value),keys=Object.keys(body).sort(),expected=[...PINORIA_WARDROBE_SLOTS].sort();if(keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))invalid("Loadout must contain all eight canonical slots");return Object.fromEntries(PINORIA_WARDROBE_SLOTS.map(slot=>[slot,body[slot]==null?null:id<"pinoria_wearable_variant">(body[slot])])) as Record<PinoriaWardrobeSlot,CanonicalId<"pinoria_wearable_variant">|null>;}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
