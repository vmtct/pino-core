import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {PolicyDefinition} from "../../policy-center/domain/policy";

export type SpecialtyOfferId=CanonicalId<"specialty_offer">;
export type SpecialtyPurchaseId=CanonicalId<"specialty_purchase">;
export type SpecialtyAllocationId=CanonicalId<"specialty_allocation">;
export type SpecialtyUnitClaimId=CanonicalId<"specialty_unit_claim">;
export type SpecialtyCompletionId=CanonicalId<"specialty_completion">;
export type SpecialtyRewardDefinitionId=CanonicalId<"specialty_reward_definition">;
export type PinoriaRelicId=CanonicalId<"pinoria_relic">;
export type SpecialtyPhysicalRewardGrantId=CanonicalId<"specialty_physical_reward_grant">;

export interface SpecialtyOffer{
  id:SpecialtyOfferId;
  specialtyModuleId:CanonicalId<"specialty_module">;
  offerCode:string;
  offerMode:string;
  listPriceMinor:number;
  currency:string;
  nominalUnits:number;
  enabled:boolean;
  metadata:Record<string,unknown>;
  createdAt:string;
  updatedAt:string;
  version:number;
}export interface SpecialtyPurchasePolicy{
  allowPurchase:boolean;
  requireSourceSubscriptionModes:string[];
  requireActiveSourceSubscription:boolean;
  requireSufficientSourceUnits:boolean;
}
export interface SpecialtySessionSettlementPolicy{
  allowClaim:boolean;
  consumeSourceSubscriptionUnitModes:string[];
}
export interface SpecialtyCompletionPolicy{
  manualCompletionAllowed:boolean;
  minimumClaimedUnits:number;
}
export interface SpecialtyRewardPolicy{
  grantConfiguredRewardsOnCompletion:boolean;
}

export const SPECIALTY_PURCHASE_POLICY:PolicyDefinition<SpecialtyPurchasePolicy>={
  domain:"specialty",key:"purchase.v1",
  validate(value:unknown){
    if(!record(value)||!exactKeys(value,["allowPurchase","requireSourceSubscriptionModes","requireActiveSourceSubscription","requireSufficientSourceUnits"]))invalid("purchase");
    return{
      allowPurchase:boolean(value.allowPurchase),
      requireSourceSubscriptionModes:stringArray(value.requireSourceSubscriptionModes),
      requireActiveSourceSubscription:boolean(value.requireActiveSourceSubscription),
      requireSufficientSourceUnits:boolean(value.requireSufficientSourceUnits),
    };
  }
};export const SPECIALTY_SESSION_SETTLEMENT_POLICY:PolicyDefinition<SpecialtySessionSettlementPolicy>={
  domain:"specialty",key:"session_settlement.v1",
  validate(value:unknown){
    if(!record(value)||!exactKeys(value,["allowClaim","consumeSourceSubscriptionUnitModes"]))invalid("session settlement");
    return{allowClaim:boolean(value.allowClaim),consumeSourceSubscriptionUnitModes:stringArray(value.consumeSourceSubscriptionUnitModes)};
  }
};
export const SPECIALTY_COMPLETION_POLICY:PolicyDefinition<SpecialtyCompletionPolicy>={
  domain:"specialty",key:"completion.v1",
  validate(value:unknown){
    if(!record(value)||!exactKeys(value,["manualCompletionAllowed","minimumClaimedUnits"]))invalid("completion");
    return{manualCompletionAllowed:boolean(value.manualCompletionAllowed),minimumClaimedUnits:integer(value.minimumClaimedUnits,0,100000)};
  }
};
export const SPECIALTY_REWARD_POLICY:PolicyDefinition<SpecialtyRewardPolicy>={
  domain:"specialty",key:"reward.v1",
  validate(value:unknown){
    if(!record(value)||!exactKeys(value,["grantConfiguredRewardsOnCompletion"]))invalid("reward");
    return{grantConfiguredRewardsOnCompletion:boolean(value.grantConfiguredRewardsOnCompletion)};
  }
};

export const BUILTIN_SPECIALTY_PURCHASE_POLICY:SpecialtyPurchasePolicy={
  allowPurchase:true,requireSourceSubscriptionModes:[],requireActiveSourceSubscription:false,requireSufficientSourceUnits:false,
};export const BUILTIN_SPECIALTY_SESSION_POLICY:SpecialtySessionSettlementPolicy={
  allowClaim:true,consumeSourceSubscriptionUnitModes:["UPGRADE"],
};
export const BUILTIN_SPECIALTY_COMPLETION_POLICY:SpecialtyCompletionPolicy={
  manualCompletionAllowed:true,minimumClaimedUnits:0,
};
export const BUILTIN_SPECIALTY_REWARD_POLICY:SpecialtyRewardPolicy={
  grantConfiguredRewardsOnCompletion:true,
};

function record(value:unknown):value is Record<string,unknown>{return typeof value==="object"&&value!==null&&!Array.isArray(value);}
function exactKeys(value:Record<string,unknown>,keys:string[]):boolean{
  const actual=Object.keys(value).sort(),expected=[...keys].sort();
  return actual.length===expected.length&&actual.every((item,index)=>item===expected[index]);
}
function boolean(value:unknown):boolean{if(typeof value!=="boolean")invalid("boolean");return value;}
function stringArray(value:unknown):string[]{
  if(!Array.isArray(value)||value.some(item=>typeof item!=="string"||!item.trim()))invalid("string array");
  return value.map(item=>String(item).trim().toUpperCase());
}
function integer(value:unknown,min:number,max:number):number{
  if(!Number.isSafeInteger(value)||Number(value)<min||Number(value)>max)invalid("integer");
  return Number(value);
}
function invalid(subject:string):never{
  throw new DomainError({code:ErrorCode.PolicyInvalidPayload,message:"Specialty "+subject+" policy payload is invalid",category:"validation",httpStatus:400});
}