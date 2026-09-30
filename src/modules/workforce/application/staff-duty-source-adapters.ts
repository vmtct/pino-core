import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { StaffDutyGateContext, StaffDutyObligation, StaffDutyObligationSource } from "../domain/staff-duty";
import { WorkforceEffectiveWorkWindowService } from "./effective-work-window-service";
import type {
  StaffDutyAcknowledgementRepository,
  StaffDutyBriefing,
  StaffDutyBriefingSource,
} from "../domain/staff-duty-runtime";

interface AssignmentBriefingRow {
  assignment_id: string;
  shift_code: string;
  shift_label: string;
}

export class WorkforceShiftBriefingSource implements StaffDutyBriefingSource {
  constructor(private readonly db: D1Database) {}

  async getBriefing(input: {
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    workDate: string;
  }): Promise<StaffDutyBriefing | null> {
    const rows = (await this.db.prepare(`
      SELECT a.id assignment_id,t.code shift_code,t.display_label shift_label
      FROM workforce_shift_assignments a
      JOIN workforce_shift_templates t ON t.id=a.shift_template_id
      WHERE a.staff_member_id=? AND a.center_id=? AND a.work_date=? AND a.status='ACTIVE'
      ORDER BY t.start_local_time,a.id
    `).bind(input.staffMemberId, input.centerId, input.workDate).all<AssignmentBriefingRow>()).results;
    if (!rows.length) return null;
    const timing = new WorkforceEffectiveWorkWindowService(this.db);
    const projections = await Promise.all(rows.map(async (row) => ({ row, work: await timing.resolve(parseCanonicalId<"shift_assignment">(row.assignment_id)) })));
    const revisionPayload = JSON.stringify(projections.map(({row,work}) => ({
      assignmentId: row.assignment_id,
      code: row.shift_code,
      label: row.shift_label,
      timeBasis: work.timeBasis,
      windows: work.windows,
      reconciliationRequired: work.reconciliationRequired,
    })));
    const revision = await sha256(revisionPayload);
    const briefingRef = `shift:${input.centerId}:${input.workDate}`;
    return {
      briefingRef,
      revision,
      staffMemberId: input.staffMemberId,
      centerId: input.centerId,
      workDate: input.workDate,
      items: projections.map(({row,work}) => ({
        key: `assignment:${row.assignment_id}`,
        label: work.timeBasis === "TEACHING_SESSIONS" ? `${row.shift_label} · Theo giờ lớp` : row.shift_label,
        value: work.reconciliationRequired
          ? "Cần xử lý lịch lớp"
          : work.windows.map((window) => `${window.startsLocal.slice(11,16)}–${window.endsLocal.slice(11,16)}`).join(", "),
        sourceDomain: "WORKFORCE",
        sourceRef: row.assignment_id,
        critical: true,
      })),
    };
  }
}

export class StaffDutyAcknowledgementObligationSource implements StaffDutyObligationSource {
  readonly sourceDomain = "WORKFORCE";

  constructor(
    private readonly briefings: StaffDutyBriefingSource,
    private readonly acknowledgements: StaffDutyAcknowledgementRepository,
  ) {}

  async listForGate(context: StaffDutyGateContext): Promise<ReadonlyArray<StaffDutyObligation>> {
    if (context.action !== "CHECK_IN") return [];
    const briefing = await this.briefings.getBriefing(context);
    if (!briefing) return [];
    const acknowledgement = await this.acknowledgements.find({
      staffMemberId: context.staffMemberId,
      centerId: context.centerId,
      workDate: context.workDate,
      briefingRef: briefing.briefingRef,
      briefingRevision: briefing.revision,
    });
    return [{
      obligationId: `briefing:${briefing.briefingRef}:${briefing.revision}`,
      action: "CHECK_IN",
      kind: "ACKNOWLEDGEMENT",
      type: "SHIFT_BRIEFING_ACKNOWLEDGEMENT",
      sourceDomain: this.sourceDomain,
      sourceRef: briefing.briefingRef,
      status: acknowledgement ? "SATISFIED" : "PENDING",
      blocking: true,
      requiredBy: "SHIFT_START",
      resolvedAt: acknowledgement?.acknowledgedAt ?? null,
      resolutionRef: acknowledgement?.id ?? null,
    }];
  }
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface LearningStaffDutyProjectionProvider {
  listOwnedSessions(input: {
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    workDate: string;
  }): Promise<ReadonlyArray<{
    sessionId: string;
    scheduledEndsAt: string;
    attendanceSettled: boolean;
    diaryComplete: boolean;
  }>>;
}

export class LearningStaffDutyObligationSource implements StaffDutyObligationSource {
  readonly sourceDomain = "LEARNING";

