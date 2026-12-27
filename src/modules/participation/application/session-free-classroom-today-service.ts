import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { canonicalInstant, isoWeekday, type ProjectedOccurrence } from "../../delivery/domain/occurrence";
import { canonicalLocalDate } from "../../delivery/domain/calendar-exclusion";
import { OccurrenceResolver } from "../../delivery/application/occurrence-resolver";
import type { RunningClassId } from "../../delivery/domain/topology";
import { ClassroomRosterInclusionService, type ClassroomRosterInclusion } from "./classroom-roster-inclusion-service";

/** PAP-797: read-only recurring class view without materializing a Session. */
export interface ClassroomTodayInput {
  centerId: CanonicalId<"center">;
  localDate: string;
  asOfEffectiveInstant: string;
}
export interface PlannedRosterSource {
  kind: "ENROLLMENT" | "RENEWAL_GRACE";
  id: CanonicalId;
  subscriptionId: CanonicalId<"subscription">;
  enrollmentId: CanonicalId<"enrollment">;
}
export interface PlannedRosterLearner {
  status: "CANDIDATE" | "CONFLICT";
  studentProfileId: CanonicalId<"student_profile">;
  studentDisplayName: string;
  sources: PlannedRosterSource[];
}
/** Legacy session-linked Booking swaps are NOT yet represented by this roster. */
export type ClassroomRosterCoverage = "ENROLLMENTS_AND_GRACE_ONLY";
export interface ScheduledClassroomOccurrence {
  teachingContextKey: string;
  runningClassId: RunningClassId;
  operationalName: string;
  pathDisplayName: string | null;
  occurrence: ProjectedOccurrence;
  expectedRoster: PlannedRosterLearner[];
  manualRosterInclusions: ClassroomRosterInclusion[];
  roster: ClassroomRosterMember[];
  rosterCoverage: ClassroomRosterCoverage;
}
/** One visible student, with expected and manual truth kept independent. */
export interface ClassroomRosterMember extends Partial<RosterDetails> {
  studentProfileId: CanonicalId<"student_profile">;
  studentDisplayName: string;
  status: "CANDIDATE" | "CONFLICT";
  planned: boolean;
  includedManually: boolean;
  expectedSources: PlannedRosterSource[];
  inclusionId: CanonicalId<"classroom_roster_inclusion"> | null;
}
export interface SuppressedClassroomOccurrence {
  runningClassId: RunningClassId;
  operationalName: string;
  teachingContextKey: string;
  pathProgramId: CanonicalId<"path_program">;
  status: "EXCLUDED" | "NO_OCCURRENCE";
  exclusionIds: string[];
}
export interface ClassroomTodayProjection {
  centerId: CanonicalId<"center">;
  localDate: string;
  timeZone: string;
  occurrences: ScheduledClassroomOccurrence[];
  suppressed: SuppressedClassroomOccurrence[];
  diagnostics: readonly ["BOOKINGS_AND_SWAPS_REQUIRE_SESSION_RETIREMENT"];
}
interface ClassRow { id: string; operational_name: string; path_program_id: string; path_display_name: string | null }
interface CenterRow { time_zone: string }
import { rosterDetails, type RosterIdentity, type RosterDetails } from "./roster-demographics";
interface CandidateRow extends RosterIdentity {
  student_profile_id: string;
  student_display_name: string;
  source_type: "ENROLLMENT" | "RENEWAL_GRACE";
  source_id: string;
  subscription_id: string;
  enrollment_id: string;
}

export class SessionFreeClassroomTodayService {
  constructor(
    private readonly db: D1Database,
    private readonly resolver: OccurrenceResolver = new OccurrenceResolver(db),
  ) {}

