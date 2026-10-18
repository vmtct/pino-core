import type {CapacityDecision} from "../../delivery/domain/capacity";
import type {RunningClassId} from "../../delivery/domain/topology";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {SubscriptionId} from "./commercial";

export type EnrollmentId=CanonicalId<"enrollment">;
export type SeatContinuityKey=CanonicalId<"seat_continuity">;
export type EnrollmentTransitionKind="RENEWAL_CONTINUITY"|"SCHEDULE_TRANSFER";
export interface Enrollment{id:EnrollmentId;subscriptionId:SubscriptionId;runningClassId:RunningClassId;effectiveFromLocalDate:string;effectiveUntilExclusiveLocalDate:string|null;plannedEntryLocalTime:string|null;plannedDurationMinutes:number|null;predecessorEnrollmentId:EnrollmentId|null;seatContinuityKey:SeatContinuityKey;transitionKind:EnrollmentTransitionKind|null;cancelledBeforeStartAt:string|null;version:number;createdAt:string;updatedAt:string}
export type PlacementState="PENDING_PLACEMENT"|"PARTIALLY_PLACED"|"PLACED";
export interface PlacementStateProjection{subscriptionId:SubscriptionId;targetLocalDate:string;subscriptionLifecycle:string;placementState:PlacementState;effectiveEnrollmentCount:number;weeklySessionCommitment:number}
export interface EnrollmentPlacementResult{enrollment:Enrollment;capacityDecision:CapacityDecision}
