import type { AccessibleStudentSummary } from "../../identity/domain/parent-auth";
import type { MemberJourneyProjection } from "../../learner-journey/domain/member-journey";
import { DomainError } from "../../../platform/errors/domain-error";
import type {
  HomeCandidateSource,
  HomeExploreCandidate,
  HomeJourneyCandidate,
  HomeJourneySummary,
  HomePrimaryAction,
  HomeRecoveryCandidate,
  HomeRetainedValueCandidate,
  HomeTouchpointCandidate,
  HomeTouchpointSummary,
  MemberHomeSceneProjection,
} from "../domain/member-home";

export const PINER_HOME_F0_RESOLVER_VERSION = "piner-home-f0-v1";
const PHYSICAL_PROMOTION_MS = 4 * 60 * 60 * 1000;

export interface MemberHomeDependencies {
  recovery: { forStudent(student: AccessibleStudentSummary, asOf: string): Promise<HomeRecoveryCandidate[]> };
  touchpoints: { forStudent(studentId: AccessibleStudentSummary["id"], asOf: string): Promise<HomeTouchpointCandidate[]> };
  journey: { readForStudent(student: AccessibleStudentSummary, asOf: string): Promise<MemberJourneyProjection> };
  explore: { forStudent(studentId: AccessibleStudentSummary["id"], asOf: string): Promise<HomeExploreCandidate[]> };
  retained: { forStudent(student: AccessibleStudentSummary, asOf: string): Promise<HomeRetainedValueCandidate[]> };
}

export class AuthorizedMemberRecoveryReader {
  forStudent(student: AccessibleStudentSummary, asOf: string): Promise<HomeRecoveryCandidate[]> {
    void student;
    void asOf;
    return Promise.resolve([]);
  }
}

export class MemberHomeService {
  constructor(private readonly dependencies: MemberHomeDependencies) {}

  async readForStudent(student: AccessibleStudentSummary, asOf: string): Promise<MemberHomeSceneProjection> {
    canonicalInstant(asOf);
    const [recovery, touchpoints, journey, explore, retained] = await Promise.all([
      source(asOf, () => this.dependencies.recovery.forStudent(student, asOf)),
      source(asOf, () => this.dependencies.touchpoints.forStudent(student.id, asOf)),
      journeySource(asOf, () => this.dependencies.journey.readForStudent(student, asOf)),
      source(asOf, () => this.dependencies.explore.forStudent(student.id, asOf)),
      source(asOf, () => this.dependencies.retained.forStudent(student, asOf)),
    ]);

    const primaryAction = resolvePrimary(asOf, { recovery, touchpoints, journey, explore, retained });
    const state = primaryAction
      ? "READY"
      : [recovery, touchpoints, journey, explore, retained].some((value) => value.state === "UNAVAILABLE")
        ? "DEGRADED"
        : "NEUTRAL";

    return {
      state,
      student: { id: student.id, displayName: student.displayName },
      primaryAction,
      nextTouchpoint: touchpoints.state === "COMPLETE" ? nextTouchpoint(touchpoints.candidates) : null,
      journey: journey.state === "COMPLETE" ? journeySummary(journey.candidates) : null,
      recentOutcome: null,
      asOf,
      resolverVersion: PINER_HOME_F0_RESOLVER_VERSION,
    };
  }
}

interface Sources {
  recovery: HomeCandidateSource<HomeRecoveryCandidate>;
  touchpoints: HomeCandidateSource<HomeTouchpointCandidate>;
  journey: HomeCandidateSource<HomeJourneyCandidate>;
  explore: HomeCandidateSource<HomeExploreCandidate>;
  retained: HomeCandidateSource<HomeRetainedValueCandidate>;
}

