import type { StudentProfileService } from "../../identity/application/student-profile-service";
import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { MemberJourneyService } from "../../learner-journey/application/member-journey-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { FamilyProgramSummaryProjection } from "../domain/family-program-summary";

export interface FamilyProgramSummaryDependencies {
  students: Pick<StudentProfileService, "get">;
  journey: Pick<MemberJourneyService, "readForStudent">;
}

export class FamilyProgramSummaryService {
  constructor(private readonly dependencies: FamilyProgramSummaryDependencies) {}

  async readForStudent(studentProfileId: StudentProfileId, asOf: string): Promise<FamilyProgramSummaryProjection> {
    const student = await this.dependencies.students.get(studentProfileId);
    if (!student || student.status !== "ACTIVE") studentUnavailable();

    const journey = await this.dependencies.journey.readForStudent(
      { id: student.id, displayName: student.displayName },
      asOf,
    );
    const programs = journey.journeys
      .filter((item) => item.path.key === "pianohouse" && item.grammar === "REPERTOIRE_PIECE")
      .map((item) => ({
      programKey: "pianohouse" as const,
      programLabel: item.path.displayName,
      currentItemLabel: item.focus.label,
      achievedMilestoneCount: item.progress.achievedMilestoneCount,
      totalMilestoneCount: item.progress.totalMilestoneCount,
      currentMilestoneLabel: item.progress.currentMilestone?.label ?? null,
        lastRecognizedAt: item.lastRecognizedAt,
      }));

    return { state: programs.length > 0 ? "AVAILABLE" : "EMPTY", programs, asOf };
  }
}

function studentUnavailable(): never {
  throw new DomainError({
    code: ErrorCode.NotFound,
    message: "Student is unavailable for family program summary",
    category: "not_found",
    httpStatus: 404,
  });
}
