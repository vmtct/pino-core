import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { SessionId } from "../../delivery/domain/session";
import { ExpectedRosterService } from "./expected-roster-service";

export interface LearningStaffDutyProjection {
  sessionId: SessionId;
  centerId: CenterId;
  workDate: string;
  scheduledEndsAt: string;
  attendanceSettled: boolean;
  diaryComplete: boolean;
  expectedCount: number;
  resolvedCount: number;
  presentCount: number;
}

interface OwnerSessionRow {
  id: string;
  center_id: string;
  local_date: string;
  scheduled_ends_at: string;
}

export class StaffDutyLearningProjectionService {
  private readonly rosters: ExpectedRosterService;

  constructor(private readonly db: D1Database) {
    this.rosters = new ExpectedRosterService(db);
  }

  async listOwnedSessions(input: {
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    workDate: string;
  }): Promise<LearningStaffDutyProjection[]> {
    const rows = (await this.db.prepare(`
      SELECT s.id,s.center_id,s.local_date,s.scheduled_ends_at
      FROM sessions s
      JOIN session_learning_owners o ON o.session_id=s.id
      WHERE o.staff_member_id=? AND s.center_id=? AND s.local_date=? AND s.status<>'CANCELLED'
      ORDER BY s.scheduled_starts_at,s.id
    `).bind(input.staffMemberId, input.centerId, input.workDate).all<OwnerSessionRow>()).results;

    const projections: LearningStaffDutyProjection[] = [];
    for (const row of rows) {
      const sessionId = parseCanonicalId<"session">(row.id);
      const roster = await this.rosters.project(sessionId);
      const evidence = deriveLearningStaffDutyEvidence(roster);
      projections.push({
        sessionId,
        centerId: parseCanonicalId<"center">(row.center_id),
        workDate: row.local_date,
        scheduledEndsAt: row.scheduled_ends_at,
        ...evidence,
      });
    }
    return projections;
  }
}

/**
 * Legacy Duty projection must never infer successful work from an empty or
 * unresolved roster. An explicitly approved zero-work outcome belongs to the
 * future Duty source contract (PAP-676), not Array.every on an empty set.
 */
export function deriveLearningStaffDutyEvidence(
  roster: Awaited<ReturnType<ExpectedRosterService["project"]>>,
): Pick<LearningStaffDutyProjection, "attendanceSettled" | "diaryComplete" | "expectedCount" | "resolvedCount" | "presentCount"> {
  const expectedIds = new Set(roster.entries.map((entry) => entry.studentProfileId));
  const resolvedIds = new Set(roster.resolvedParticipations.map((entry) => entry.studentProfileId));
  const hasRosterConflict = roster.entries.some((entry) => entry.status === "CONFLICT");
  const present = roster.resolvedParticipations.filter((entry) => entry.attendanceStatus === "PRESENT");

  // Without a positive, unambiguous expected roster there is no evidence that
  // every required student has been settled. Do not turn "nothing known" into done.
  const attendanceSettled = expectedIds.size > 0
    && !hasRosterConflict
    && roster.unresolvedRegistrations.length === 0
    && [...expectedIds].every((studentId) => resolvedIds.has(studentId));

  // An empty set of PRESENT students does not prove a Diary obligation was met.
  // Keep the legacy ACTIVE compatibility only until PAP-724/PAP-676 replace it.
  const diaryComplete = attendanceSettled
    && present.length > 0
    && present.every((entry) => entry.diaryId != null && entry.diaryRecordState === "ACTIVE");

  return {
    attendanceSettled,
    diaryComplete,
    expectedCount: expectedIds.size + roster.unresolvedRegistrations.length,
    resolvedCount: roster.resolvedParticipations.length,
    presentCount: present.length,
  };
}
