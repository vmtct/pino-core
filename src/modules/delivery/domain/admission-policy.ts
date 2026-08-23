import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PolicyDefinition } from "../../policy-center/domain/policy";

export interface DeliveryFutureReservationPolicy{maxDaysAhead:number}
export const DELIVERY_FUTURE_RESERVATION_POLICY:PolicyDefinition<DeliveryFutureReservationPolicy>={
  domain:"delivery",key:"future_reservation.v1",validate(value:unknown):DeliveryFutureReservationPolicy{
    if(typeof value!=="object"||value===null||Array.isArray(value)||Object.keys(value).length!==1||!("maxDaysAhead" in value)||!Number.isInteger(value.maxDaysAhead)||Number(value.maxDaysAhead)<0||Number(value.maxDaysAhead)>365)throw new DomainError({code:ErrorCode.PolicyInvalidPayload,message:"delivery.future_reservation.v1 requires maxDaysAhead integer 0..365",category:"validation",httpStatus:400});
    return{maxDaysAhead:Number(value.maxDaysAhead)};
  }
};
