import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type {
  OperationalResponsibilitySessionProvider,
  OperationalResponsibilitySessionSnapshot,
} from "../../delivery/application/operational-session-context-provider";
import type { LearningSpaceId, RunningClassId } from "../../delivery/domain/topology";
import type { CenterId } from "../../center/domain/center";
import type { ShiftAssignmentId, ShiftTemplateId } from "../domain/shift-operations";
import type { RunningClassResponsibilityId } from "../domain/shift-role-assignment";

export type OperationalSpaceTargetExclusionReason =
  | "RESPONSIBILITY_INACTIVE"
  | "ASSIGNMENT_INACTIVE"
  | "CANCELLED"
  | "WRONG_CENTER"
  | "WRONG_DATE"
  | "OUTSIDE_SHIFT"
  | "OUTSIDE_ASSIGNMENT_COVERAGE"
  | "MISSING_SPACE"
  | "REPLACEMENT_NOT_ACTIVE"
  | "AMBIGUOUS_REPLACEMENT";

export interface OperationalSpaceTargetProvenance {
  responsibilityId: RunningClassResponsibilityId;
  shiftAssignmentId: ShiftAssignmentId;
  shiftTemplateId: ShiftTemplateId;
  roleType: "TEACHER" | "TEACHING_ASSISTANT";
  runningClassId: RunningClassId;
  rootSessionId: CanonicalId<"session">;
  sessionId: CanonicalId<"session">;
  replacementForSessionId: CanonicalId<"session"> | null;
  replacementDepth: number;
  learningSpaceId: LearningSpaceId;
  centerId: CenterId;
  workDate: string;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
}

export interface OperationalSpaceTargetExclusion {
  sessionId: CanonicalId<"session">;
  rootSessionId: CanonicalId<"session">;
  reason: OperationalSpaceTargetExclusionReason;
}

export interface OperationalSpaceTargetResolution {
  responsibilityId: RunningClassResponsibilityId;
  shiftAssignmentId: ShiftAssignmentId;
  runningClassId: RunningClassId;
  centerId: CenterId;
  workDate: string;
  targets: OperationalSpaceTargetProvenance[];
  exclusions: OperationalSpaceTargetExclusion[];
}

interface ResponsibilityContextRow {
  responsibility_id: string;
  shift_assignment_id: string;
  role_type: "TEACHER" | "TEACHING_ASSISTANT";
  running_class_id: string;
  responsibility_status: "ACTIVE" | "CANCELLED";
  center_id: string;
  work_date: string;
  assignment_status: "ACTIVE" | "CANCELLED";
  shift_template_id: string;
  coverage_mode: string;
  effective_start_local: string | null;
  effective_end_local: string | null;
  start_local_time: string;
  end_local_time: string;
}

export class WorkforceOperationalSpaceTargetResolver {
  constructor(
    private readonly db: D1Database,
    private readonly sessions: OperationalResponsibilitySessionProvider,
  ) {}

  async resolve(responsibilityId: RunningClassResponsibilityId): Promise<OperationalSpaceTargetResolution> {
    const context = await this.context(responsibilityId);
    const base = {
      responsibilityId: parseCanonicalId<"running_class_responsibility">(context.responsibility_id),
      shiftAssignmentId: parseCanonicalId<"shift_assignment">(context.shift_assignment_id),
      runningClassId: parseCanonicalId<"running_class">(context.running_class_id),
      centerId: parseCanonicalId<"center">(context.center_id),
      workDate: context.work_date,
    };

    if (context.responsibility_status !== "ACTIVE") {
      return {
        ...base,
        targets: [],
        exclusions: [],
      };
    }
    if (context.assignment_status !== "ACTIVE") {
      return {
        ...base,
        targets: [],
        exclusions: [],
      };
    }

    const snapshots = await this.sessions.listForRunningClassWorkDate(base.runningClassId, base.workDate);
    const selected = selectOperationalLineage(snapshots, context);
    const targets: OperationalSpaceTargetProvenance[] = [];
    const exclusions: OperationalSpaceTargetExclusion[] = [...selected.exclusions];

    for (const session of selected.candidates) {
      const reason = exclusionReason(session, context);
      if (reason) {
        exclusions.push({ sessionId: session.id, rootSessionId: session.rootSessionId, reason });
        continue;
      }
      targets.push({
        responsibilityId: base.responsibilityId,
        shiftAssignmentId: base.shiftAssignmentId,
        shiftTemplateId: parseCanonicalId<"shift_template">(context.shift_template_id),
        roleType: context.role_type,
        runningClassId: base.runningClassId,
        rootSessionId: session.rootSessionId,
        sessionId: session.id,
        replacementForSessionId: session.replacementForSessionId,
        replacementDepth: session.replacementDepth,
        learningSpaceId: session.learningSpaceId!,
        centerId: base.centerId,
        workDate: base.workDate,
        scheduledStartsLocal: session.scheduledStartsLocal,
        scheduledEndsLocal: session.scheduledEndsLocal,
      });
    }

    targets.sort(compareTarget);
    exclusions.sort(compareExclusion);
    return { ...base, targets, exclusions };
  }