  async projectDay(input: ClassroomTodayInput, onlyClass?: RunningClassId): Promise<ClassroomTodayProjection> {
    const localDate = canonicalLocalDate(input.localDate);
    const asOfEffectiveInstant = canonicalInstant(input.asOfEffectiveInstant);
    const center = await this.db.prepare(
      "SELECT time_zone FROM centers WHERE id=?",
    ).bind(input.centerId).first<CenterRow>();
    if (!center) {
      throw new DomainError({
        code: ErrorCode.InvalidInput,
        message: "Center is not available for classroom projection",
        category: "validation",
        httpStatus: 404,
      });
    }

    const classes = (await this.db.prepare([
      "SELECT rc.id, rc.operational_name, rc.path_program_id, path.display_name AS path_display_name FROM running_classes rc",
      "LEFT JOIN path_programs path ON path.id=rc.path_program_id",
      "JOIN learning_spaces space ON space.id=rc.learning_space_id",
      "WHERE rc.center_id=? AND rc.status='ACTIVE' AND space.status='ACTIVE'",
      "AND rc.weekday_iso=?",
      ...(onlyClass === undefined ? [] : ["AND rc.id=?"]),
      "ORDER BY rc.window_starts_local, rc.window_ends_local, rc.id",
    ].join("\n")).bind(input.centerId, isoWeekday(localDate), ...(onlyClass === undefined ? [] : [onlyClass])).all<ClassRow>()).results;

    const occurrences: ScheduledClassroomOccurrence[] = [];
    const suppressed: SuppressedClassroomOccurrence[] = [];
    for (const row of classes) {
      const runningClassId = parseCanonicalId<"running_class">(row.id);
      const occurrence = await this.resolver.resolve({
        runningClassId, localDate, asOfEffectiveInstant,
      });
      // Stable for ONE recurring slot. An ad-hoc/second same-day lesson needs a
      // separately governed occurrence discriminator, not a persisted Session.
      const teachingContextKey = occurrence.occurrenceKey;
      if (occurrence.status !== "PROJECTED") {
        suppressed.push({
          runningClassId, operationalName: row.operational_name, teachingContextKey,
          pathProgramId: occurrence.pathProgramId,
          status: occurrence.status,
          exclusionIds: occurrence.matchingExclusions.map(item => item.id),
        });
        continue;
      }
      const details = new Map<string, RosterDetails>();
      const remember = (identity: RosterIdentity) => {
        details.set(identity.student_profile_id, rosterDetails(identity, localDate));
      };
      const expectedRoster = await this.expectedRoster(
        runningClassId, localDate, occurrence.pathProgramId, remember,
      );
      const manualRosterInclusions = await new ClassroomRosterInclusionService(this.db)
        .list(runningClassId, localDate, remember);
      const members = new Map<string, ClassroomRosterMember>();
      for (const learner of expectedRoster) {
        members.set(learner.studentProfileId, {
          studentProfileId: learner.studentProfileId,
          studentDisplayName: learner.studentDisplayName,
          ...details.get(learner.studentProfileId),
          status: learner.status,
          planned: true,
          includedManually: false,
          expectedSources: learner.sources,
          inclusionId: null,
        });
      }
      for (const inclusion of manualRosterInclusions) {
        const prior = members.get(inclusion.studentProfileId);
        members.set(inclusion.studentProfileId, prior ? {
          ...prior, includedManually: true, inclusionId: inclusion.id,
        } : {
          studentProfileId: inclusion.studentProfileId,
          studentDisplayName: inclusion.studentDisplayName,
          ...details.get(inclusion.studentProfileId),
          status: "CANDIDATE",
          planned: false,
          includedManually: true,
          expectedSources: [],
          inclusionId: inclusion.id,
        });
      }
      occurrences.push({
        teachingContextKey, runningClassId, operationalName: row.operational_name,
        pathDisplayName: row.path_program_id === occurrence.pathProgramId ? row.path_display_name : null,
        occurrence, expectedRoster, manualRosterInclusions,
        roster: [...members.values()].sort((a,b) =>
          a.studentDisplayName.localeCompare(b.studentDisplayName, "vi")
          || a.studentProfileId.localeCompare(b.studentProfileId)),
        rosterCoverage: "ENROLLMENTS_AND_GRACE_ONLY",
      });
    }
    return {
      centerId: input.centerId, localDate, timeZone: center.time_zone,
      occurrences, suppressed,
      diagnostics: ["BOOKINGS_AND_SWAPS_REQUIRE_SESSION_RETIREMENT"],
    };
  }

