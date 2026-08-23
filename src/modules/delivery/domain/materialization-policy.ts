import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PolicyDefinition } from "../../policy-center/domain/policy";

export interface DeliveryMaterializationPolicy{horizonDays:number}
export const DELIVERY_MATERIALIZATION_POLICY:PolicyDefinition<DeliveryMaterializationPolicy>={
  domain:"delivery",key:"materialization.v1",validate(value:unknown):DeliveryMaterializationPolicy{
    if(typeof value!=="object"||value===null||Array.isArray(value)||Object.keys(value).length!==1||!("horizonDays" in value)||!Number.isInteger(value.horizonDays)||Number(value.horizonDays)<1||Number(value.horizonDays)>180)throw new DomainError({code:ErrorCode.PolicyInvalidPayload,message:"delivery.materialization.v1 requires horizonDays integer 1..180",category:"validation",httpStatus:400});
    return{horizonDays:Number(value.horizonDays)};
  }
};