  private async context(responsibilityId: RunningClassResponsibilityId): Promise<ResponsibilityContextRow> {
    const row = await this.db.prepare(`
      SELECT
        r.id responsibility_id,r.shift_assignment_id,r.role_type,r.running_class_id,
        r.status responsibility_status,
        a.center_id,a.work_date,a.status assignment_status,a.shift_template_id,
        a.coverage_mode,a.effective_start_local,a.effective_end_local,
        t.start_local_time,t.end_local_time
      FROM workforce_running_class_responsibilities r
      JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id
      JOIN workforce_shift_templates t ON t.id=a.shift_template_id
      WHERE r.id=?
    `).bind(responsibilityId).first<ResponsibilityContextRow>();
    if (!row) {
      throw new DomainError({
        code: ErrorCode.NotFound,
        message: "RunningClass operational responsibility was not found",
        category: "not_found",
        httpStatus: 404,
      });
    }
    return row;
  }
}

function selectOperationalLineage(
  snapshots: readonly OperationalResponsibilitySessionSnapshot[],
  context: Pick<ResponsibilityContextRow, "center_id" | "work_date" | "running_class_id">,
): {
  candidates: OperationalResponsibilitySessionSnapshot[];
  exclusions: OperationalSpaceTargetExclusion[];
} {
  const byRoot = new Map<string, OperationalResponsibilitySessionSnapshot[]>();
  for (const snapshot of snapshots) {
    const group = byRoot.get(snapshot.rootSessionId) ?? [];
    group.push(snapshot);
    byRoot.set(snapshot.rootSessionId, group);
  }

  const candidates: OperationalResponsibilitySessionSnapshot[] = [];
  const exclusions: OperationalSpaceTargetExclusion[] = [];
  for (const group of byRoot.values()) {
    group.sort((a, b) => a.replacementDepth - b.replacementDepth || a.id.localeCompare(b.id));
    const root = group.find((session) => session.replacementDepth === 0);
    if (!root) continue;
    const byId = new Map(group.map((session) => [session.id, session]));
    const eligible = new Set<string>();
    eligible.add(root.id);
    for (const session of group) {
      if (session.id === root.id) continue;
      let current = session;
      let valid = true;
      const seen = new Set<string>([current.id]);
      while (valid && current.replacementForSessionId) {
        const parent = byId.get(current.replacementForSessionId);
        if (
          !parent
          || seen.has(parent.id)
          || parent.status !== "CANCELLED"
          || !matchesOperationalLineageContext(parent, context)
        ) {
          valid = false;
          break;
        }
        if (parent.id === root.id) break;
        seen.add(parent.id);
        current = parent;
      }
      if (valid && current.replacementForSessionId === root.id) eligible.add(session.id);
    }

    const liveEligible = group.filter((session) => eligible.has(session.id) && session.status !== "CANCELLED");
    if (liveEligible.length === 1) candidates.push(liveEligible[0]!);

    for (const session of group) {
      if (liveEligible.length === 1 && session.id === liveEligible[0]!.id) continue;
      const reason: OperationalSpaceTargetExclusionReason = session.status === "CANCELLED"
        ? "CANCELLED"
        : liveEligible.length > 1 && eligible.has(session.id)
          ? "AMBIGUOUS_REPLACEMENT"
          : "REPLACEMENT_NOT_ACTIVE";
      exclusions.push({ sessionId: session.id, rootSessionId: root.id, reason });
    }
  }
  return { candidates, exclusions };
}

function matchesOperationalLineageContext(
  session: OperationalResponsibilitySessionSnapshot,
  context: Pick<ResponsibilityContextRow, "center_id" | "work_date">,
): boolean {
  return session.centerId === context.center_id
    && session.localDate === context.work_date;
}

function exclusionReason(
  session: OperationalResponsibilitySessionSnapshot,
  context: ResponsibilityContextRow,
): OperationalSpaceTargetExclusionReason | null {
  if (session.status === "CANCELLED") return "CANCELLED";
  if (session.centerId !== context.center_id) return "WRONG_CENTER";
  if (session.localDate !== context.work_date) return "WRONG_DATE";
  const start = session.scheduledStartsLocal.slice(11, 16);
  const end = session.scheduledEndsLocal.slice(11, 16);
  if (start < context.start_local_time || end > context.end_local_time) return "OUTSIDE_SHIFT";
  if ((context.effective_start_local === null) !== (context.effective_end_local === null)) return "OUTSIDE_ASSIGNMENT_COVERAGE";
  if (context.coverage_mode !== "CUSTOM_RANGE" && context.effective_start_local && context.effective_end_local
    && (session.scheduledStartsLocal < context.effective_start_local || session.scheduledEndsLocal > context.effective_end_local)) {
    return "OUTSIDE_ASSIGNMENT_COVERAGE";
  }
  if (!session.learningSpaceId) return "MISSING_SPACE";
  return null;
}

function compareTarget(a: OperationalSpaceTargetProvenance, b: OperationalSpaceTargetProvenance): number {
  return a.scheduledStartsLocal.localeCompare(b.scheduledStartsLocal)
    || a.scheduledEndsLocal.localeCompare(b.scheduledEndsLocal)
    || a.sessionId.localeCompare(b.sessionId);
}

function compareExclusion(a: OperationalSpaceTargetExclusion, b: OperationalSpaceTargetExclusion): number {
  return a.rootSessionId.localeCompare(b.rootSessionId)
    || a.sessionId.localeCompare(b.sessionId)
    || a.reason.localeCompare(b.reason);
}
