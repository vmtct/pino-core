import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { SyllabusId } from "../../catalog/domain/catalog";
import type { LearningSyllabusVersionId } from "../../catalog/domain/shared-learning-syllabus";
import type { CapacitySnapshot } from "./occurrence";
import type { DeliveryTopology, LearningSpaceId, RunningClassId } from "./topology";

export type SessionId=CanonicalId<"session">;
export type SessionStatus="SCHEDULED"|"DELIVERED"|"CANCELLED"|"INTERRUPTED";
export interface Session{
  id:SessionId;centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">;learningSpaceId:LearningSpaceId|null;
  runningClassId:RunningClassId|null;localDate:string;scheduledStartsLocal:string;scheduledEndsLocal:string;
  scheduledStartsAt:string;scheduledEndsAt:string;timeZone:string;deliveryTopology:DeliveryTopology|null;
  primarySyllabusId:SyllabusId|null;learningSyllabusVersionId:LearningSyllabusVersionId|null;runningClassVersion:number|null;resolverVersion:string|null;
  calendarProvenance:unknown;runningClassCapacity:CapacitySnapshot|null;learningSpaceCapacity:CapacitySnapshot|null;
  replacementForSessionId:SessionId|null;status:SessionStatus;version:number;
  deliveredAt:string|null;cancelledAt:string|null;cancellationReason:string|null;interruptedAt:string|null;interruptionReason:string|null;
}
export function requiredSessionReason(value:string,field:string):string{const reason=value.trim();if(reason.length===0||reason.length>500)throw new DomainError({code:ErrorCode.InvalidInput,message:"Session transition reason is invalid",category:"validation",httpStatus:400,details:{field}});return reason;}
