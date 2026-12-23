import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {mapDeliveryError} from "./delivery-support";

export function mapDeliveryConfigurationError(error:unknown):never{
  const message=String(error);
  if(message.includes("DELIVERY_RUNNING_CLASS_WINDOW_CONFLICT"))throw new DomainError({code:ErrorCode.DeliveryRunningClassWindowConflict,message:"DELIVERY_RUNNING_CLASS_WINDOW_CONFLICT: Enrollment outside proposed class window",category:"conflict",httpStatus:409,cause:error});
  if(message.includes("DELIVERY_RUNNING_CLASS_STRUCTURE_LOCKED"))throw new DomainError({code:ErrorCode.DeliveryRunningClassStructureLocked,message:"DELIVERY_RUNNING_CLASS_STRUCTURE_LOCKED: Running Class structural identity is locked by Enrollment history",category:"conflict",httpStatus:409,cause:error});
  if(message.includes("DELIVERY_CAPACITY_CHANGE_CONFLICT"))throw new DomainError({code:ErrorCode.DeliveryCapacityChangeConflict,message:"DELIVERY_CAPACITY_CHANGE_CONFLICT: capacity or operational-state change conflicts with recurring reservations",category:"conflict",httpStatus:409,cause:error});
  mapDeliveryError(error);
}
