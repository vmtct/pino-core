import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PathProgramService } from "../../catalog/application/path-program-service";
import type { PianoCatalogService } from "../../catalog/application/piano-catalog-service";
import type { PathProgram } from "../../catalog/domain/catalog";
import type { PianoProgressionProfile } from "../../catalog/domain/piano-catalog";
import type { AccessibleStudentSummary } from "../../identity/domain/parent-auth";
import type { PianoProgressService } from "../../learning-progress/application/piano-progress-service";
import type { StudentPianoLearningHistory } from "../../learning-progress/domain/piano-progress";
import type { SubscriptionService } from "../../membership/application/subscription-service";
import type {
  JourneyPathIdentity,
  MemberJourneyPathProjection,
  MemberJourneyProjection,
  PianoHouseJourneySummary,
} from "../domain/member-journey";

export interface MemberJourneyDependencies {
  paths: Pick<PathProgramService, "get">;
  membership: Pick<SubscriptionService, "currentPathProgramIdsForStudent">;
  pianoCatalog: Pick<PianoCatalogService, "profiles">;
  pianoProgress: Pick<PianoProgressService, "learningHistory">;
}
export class MemberJourneyService {
  constructor(private readonly dependencies: MemberJourneyDependencies) {}

  async readForStudent(student: AccessibleStudentSummary, asOf: string): Promise<MemberJourneyProjection> {
    canonicalInstant(asOf);
    const pathIds = await this.dependencies.membership.currentPathProgramIdsForStudent(student.id);
    const paths = await Promise.all(pathIds.map(async (id) => {
      const path = await this.dependencies.paths.get(id);
      if (!path) invariant("Active Subscription references a missing Path Program");
      return path;
    }));

    paths.sort(comparePaths);
    const pianoPaths = paths.filter((path) => path.code === "pianohouse");
    const [profiles, history] = pianoPaths.length > 0
      ? await Promise.all([
          this.dependencies.pianoCatalog.profiles(),
          this.dependencies.pianoProgress.learningHistory(student.id),
        ])
      : [[], []] as const;
    const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
    const projections = paths.map((path) => this.pathProjection(path, history, profileById));
    const journeys = projections.flatMap((projection) => projection.journeys);
    const state = journeys.length > 0
      ? "READY"
      : projections.length > 0 && projections.every((projection) => projection.support === "UNSUPPORTED")
        ? "NO_SUPPORTED_PATH"
        : "NO_ACTIVE_JOURNEY";

    return {
      state,
      student: { id: student.id, displayName: student.displayName },
      paths: projections,
      journeys,
      asOf,
    };
  }

  private pathProjection(
    path: PathProgram,
    history: readonly StudentPianoLearningHistory[],
    profileById: ReadonlyMap<string, PianoProgressionProfile>,
  ): MemberJourneyPathProjection {
    const identity = pathIdentity(path);
    if (path.code !== "pianohouse") {
      return { path: identity, support: "UNSUPPORTED", unsupportedReason: "ADAPTER_NOT_IMPLEMENTED", journeys: [] };
    }
    const journeys = history
      .filter((item) => item.progressStatus === "ACTIVE" && item.repertoireItem.pathProgramId === path.id && item.repertoireItem.status === "PUBLISHED")
      .sort(comparePianoHistory)
      .map((item) => pianoJourney(identity, item, requiredProfile(profileById, item)));

    return { path: identity, support: "SUPPORTED", unsupportedReason: null, journeys };
  }
}

function pianoJourney(
  path: JourneyPathIdentity,
  history: StudentPianoLearningHistory,
  profile: PianoProgressionProfile,
): PianoHouseJourneySummary {
  const current = history.currentMilestone;
  return {
    journeyId: history.progressId,
    path,
    definition: { owner: "PIANO_PROGRESSION_PROFILE", id: profile.id, version: profile.version },
    track: null,
    grammar: "REPERTOIRE_PIECE",
    focus: { id: history.repertoireItem.id, label: history.repertoireItem.title, note: null },
    progress: {
      kind: "REPERTOIRE_PIECE",
      repertoireItem: {
        id: history.repertoireItem.id,
        title: history.repertoireItem.title,
        repertoireClass: history.repertoireItem.repertoireClass,
      },
      achievedMilestoneCount: history.achievedMilestoneCount,
      totalMilestoneCount: history.totalMilestoneCount,
      currentMilestone: current ? {
        number: current.milestoneNumber,
        code: current.milestoneCode,
        label: current.displayLabel,
      } : null,
    },
    lastRecognizedAt: history.activeAchievements.at(-1)?.achievedAt ?? null,
  };
}

function requiredProfile(
  profiles: ReadonlyMap<string, PianoProgressionProfile>,
  history: StudentPianoLearningHistory,
): PianoProgressionProfile {
  const profile = profiles.get(history.repertoireItem.progressionProfileId);
  if (!profile) invariant("Piano progress references a missing progression profile");
  return profile;
}

function pathIdentity(path: PathProgram): JourneyPathIdentity {
  return { id: path.id, key: path.code, displayName: path.displayName };
}
function comparePaths(left: PathProgram, right: PathProgram): number {
  return left.code.localeCompare(right.code) || left.id.localeCompare(right.id);
}

function comparePianoHistory(left: StudentPianoLearningHistory, right: StudentPianoLearningHistory): number {
  return left.repertoireItem.sortOrder - right.repertoireItem.sortOrder
    || left.startedAt.localeCompare(right.startedAt)
    || left.progressId.localeCompare(right.progressId);
}

function canonicalInstant(value: string): void {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "Journey asOf must be a canonical UTC instant",
      category: "validation",
      httpStatus: 400,
    });
  }
}

function invariant(message: string): never {
  throw new DomainError({ code: ErrorCode.Internal, message, category: "internal", httpStatus: 500 });
}