  /** An expected placement is not Attendance, actual teaching, or consumption. */
  private async expectedRoster(
    runningClassId: RunningClassId,
    localDate: string,
    pathProgramId: CanonicalId<"path_program">,
    remember: (row: RosterIdentity) => void,
  ): Promise<PlannedRosterLearner[]> {
    const sql = [
      "SELECT sub.student_profile_id, student.display_name AS student_display_name,student.gender,student.birth_year,student.birth_month,student.birth_day,",
      "'ENROLLMENT' AS source_type, enrollment.id AS source_id,",
      "sub.id AS subscription_id, enrollment.id AS enrollment_id",
      "FROM enrollments enrollment",
      "JOIN subscriptions sub ON sub.id=enrollment.subscription_id",
      "JOIN student_profile_identity_view student ON student.id=sub.student_profile_id",
      "WHERE enrollment.running_class_id=?",
      "AND sub.path_program_id=? AND sub.lifecycle='ACTIVE'",
      "AND sub.service_starts_on<=? AND student.status='ACTIVE'",
      "AND enrollment.effective_from_local_date<=?",
      "AND (enrollment.effective_until_exclusive_local_date IS NULL OR ?<enrollment.effective_until_exclusive_local_date)",
      "AND NOT EXISTS (SELECT 1 FROM subscription_pauses pause",
      "WHERE pause.subscription_id=sub.id AND pause.cancelled_at IS NULL",
      "AND pause.starts_on_local_date<=?",
      "AND (pause.ends_before_local_date IS NULL OR ?<pause.ends_before_local_date))",
      "UNION ALL",
      "SELECT grace.student_profile_id, student.display_name AS student_display_name,student.gender,student.birth_year,student.birth_month,student.birth_day,",
      "'RENEWAL_GRACE' AS source_type, grace.id AS source_id,",
      "predecessor.id AS subscription_id, enrollment.id AS enrollment_id",
      "FROM renewal_grace_authorizations grace",
      "JOIN student_profile_identity_view student ON student.id=grace.student_profile_id",
      "JOIN subscriptions predecessor ON predecessor.id=grace.predecessor_subscription_id",
      "JOIN enrollments enrollment ON enrollment.subscription_id=predecessor.id",
      "WHERE enrollment.running_class_id=? AND grace.path_program_id=?",
      "AND predecessor.path_program_id=?",
      "AND grace.revoked_at IS NULL AND student.status='ACTIVE'",
      "AND grace.valid_from_local_date<=? AND ?<grace.valid_until_exclusive_local_date",
      "AND enrollment.effective_from_local_date<=?",
      "AND (enrollment.effective_until_exclusive_local_date IS NULL OR ?<enrollment.effective_until_exclusive_local_date)",
      "ORDER BY student_display_name, student_profile_id, source_type, source_id",
    ].join("\n");
    const rows = (await this.db.prepare(sql).bind(
      runningClassId, pathProgramId, localDate, localDate, localDate, localDate, localDate,
      runningClassId, pathProgramId, pathProgramId, localDate, localDate, localDate, localDate,
    ).all<CandidateRow>()).results;

    const grouped = new Map<string, { displayName: string; sources: PlannedRosterSource[] }>();
    for (const row of rows) {
      remember(row);
      const source: PlannedRosterSource = {
        kind: row.source_type,
        id: row.source_id as CanonicalId,
        subscriptionId: parseCanonicalId<"subscription">(row.subscription_id),
        enrollmentId: parseCanonicalId<"enrollment">(row.enrollment_id),
      };
      const previous = grouped.get(row.student_profile_id);
      grouped.set(row.student_profile_id, {
        displayName: row.student_display_name,
        sources: [...(previous?.sources ?? []), source],
      });
    }
    return [...grouped.entries()].map(([studentId, value]) => ({
      status: value.sources.length === 1 ? "CANDIDATE" : "CONFLICT",
      studentProfileId: parseCanonicalId<"student_profile">(studentId),
      studentDisplayName: value.displayName,
      sources: value.sources,
    }));
  }
}
