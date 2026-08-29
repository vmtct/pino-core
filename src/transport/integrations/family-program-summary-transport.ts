import { PathProgramService } from "../../modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../../modules/catalog/application/piano-catalog-service";
import { FamilyProgramSummaryService } from "../../modules/family-program-summary/application/family-program-summary-service";
import type { FamilyProgramSummaryProjection } from "../../modules/family-program-summary/domain/family-program-summary";
import { StudentProfileService } from "../../modules/identity/application/student-profile-service";
import { MemberJourneyService } from "../../modules/learner-journey/application/member-journey-service";
import { PianoProgressService } from "../../modules/learning-progress/application/piano-progress-service";
import { SubscriptionService } from "../../modules/membership/application/subscription-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export interface FamilyProgramSummaryReadRequest {
  studentProfileId: string;
}

export async function executeFamilyProgramSummaryRead(
  env: Pick<Env, "DB">,
  request: FamilyProgramSummaryReadRequest,
): Promise<FamilyProgramSummaryProjection> {
  const studentProfileId = canonicalStudentId(request.studentProfileId);
  const clock = () => new Date();
  const pianoCatalog = new PianoCatalogService(env.DB, clock);
  const journey = new MemberJourneyService({
    paths: new PathProgramService(env.DB, clock),
    membership: new SubscriptionService(env.DB, clock),
    pianoCatalog,
    pianoProgress: new PianoProgressService(env.DB, pianoCatalog, clock),
  });
  return new FamilyProgramSummaryService({
    students: new StudentProfileService(env.DB, clock),
    journey,
  }).readForStudent(studentProfileId, clock().toISOString());
}

function canonicalStudentId(value: string) {
  try { return parseCanonicalId<"student_profile">(value); }
  catch (cause) {
    throw new DomainError({ code: ErrorCode.InvalidInput, message: "Canonical Student id is invalid", category: "validation", httpStatus: 400, cause });
  }
}