  constructor(
    private readonly projections: LearningStaffDutyProjectionProvider,
    private readonly attendanceDueMinutes = 10,
    private readonly diaryDueMinutes = 30,
  ) {}

  async listForGate(context: StaffDutyGateContext): Promise<ReadonlyArray<StaffDutyObligation>> {
    if (context.action === "CHECK_IN" || !context.timekeepingSessionId) return [];
    const sessions = await this.projections.listOwnedSessions(context);
    const obligations: StaffDutyObligation[] = [];
    for (const session of sessions) {
      const attendanceMilestone = `session:${session.sessionId}:attendance`;
      const diaryMilestone = `session:${session.sessionId}:diary`;
      if (!context.milestoneRef || context.milestoneRef === attendanceMilestone) {
        obligations.push(this.attendance(context, session, attendanceMilestone));
      }
      if (!context.milestoneRef || context.milestoneRef === diaryMilestone) {
        obligations.push(this.diary(context, session, diaryMilestone));
      }
    }
    return obligations;
  }

  private attendance(
    context: StaffDutyGateContext,
    session: { sessionId: string; scheduledEndsAt: string; attendanceSettled: boolean },
    milestoneRef: string,
  ): StaffDutyObligation {
    return {
      obligationId: milestoneRef,
      action: "TIMED_MILESTONE",
      kind: "SETTLEMENT",
      timekeepingSessionId: context.timekeepingSessionId!,
      type: "LEARNING_SESSION_ATTENDANCE_SETTLEMENT",
      sourceDomain: this.sourceDomain,
      sourceRef: `session:${session.sessionId}:attendance`,
      status: session.attendanceSettled ? "SATISFIED" : "PENDING",
      blocking: false,
      requiredBy: "LEARNING_OWNER",
      requiredAt: session.scheduledEndsAt,
      dueAt: plusMinutes(session.scheduledEndsAt, this.attendanceDueMinutes),
      blockingAt: null,
      milestoneRef,
      resolvedAt: null,
      resolutionRef: session.attendanceSettled ? `session:${session.sessionId}:attendance-settled` : null,
    };
  }

  private diary(
    context: StaffDutyGateContext,
    session: { sessionId: string; scheduledEndsAt: string; diaryComplete: boolean },
    milestoneRef: string,
  ): StaffDutyObligation {
    return {
      obligationId: milestoneRef,
      action: "TIMED_MILESTONE",
      kind: "SUBMISSION",
      timekeepingSessionId: context.timekeepingSessionId!,
      type: "CLASSROOM_DIARY_COMPLETION",
      sourceDomain: this.sourceDomain,
      sourceRef: `session:${session.sessionId}:diary`,
      status: session.diaryComplete ? "SATISFIED" : "PENDING",
      blocking: false,
      requiredBy: "LEARNING_OWNER",
      requiredAt: session.scheduledEndsAt,
      dueAt: plusMinutes(session.scheduledEndsAt, this.diaryDueMinutes),
      blockingAt: null,
      milestoneRef,
      resolvedAt: null,
      resolutionRef: session.diaryComplete ? `session:${session.sessionId}:diary-complete` : null,
    };
  }
}

function plusMinutes(value: string, minutes: number): string {
  return new Date(Date.parse(value) + minutes * 60_000).toISOString();
}
