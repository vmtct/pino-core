import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {PolicyResolver} from "../../policy-center/application/policy-resolver";
import type {PolicyDefinition,PolicyVersionId} from "../../policy-center/domain/policy";
import {
  BUILTIN_SPECIALTY_COMPLETION_POLICY,BUILTIN_SPECIALTY_PURCHASE_POLICY,
  BUILTIN_SPECIALTY_REWARD_POLICY,BUILTIN_SPECIALTY_SESSION_POLICY,
  SPECIALTY_COMPLETION_POLICY,SPECIALTY_PURCHASE_POLICY,SPECIALTY_REWARD_POLICY,
  SPECIALTY_SESSION_SETTLEMENT_POLICY,
} from "../domain/specialty";

export type SpecialtyPolicyDecision<T>={
  source:"BUILTIN_PERMISSIVE_V1"|"POLICY_CENTER";
  versionId:PolicyVersionId|null;
  value:T;
};

export class SpecialtyPolicyService{
  private readonly resolver:PolicyResolver;
  constructor(private readonly db:D1Database){this.resolver=new PolicyResolver(db);}
  purchase(centerId:CanonicalId<"center">|null,effectiveAt:string){
    return this.resolve(SPECIALTY_PURCHASE_POLICY,BUILTIN_SPECIALTY_PURCHASE_POLICY,centerId,effectiveAt);
  }  session(centerId:CanonicalId<"center">|null,effectiveAt:string){
    return this.resolve(SPECIALTY_SESSION_SETTLEMENT_POLICY,BUILTIN_SPECIALTY_SESSION_POLICY,centerId,effectiveAt);
  }
  completion(centerId:CanonicalId<"center">|null,effectiveAt:string){
    return this.resolve(SPECIALTY_COMPLETION_POLICY,BUILTIN_SPECIALTY_COMPLETION_POLICY,centerId,effectiveAt);
  }
  reward(centerId:CanonicalId<"center">|null,effectiveAt:string){
    return this.resolve(SPECIALTY_REWARD_POLICY,BUILTIN_SPECIALTY_REWARD_POLICY,centerId,effectiveAt);
  }
  private async resolve<T>(
    definition:PolicyDefinition<T>,fallback:T,centerId:CanonicalId<"center">|null,effectiveAt:string,
  ):Promise<SpecialtyPolicyDecision<T>>{
    try{
      const resolved=await this.resolver.resolveWithGlobalFallback(definition,centerId,effectiveAt);
      return{source:"POLICY_CENTER",versionId:resolved.versionId,value:resolved.value};
    }catch(error){
      if(error instanceof DomainError&&error.code===ErrorCode.PolicyResolutionUnavailable
        &&error.message==="No effective Center or GLOBAL policy version exists"){
        return{source:"BUILTIN_PERMISSIVE_V1",versionId:null,value:fallback};
      }
      throw error;
    }
  }
}