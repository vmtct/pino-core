import {readSubscriptionUnitWriteMode} from "../../modules/membership/application/subscription-unit-runtime-mode";
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,AccessResourceContext} from "../../modules/access-control/domain/types";
import {SpecialtyFoundationService} from "../../modules/membership/application/specialty-foundation-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import {commandReplayEvidence} from "../command-replay-evidence";
import type {BoAccessRequest} from "./bo-transport";

export interface SpecialtyDispatchResult{status:number;body:{data:unknown}}

export async function dispatchSpecialtyFoundationTransport(
  env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,
):Promise<SpecialtyDispatchResult|null>{
  const method=request.method.toUpperCase(),path=request.path.replace(/^\/+|\/+$/g,"");
  if(!path.startsWith("specialty/"))return null;
  const body=objectBody(request.body),service=new SpecialtyFoundationService(env.DB,undefined,await readSubscriptionUnitWriteMode(env.DB,context.environment));

  if(method==="GET"&&path==="specialty/catalog"){
    const pathProgramId=body.pathProgramId===undefined?undefined:id<"path_program">(body.pathProgramId);
    await authorizeSpecialty(access,principal,"catalog.learning.view",pathProgramId?{pathId:pathProgramId}:{});
    return ok(await service.catalog(pathProgramId));
  }

  const studentMatch=/^specialty\/students\/([0-9a-f-]{36})$/.exec(path);
  if(method==="GET"&&studentMatch){
    await authorizeSpecialty(access,principal,"bo.operations.view",{});
    return ok(await service.studentSummary(id<"student_profile">(studentMatch[1]!)));
  }  if(method==="POST"&&path==="specialty/offers"){
    const moduleId=id<"specialty_module">(body.specialtyModuleId),pathId=await modulePath(env.DB,moduleId);
    await authorizeSpecialty(access,principal,"catalog.learning.manage",{pathId});
    return created(await service.createOffer(context,{
      specialtyModuleId:moduleId,offerCode:requiredString(body.offerCode),offerMode:requiredString(body.offerMode),
      listPriceMinor:integer(body.listPriceMinor,0),currency:requiredString(body.currency),
      nominalUnits:integer(body.nominalUnits,0),metadata:metadata(body.metadata),createdByUserId:principal.userId,
    }));
  }

  const offerMatch=/^specialty\/offers\/([0-9a-f-]{36})$/.exec(path);
  if(method==="PATCH"&&offerMatch){
    const offerId=id<"specialty_offer">(offerMatch[1]!),pathId=await offerPath(env.DB,offerId);
    await authorizeSpecialty(access,principal,"catalog.learning.manage",{pathId});
    return ok(await service.updateOffer(context,offerId,{
      listPriceMinor:integer(body.listPriceMinor,0),currency:requiredString(body.currency),
      nominalUnits:integer(body.nominalUnits,0),enabled:boolean(body.enabled),metadata:metadata(body.metadata),
      expectedVersion:integer(body.expectedVersion,1),updatedByUserId:principal.userId,
    }));
  }

  if(method==="POST"&&path==="specialty/relics"){
    await authorizeSpecialty(access,principal,"catalog.learning.manage",{});
    return created(await service.createRelic(context,{
      relicKey:requiredString(body.relicKey),displayName:requiredString(body.displayName),
      metadata:metadata(body.metadata),createdByUserId:principal.userId,
    }));
  }  if(method==="POST"&&path==="specialty/rewards"){
    const moduleId=id<"specialty_module">(body.specialtyModuleId),pathId=await modulePath(env.DB,moduleId);
    await authorizeSpecialty(access,principal,"catalog.learning.manage",{pathId});
    return created(await service.createRewardDefinition(context,{
      specialtyModuleId:moduleId,rewardCode:requiredString(body.rewardCode),rewardKind:rewardKind(body.rewardKind),
      displayName:requiredString(body.displayName),pinoriaRelicId:nullableId<"pinoria_relic">(body.pinoriaRelicId),
      metadata:metadata(body.metadata),createdByUserId:principal.userId,
    }));
  }

  if(method==="POST"&&path==="specialty/purchases/evaluate"){
    const offerId=id<"specialty_offer">(body.offerId),pathId=await offerPath(env.DB,offerId);
    await authorizeSpecialty(access,principal,"billing.manage",{pathId});
    return ok(await service.evaluatePurchase({
      studentProfileId:id<"student_profile">(body.studentProfileId),offerId,
      sourceSubscriptionId:nullableId<"subscription">(body.sourceSubscriptionId),
      centerId:nullableId<"center">(body.centerId),effectiveAt:requiredString(body.effectiveAt),
    }));
  }

  if(method==="POST"&&path==="specialty/purchases"){
    const offerId=id<"specialty_offer">(body.offerId),pathId=await offerPath(env.DB,offerId);
    await authorizeSpecialty(access,principal,"billing.manage",{pathId});
    const replay=await commandReplayEvidence({method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body});
    return created(await service.purchase(context,{
      ...replay,payerParentUserId:id<"parent_user">(body.payerParentUserId),
      studentProfileId:id<"student_profile">(body.studentProfileId),offerId,
      sourceSubscriptionId:nullableId<"subscription">(body.sourceSubscriptionId),
      centerId:nullableId<"center">(body.centerId),effectiveAt:requiredString(body.effectiveAt),
      itemDiscountMinor:body.itemDiscountMinor===undefined?0:integer(body.itemDiscountMinor,0),
      billDiscountMinor:body.billDiscountMinor===undefined?0:integer(body.billDiscountMinor,0),
      dueOn:nullableString(body.dueOn),campaignReference:nullableString(body.campaignReference),
      purchasedByUserId:principal.userId,
    }));
  }  const claimMatch=/^specialty\/allocations\/([0-9a-f-]{36})\/claims$/.exec(path);
  if(method==="POST"&&claimMatch){
    const allocationId=id<"specialty_allocation">(claimMatch[1]!),pathId=await allocationPath(env.DB,allocationId);
    await authorizeSpecialty(access,principal,"billing.manage",{pathId});
    const replay=await commandReplayEvidence({method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body});
    return created(await service.claim(context,allocationId,{
      ...replay,sessionId:id<"session">(body.sessionId),centerId:nullableId<"center">(body.centerId),
      effectiveAt:requiredString(body.effectiveAt),claimedByUserId:principal.userId,
    }));
  }

  const completeMatch=/^specialty\/allocations\/([0-9a-f-]{36})\/complete$/.exec(path);
  if(method==="POST"&&completeMatch){
    const allocationId=id<"specialty_allocation">(completeMatch[1]!),pathId=await allocationPath(env.DB,allocationId);
    await authorizeSpecialty(access,principal,"billing.manage",{pathId});
    const replay=await commandReplayEvidence({method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body});
    return ok(await service.complete(context,allocationId,{
      ...replay,centerId:nullableId<"center">(body.centerId),effectiveAt:requiredString(body.effectiveAt),
      evidence:metadata(body.evidence),completedByUserId:principal.userId,
    }));
  }

  const fulfillMatch=/^specialty\/physical-rewards\/([0-9a-f-]{36})\/fulfill$/.exec(path);
  if(method==="POST"&&fulfillMatch){
    const rewardGrantId=id<"specialty_physical_reward_grant">(fulfillMatch[1]!),pathId=await physicalRewardPath(env.DB,rewardGrantId);
    await authorizeSpecialty(access,principal,"billing.manage",{pathId});
    return ok(await service.fulfillPhysicalReward(context,rewardGrantId,{fulfilledByUserId:principal.userId}));
  }

  notFound();
}async function authorizeSpecialty(access:AccessService,principal:AccessPrincipal,permission:string,resource:AccessResourceContext):Promise<void>{
  await access.authorizeSurface(principal,"BO",resource);
  await access.authorize(principal,permission,resource);
}
async function modulePath(db:D1Database,moduleId:CanonicalId<"specialty_module">):Promise<CanonicalId<"path_program">>{
  const row=await db.prepare("SELECT f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=?").bind(moduleId).first<{path_program_id:string}>();
  if(!row)notFound();return parseCanonicalId<"path_program">(row.path_program_id);
}
async function offerPath(db:D1Database,offerId:CanonicalId<"specialty_offer">){const row=await db.prepare("SELECT specialty_module_id FROM specialty_offers WHERE id=?").bind(offerId).first<{specialty_module_id:string}>();if(!row)notFound();return modulePath(db,parseCanonicalId<"specialty_module">(row.specialty_module_id));}
async function allocationPath(db:D1Database,allocationId:CanonicalId<"specialty_allocation">){const row=await db.prepare("SELECT specialty_module_id FROM specialty_allocations WHERE id=?").bind(allocationId).first<{specialty_module_id:string}>();if(!row)notFound();return modulePath(db,parseCanonicalId<"specialty_module">(row.specialty_module_id));}
async function physicalRewardPath(db:D1Database,rewardId:CanonicalId<"specialty_physical_reward_grant">){const row=await db.prepare("SELECT a.specialty_module_id FROM specialty_physical_reward_grants g JOIN specialty_completions c ON c.id=g.specialty_completion_id JOIN specialty_allocations a ON a.id=c.specialty_allocation_id WHERE g.id=?").bind(rewardId).first<{specialty_module_id:string}>();if(!row)notFound();return modulePath(db,parseCanonicalId<"specialty_module">(row.specialty_module_id));}
function ok(data:unknown):SpecialtyDispatchResult{return{status:200,body:{data}};}
function created(data:unknown):SpecialtyDispatchResult{return{status:201,body:{data}};}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Specialty request body must be an object");return value as Record<string,unknown>;}
function requiredString(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required Specialty string is missing");return value.trim();}
function nullableString(value:unknown):string|null{if(value===undefined||value===null)return null;return requiredString(value);}
function integer(value:unknown,min:number):number{if(!Number.isSafeInteger(value)||Number(value)<min)invalid("Specialty integer is invalid");return Number(value);}
function boolean(value:unknown):boolean{if(typeof value!=="boolean")invalid("Specialty boolean is invalid");return value;}
function id<T extends string>(value:unknown):CanonicalId<T>{return parseCanonicalId<T>(requiredString(value));}
function nullableId<T extends string>(value:unknown):CanonicalId<T>|null{if(value===undefined||value===null||value==="")return null;return id<T>(value);}
function rewardKind(value:unknown):"PHYSICAL"|"PINORIA_RELIC"{if(value!=="PHYSICAL"&&value!=="PINORIA_RELIC")invalid("Specialty reward kind is invalid");return value;}
function metadata(value:unknown):Record<string,unknown>{if(value===undefined||value===null)return{};if(typeof value!=="object"||Array.isArray(value))invalid("Specialty metadata must be an object");return value as Record<string,unknown>;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"Specialty BO operation was not found",category:"not_found",httpStatus:404});}