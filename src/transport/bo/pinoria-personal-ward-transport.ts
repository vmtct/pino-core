import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PINORIA_RELIC_SLOTS,PinoriaPersonalWardService,type PinoriaRelicSlot} from "../../modules/pinoria/application/pinoria-personal-ward-service";
import {PINORIA_WARDROBE_SLOTS,type PinoriaWardrobeSlot} from "../../modules/pinoria/application/pinoria-wardrobe-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import {commandReplayEvidence} from "../command-replay-evidence";
import type {BoAccessRequest} from "./bo-transport";

type Result={status:number;body:{data:unknown}};
type Permission="pinoria.ward.subject.view"|"pinoria.ward.subject.equip"|"pinoria.ward.subject.unequip"|"pinoria.ward.subject.grant"|"pinoria.ward.subject.revoke";
type Kind="VARIANT"|"RELIC";

export async function dispatchPinoriaPersonalWardTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");if(!path.startsWith("pinoria/ward/subjects"))return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),service=new PinoriaPersonalWardService(env.DB);
  if(path==="pinoria/ward/subjects"&&method==="GET"){
    await authorize(access,principal,"pinoria.ward.subject.view");
    const [subjects,entitlement]=await Promise.all([service.subjects(),access.getEntitlementProjection(principal,{})]);
    const keys=new Set(entitlement.permissionKeys);
    return ok({...subjects,capabilities:{view:keys.has("pinoria.ward.subject.view"),equip:keys.has("pinoria.ward.subject.equip"),unequip:keys.has("pinoria.ward.subject.unequip"),grant:keys.has("pinoria.ward.subject.grant"),revoke:keys.has("pinoria.ward.subject.revoke")}});
  }
  if(path==="pinoria/ward/subjects/catalog"&&method==="GET"){await authorize(access,principal,"pinoria.ward.subject.view");return ok(await service.catalog());}
  const detail=/^pinoria\/ward\/subjects\/([0-9a-f-]{36})$/.exec(path);
  if(detail&&method==="GET"){await authorize(access,principal,"pinoria.ward.subject.view");return ok(await service.detail(id<"pinoria_self">(detail[1])));}
  const grant=/^pinoria\/ward\/subjects\/([0-9a-f-]{36})\/grants$/.exec(path);
  if(grant&&method==="POST"){
    await authorize(access,principal,"pinoria.ward.subject.grant");const pinoriaSelfId=id<"pinoria_self">(grant[1]),kind=itemKind(body.kind),itemId=itemIdFor(kind,body.itemId);
    const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    return created(await service.grant(context,{...evidence,pinoriaSelfId,kind,itemId,sourceReference:string(body.sourceReference),actorUserId:principal.userId}));
  }
  const revoke=/^pinoria\/ward\/subjects\/([0-9a-f-]{36})\/revocations$/.exec(path);
  if(revoke&&method==="POST"){
    await authorize(access,principal,"pinoria.ward.subject.revoke");const pinoriaSelfId=id<"pinoria_self">(revoke[1]),kind=itemKind(body.kind),itemId=itemIdFor(kind,body.itemId);
    const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    return ok(await service.revoke(context,{...evidence,pinoriaSelfId,kind,itemId,reason:string(body.reason),actorUserId:principal.userId}));
  }
  const setup=/^pinoria\/ward\/subjects\/([0-9a-f-]{36})\/setup$/.exec(path);
  if(setup&&method==="PUT"){
    const pinoriaSelfId=id<"pinoria_self">(setup[1]),characterSlots=characterSlotBody(body.characterSlots),relicSlots=relicSlotBody(body.relicSlots),expectedCharacterVersion=nonNegative(body.expectedCharacterVersion),expectedRelicVersion=nonNegative(body.expectedRelicVersion),detailState=await service.detail(pinoriaSelfId);
    if(!detailState.character)conflict("Run Pinoria onboarding before editing this Personal Ward setup");
    if(detailState.character.loadout.version!==expectedCharacterVersion||detailState.character.relicLoadout.version!==expectedRelicVersion)stale();
    const beforeCharacter=detailState.character.loadout.slots,beforeRelic=detailState.character.relicLoadout.slots;
    const changedCharacter=PINORIA_WARDROBE_SLOTS.filter(slot=>beforeCharacter[slot]!==characterSlots[slot]);
    const changedRelic=PINORIA_RELIC_SLOTS.filter(slot=>beforeRelic[slot]!==relicSlots[slot]);
    if(!changedCharacter.length&&!changedRelic.length)invalid("Personal Ward setup has no changes");
    const needsUnequip=changedCharacter.some(slot=>beforeCharacter[slot]!==null)||changedRelic.some(slot=>beforeRelic[slot]!==null);
    const needsEquip=changedCharacter.some(slot=>characterSlots[slot]!==null)||changedRelic.some(slot=>relicSlots[slot]!==null);
    await access.authorizeSurfaceEntry(principal,"BO");if(needsUnequip)await access.authorize(principal,"pinoria.ward.subject.unequip",{});if(needsEquip)await access.authorize(principal,"pinoria.ward.subject.equip",{});
    const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    return ok(await service.applySetup(context,{...evidence,pinoriaSelfId,expectedCharacterVersion,characterSlots,expectedRelicVersion,relicSlots,actorUserId:principal.userId}));
  }
  return null;
}

async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission){await access.authorizeSurfaceEntry(principal,"BO");await access.authorize(principal,permission,{});}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown){if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function nonNegative(value:unknown){if(!Number.isSafeInteger(value)||Number(value)<0)invalid("Non-negative integer is required");return Number(value);}
function id<T extends string>(value:unknown):CanonicalId<T>{try{return parseCanonicalId<T>(string(value));}catch{invalid("Canonical ID is invalid");}}
function itemKind(value:unknown):Kind{if(value!=="VARIANT"&&value!=="RELIC")invalid("Ward item kind is invalid");return value;}
function itemIdFor(kind:Kind,value:unknown){return kind==="VARIANT"?id<"pinoria_wearable_variant">(value):id<"pinoria_relic">(value);}
function characterSlotBody(value:unknown):Record<PinoriaWardrobeSlot,CanonicalId<"pinoria_wearable_variant">|null>{const body=objectBody(value),keys=Object.keys(body).sort(),expected=[...PINORIA_WARDROBE_SLOTS].sort();if(keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))invalid("Character setup must contain all eight canonical slots");return Object.fromEntries(PINORIA_WARDROBE_SLOTS.map(slot=>[slot,body[slot]==null?null:id<"pinoria_wearable_variant">(body[slot])])) as Record<PinoriaWardrobeSlot,CanonicalId<"pinoria_wearable_variant">|null>;}
function relicSlotBody(value:unknown):Record<PinoriaRelicSlot,CanonicalId<"pinoria_relic">|null>{const body=objectBody(value),keys=Object.keys(body).sort(),expected=[...PINORIA_RELIC_SLOTS].sort();if(keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))invalid("Relic setup must contain all eight canonical slots");return Object.fromEntries(PINORIA_RELIC_SLOTS.map(slot=>[slot,body[slot]==null?null:id<"pinoria_relic">(body[slot])])) as Record<PinoriaRelicSlot,CanonicalId<"pinoria_relic">|null>;}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.PinoriaWardrobeCharacterRequired,message,category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeStaleVersion,message:"Personal Ward setup changed before authorization could be evaluated",category:"conflict",httpStatus:409});}
