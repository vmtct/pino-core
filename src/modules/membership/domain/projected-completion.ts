import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {SessionId} from "../../delivery/domain/session";
import type {RunningClassId} from "../../delivery/domain/topology";
import type {PlacementState} from "./enrollment";
import type {SubscriptionId} from "./commercial";

export type ProjectedCompletionUnavailableReason="SUBSCRIPTION_NOT_ACTIVE"|"PLACEMENT_PENDING"|"PLACEMENT_PARTIAL"|"INSUFFICIENT_FUTURE_SCHEDULE"|"PROJECTION_ITERATION_LIMIT";
export interface ProjectedCompletionProvenance{effectiveInstant:string;remainingUnitsAuthority:"EFFECTIVE_AVAILABLE_UNITS";placementAuthority:"TARGET_DATE_ENROLLMENT_STATE";datedDeliveryAuthority:"MATERIALIZED_SESSION_THEN_OCCURRENCE_RESOLVER";pauseAuthority:"SUBSCRIPTION_PAUSE"}
export type ProjectedCompletionResult=
  |{status:"PROJECTED";subscriptionId:SubscriptionId;remainingUnits:number;projectedCompletionAtUtc:string;projectedCompletionLocalDate:string;centerId:CanonicalId<"center">;runningClassId:RunningClassId;sessionId:SessionId|null;occurrenceKey:string;projectedOccurrenceCount:number;calculatedAt:string;provenance:ProjectedCompletionProvenance}
  |{status:"UNAVAILABLE";subscriptionId:SubscriptionId;reason:ProjectedCompletionUnavailableReason;remainingUnits:number;placementState:PlacementState|null;calculatedAt:string}
  |{status:"ACTUAL";subscriptionId:SubscriptionId;completedAt:string};