function resolvePrimary(asOf: string, sources: Sources): HomePrimaryAction | null {
  if (sources.recovery.state === "UNAVAILABLE") return null;
  const recovery = [...sources.recovery.candidates].sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || a.reasonCode.localeCompare(b.reasonCode))[0];
  if (recovery) return { kind: "RECOVERY", reasonCode: recovery.reasonCode, target: recovery.target, effectiveAt: recovery.effectiveAt };

  if (sources.touchpoints.state === "UNAVAILABLE") return null;
  const physical = sources.touchpoints.candidates.filter((candidate) => physicalEligible(candidate, asOf)).sort(compareTouchpoints)[0];
  if (physical) return {
    kind: "PHYSICAL_TOUCHPOINT",
    reasonCode: "CONFIRMED_TOUCHPOINT_WITHIN_4H",
    target: { kind: "SESSION", sessionId: physical.sessionId },
    effectiveAt: physical.scheduledStartsAt,
  };

  if (sources.journey.state === "UNAVAILABLE") return null;
  const journey = [...sources.journey.candidates].sort((a, b) => a.journey.journeyId.localeCompare(b.journey.journeyId))[0];
  if (journey) return {
    kind: "CONTINUE_JOURNEY",
    reasonCode: "ACTIVE_PATH_CONTINUATION",
    target: { kind: "JOURNEY", journeyId: journey.journey.journeyId, pathProgramId: journey.journey.path.id },
    effectiveAt: asOf,
  };

  if (sources.explore.state === "UNAVAILABLE") return null;
  const explore = [...sources.explore.candidates].sort(compareExplore)[0];
  if (explore) return {
    kind: "EXPLORE_RETURN",
    reasonCode: "ELIGIBLE_EXPLORE_OPPORTUNITY",
    target: {
      kind: "OPEN_STUDIO",
      passId: explore.passId,
      listingId: explore.listingId,
      sessionId: explore.sessionId,
      pathProgramId: explore.pathProgramId,
    },
    effectiveAt: explore.scheduledStartsAt,
  };

  if (sources.retained.state === "UNAVAILABLE") return null;
  const retained = [...sources.retained.candidates].sort((a, b) => a.pathProgramId.localeCompare(b.pathProgramId))[0];
  if (retained) return {
    kind: "VIEW_RETAINED_VALUE",
    reasonCode: "RETAINED_LEARNING_VALUE",
    target: { kind: "MEMBER_CONTENT_LIBRARY", pathProgramId: retained.pathProgramId },
    effectiveAt: asOf,
  };
  return null;
}

function physicalEligible(candidate: HomeTouchpointCandidate, asOf: string): boolean {
  if (candidate.commitment === "PENDING" || candidate.scheduledEndsAt <= asOf) return false;
  return candidate.scheduledStartsAt <= new Date(Date.parse(asOf) + PHYSICAL_PROMOTION_MS).toISOString();
}

function nextTouchpoint(candidates: HomeTouchpointCandidate[]): HomeTouchpointSummary | null {
  const next = [...candidates].sort(compareTouchpoints)[0];
  return next ? {
    sessionId: next.sessionId,
    commitment: next.commitment,
    scheduledStartsAt: next.scheduledStartsAt,
    scheduledEndsAt: next.scheduledEndsAt,
    pathProgramId: next.pathProgramId,
  } : null;
}

function journeySummary(candidates: HomeJourneyCandidate[]): HomeJourneySummary | null {
  const current = [...candidates].sort((a, b) => a.journey.journeyId.localeCompare(b.journey.journeyId))[0]?.journey;
  return current ? {
    journeyId: current.journeyId,
    pathProgramId: current.path.id,
    pathDisplayName: current.path.displayName,
    focusLabel: current.focus.label,
    currentMilestoneLabel: current.progress.currentMilestone?.label ?? null,
  } : null;
}

function compareTouchpoints(left: HomeTouchpointCandidate, right: HomeTouchpointCandidate): number {
  return left.scheduledStartsAt.localeCompare(right.scheduledStartsAt)
    || left.sessionId.localeCompare(right.sessionId);
}

function compareExplore(left: HomeExploreCandidate, right: HomeExploreCandidate): number {
  return left.scheduledStartsAt.localeCompare(right.scheduledStartsAt)
    || left.listingId.localeCompare(right.listingId)
    || left.passId.localeCompare(right.passId);
}

async function source<T>(asOf: string, read: () => Promise<T[]>): Promise<HomeCandidateSource<T>> {
  try {
    return { state: "COMPLETE", candidates: await read(), asOf };
  } catch (error) {
    if (error instanceof DomainError && error.category !== "infrastructure") throw error;
    if (error instanceof TypeError) throw error;
    return { state: "UNAVAILABLE", candidates: [], asOf };
  }
}

async function journeySource(asOf: string, read: () => Promise<MemberJourneyProjection>): Promise<HomeCandidateSource<HomeJourneyCandidate>> {
  try {
    const projection = await read();
    return { state: "COMPLETE", candidates: projection.journeys.map((journey) => ({ journey })), asOf };
  } catch (error) {
    if (error instanceof DomainError && error.category !== "infrastructure") throw error;
    if (error instanceof TypeError) throw error;
    return { state: "UNAVAILABLE", candidates: [], asOf };
  }
}

function canonicalInstant(value: string): void {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) throw new TypeError("Home asOf must be a canonical UTC instant");
}
