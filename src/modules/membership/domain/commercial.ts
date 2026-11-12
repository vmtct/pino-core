import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PolicyDefinition } from "../../policy-center/domain/policy";

export type SubscriptionId=CanonicalId<"subscription">;
export type ServiceUnitMovementId=CanonicalId<"service_unit_movement">;
export type SubscriptionLifecycle="DRAFT"|"ACTIVE"|"COMPLETED"|"SUPERSEDED"|"CANCELLED";
export type SubscriptionTransition="RENEWAL"|"UPGRADE"|"DOWNGRADE";
export type MovementType="PURCHASED"|"CARRY_IN"|"SERVICE_GRANT"|"CONSUME";
export type ServiceGrantReason="SERVICE_RECOVERY"|"CUSTOMER_ACCOMMODATION"|"PROMOTIONAL"|"ADMIN_CORRECTION"|"OTHER";
export type SpecialtyEntitlementSource="PURCHASED"|"BUNDLED"|"CAMPAIGN"|"ADMIN_GRANT";
export interface Subscription{id:SubscriptionId;centerId:CanonicalId<"center">|null;studentProfileId:CanonicalId<"student_profile">;pathProgramId:CanonicalId<"path_program">;lifecycle:SubscriptionLifecycle;serviceStartsOn:string|null;contractualStartsOn:string|null;contractualEndsOn:string|null;productPlanId:CanonicalId<"product_plan">|null;termWeeks:12|24|48|null;weeklyCommitment:number;predecessorSubscriptionId:SubscriptionId|null;transitionType:SubscriptionTransition|null;commercialReference:string|null;completedAt:string|null;version:number;createdAt:string;updatedAt:string}
export interface ServiceUnitMovement{id:ServiceUnitMovementId;subscriptionId:SubscriptionId;movementType:MovementType;quantity:number;sourceSubscriptionId:SubscriptionId|null;sessionId:CanonicalId<"session">|null;reasonCode:ServiceGrantReason|null;reasonDetail:string|null;createdAt:string}
export interface SubscriptionSummary{subscription:Subscription;movements:readonly ServiceUnitMovement[];historicalLedgerBalance:number;effectiveAvailableUnits:number;currentPauseState:{id:CanonicalId<"subscription_pause">;startsOnLocalDate:string;endsBeforeLocalDate:string|null}|null;predecessor:Subscription|null;successor:Subscription|null}

export interface RenewalGracePolicy{maxOccurrences:number;maxCalendarDays:number}
export const MEMBERSHIP_RENEWAL_GRACE_POLICY:PolicyDefinition<RenewalGracePolicy>={domain:"membership",key:"renewal_grace.v1",validate(value:unknown){if(!record(value)||Object.keys(value).length!==2||!integer(value.maxOccurrences,0,52)||!integer(value.maxCalendarDays,0,365))invalid();return{maxOccurrences:value.maxOccurrences as number,maxCalendarDays:value.maxCalendarDays as number};}};

export function positiveInteger(value:number,field:string):number{if(!Number.isInteger(value)||value<=0)throw new DomainError({code:ErrorCode.InvalidInput,message:`${field} must be a positive integer`,category:"validation",httpStatus:400});return value;}
export function requiredText(value:string,field:string,max=500):string{const result=value.trim();if(!result||result.length>max)throw new DomainError({code:ErrorCode.InvalidInput,message:`${field} is invalid`,category:"validation",httpStatus:400});return result;}
export function localDate(value:string,field:string):string{if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)))throw new DomainError({code:ErrorCode.InvalidInput,message:`${field} must be an ISO local date`,category:"validation",httpStatus:400});return value;}
function record(value:unknown):value is Record<string,unknown>{return typeof value==="object"&&value!==null&&!Array.isArray(value);}
function integer(value:unknown,min:number,max:number):boolean{return Number.isInteger(value)&&Number(value)>=min&&Number(value)<=max;}
function invalid():never{throw new DomainError({code:ErrorCode.PolicyInvalidPayload,message:"Renewal grace policy must contain bounded maxOccurrences and maxCalendarDays",category:"validation",httpStatus:400});}
