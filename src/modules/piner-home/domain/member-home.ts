import type { PathProgramId } from "../../catalog/domain/catalog";
import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { MemberJourneySummary } from "../../learner-journey/domain/member-journey";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type HomeSourceState = "COMPLETE" | "UNAVAILABLE";
export interface HomeCandidateSource<T> {
  state: HomeSourceState;
  candidates: T[];
  asOf: string;
}

export type HomeSceneState = "READY" | "NEUTRAL" | "DEGRADED";
export type HomeActionKind =
  | "RECOVERY"
  | "PHYSICAL_TOUCHPOINT"
  | "VIEW_FRESH_OUTCOME"
  | "CONTINUE_JOURNEY"
  | "EXPLORE_RETURN"
  | "VIEW_RETAINED_VALUE";

export type HomeActionTarget =
  | { kind: "MEMBER_CONTEXT"; recovery: "REAUTHENTICATE" | "RESOLVE_STUDENT" }
  | { kind: "SESSION"; sessionId: CanonicalId<"session"> }
  | { kind: "LEARNER_OUTCOME"; outcomeId: CanonicalId<"learner_outcome"> }
  | { kind: "JOURNEY"; journeyId: CanonicalId; pathProgramId: PathProgramId }
  | {
      kind: "OPEN_STUDIO";
      passId: CanonicalId<"open_studio_pass">;
      listingId: CanonicalId<"open_studio_listing">;
      sessionId: CanonicalId<"session">;
      pathProgramId: PathProgramId;
    }
  | { kind: "MEMBER_CONTENT_LIBRARY"; pathProgramId: PathProgramId };

export interface HomePrimaryAction {
  kind: HomeActionKind;
  reasonCode: string;
  target: HomeActionTarget;
  effectiveAt: string;
}

export type HomeTouchpointCommitment = "CONFIRMED" | "COMMITTED" | "PENDING";
export type HomeTouchpointSourceKind = "BOOKING" | "ENROLLMENT" | "RENEWAL_GRACE";
export interface HomeTouchpointCandidate {
  sessionId: CanonicalId<"session">;
  sourceKind: HomeTouchpointSourceKind;
  sourceId: CanonicalId;
  commitment: HomeTouchpointCommitment;
  scheduledStartsAt: string;
  scheduledEndsAt: string;
  pathProgramId: PathProgramId;
}

export interface HomeExploreCandidate {
  passId: CanonicalId<"open_studio_pass">;
  listingId: CanonicalId<"open_studio_listing">;
  sessionId: CanonicalId<"session">;
  pathProgramId: PathProgramId;
  scheduledStartsAt: string;
}

export interface HomeRetainedValueCandidate {
  pathProgramId: PathProgramId;
  pathDisplayName: string;
  retainedItemCount: number;
}

export interface HomeJourneyCandidate {
  journey: MemberJourneySummary;
}

export interface HomeTouchpointSummary {
  sessionId: CanonicalId<"session">;
  commitment: HomeTouchpointCommitment;
  scheduledStartsAt: string;
  scheduledEndsAt: string;
  pathProgramId: PathProgramId;
}

export interface HomeJourneySummary {
  journeyId: CanonicalId;
  pathProgramId: PathProgramId;
  pathDisplayName: string;
  focusLabel: string;
  currentMilestoneLabel: string | null;
}

export interface MemberHomeSceneProjection {
  state: HomeSceneState;
  student: { id: StudentProfileId; displayName: string };
  primaryAction: HomePrimaryAction | null;
  nextTouchpoint: HomeTouchpointSummary | null;
  journey: HomeJourneySummary | null;
  recentOutcome: null;
  asOf: string;
  resolverVersion: string;
}

export interface HomeRecoveryCandidate {
  reasonCode: string;
  target: Extract<HomeActionTarget, { kind: "MEMBER_CONTEXT" }>;
  effectiveAt: string;
}
