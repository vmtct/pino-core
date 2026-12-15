import {canonicalInstant} from "../../delivery/domain/occurrence";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {Subscription,SubscriptionId} from "../domain/commercial";

// PAP-2794: contractual dates are the authority, not a forecast from unit balance.
// This pure read neither changes lifecycle nor infers dates from placement, units,
// mutable Product Plan, pause, or delivery schedules.
export type ContractualCompletionSubject=Pick<Subscription,"id"|"lifecycle"|"contractualEndsOn"|"completedAt">;
export type ContractualCompletionResult=
  |{status:"CONTRACTUAL";subscriptionId:SubscriptionId;contractualEndsOn:string;calculatedAt:string;provenance:"SUBSCRIPTION_CONTRACTUAL_END"}
  |{status:"UNAVAILABLE";subscriptionId:SubscriptionId;reason:"SUBSCRIPTION_NOT_ACTIVE"|"CONTRACTUAL_END_UNKNOWN";calculatedAt:string}
  |{status:"ACTUAL";subscriptionId:SubscriptionId;completedAt:string};

export function resolveContractualCompletion(subscription:ContractualCompletionSubject,effectiveInstantValue:string):ContractualCompletionResult{
  const calculatedAt=canonicalInstant(effectiveInstantValue,"effectiveInstant");
  const subscriptionId=subscription.id;
  if(subscription.lifecycle==="COMPLETED"){
    if(!subscription.completedAt)throw new DomainError({code:ErrorCode.MembershipSubscriptionInvalidState,message:"Completed Subscription has no completed_at truth",category:"conflict",httpStatus:409});
    return{status:"ACTUAL",subscriptionId,completedAt:subscription.completedAt};
  }
  if(subscription.lifecycle!=="ACTIVE")return{status:"UNAVAILABLE",subscriptionId,reason:"SUBSCRIPTION_NOT_ACTIVE",calculatedAt};
  if(!subscription.contractualEndsOn)return{status:"UNAVAILABLE",subscriptionId,reason:"CONTRACTUAL_END_UNKNOWN",calculatedAt};
  return{status:"CONTRACTUAL",subscriptionId,contractualEndsOn:subscription.contractualEndsOn,calculatedAt,provenance:"SUBSCRIPTION_CONTRACTUAL_END"};
}
