import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { StaffDutyBoardDeliveryContextProvider } from "../../delivery/application/staff-duty-board-context-provider";
import type { LearningSpaceId, RunningClassId } from "../../delivery/domain/topology";
import type { SessionId } from "../../delivery/domain/session";
import type { ShiftAssignmentId } from "../domain/shift-operations";
import type { StaffDutySpaceBoardItem } from "../domain/staff-duty-runtime";

interface ProjectionRow {
  instance_id: string;
  shift_assignment_id: string;
  definition_ref: string;
  target_id: string;
  source_id: string | null;
  responsibility_id: string | null;
  running_class_id: string | null;
  root_session_id: string | null;
  session_id: string | null;
}

export class StaffDutySpaceBoardProjectionService {
  constructor(
    private readonly db: D1Database,
    private readonly delivery: StaffDutyBoardDeliveryContextProvider,
  ) {}

  async list(input: {
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    workDate: string;
    shiftAssignmentId?: ShiftAssignmentId | null;
  }): Promise<StaffDutySpaceBoardItem[]> {
    const assignmentClause = input.shiftAssignmentId ? " AND d.shift_assignment_id=?" : "";
    const statement = this.db.prepare(`
      SELECT
        d.id instance_id,d.shift_assignment_id,d.definition_ref,d.target_id,
        src.id source_id,src.responsibility_id,src.running_class_id,
        src.root_session_id,src.session_id
      FROM workforce_staff_duty_instances d
      JOIN workforce_shift_assignments a ON a.id=d.shift_assignment_id AND a.status='ACTIVE'
      LEFT JOIN workforce_staff_duty_instance_sources src ON src.duty_instance_id=d.id
      WHERE d.staff_member_id=? AND d.center_id=? AND d.work_date=?${assignmentClause}
      ORDER BY d.definition_ref,d.target_id,d.id,src.id
    `);
    const bindings: unknown[] = [input.staffMemberId, input.centerId, input.workDate];
    if (input.shiftAssignmentId) bindings.push(input.shiftAssignmentId);
    const rows = (await statement.bind(...bindings).all<ProjectionRow>()).results;
    if (!rows.length) return [];

    const normalized = rows.map(normalizeRow);
    const context = await this.delivery.resolve({
      learningSpaceIds: normalized.map((row) => row.targetId),
      runningClassIds: normalized.map((row) => row.runningClassId),
      sessionIds: normalized.map((row) => row.sessionId),
    });
    const spaces = new Map(context.learningSpaces.map((row) => [row.id, row]));
    const runningClasses = new Map(context.runningClasses.map((row) => [row.id, row]));
    const sessions = new Map(context.sessions.map((row) => [row.id, row]));

    const grouped = new Map<string, typeof normalized>();
    for (const row of normalized) {
      const group = grouped.get(row.instanceId) ?? [];
      group.push(row);
      grouped.set(row.instanceId, group);
    }

    const results: StaffDutySpaceBoardItem[] = [];
    for (const group of grouped.values()) {
      const first = group[0]!;
      const space = spaces.get(first.targetId);
      if (!space) invalidProjection("Space duty Delivery context is unavailable");
      const sources = group.map((row) => {
        if (row.targetId !== first.targetId || row.shiftAssignmentId !== first.shiftAssignmentId || row.definitionRef !== first.definitionRef) {
          invalidProjection("Space duty instance provenance is internally inconsistent");
        }
        const runningClass = runningClasses.get(row.runningClassId);
        const session = sessions.get(row.sessionId);
        if (!runningClass || !session) invalidProjection("Space duty Delivery provenance is unavailable");
        if (session.rootSessionId !== row.rootSessionId
          || session.rootRunningClassId !== row.runningClassId
          || (session.runningClassId !== null && session.runningClassId !== row.runningClassId)
          || session.learningSpaceId !== row.targetId) {
          invalidProjection("Space duty Delivery provenance does not match the persisted duty source");
        }
        if (!runningClass.operationalName || !session.scheduledStartsLocal || !session.scheduledEndsLocal) {
          invalidProjection("Space duty Delivery presentation facts are incomplete");
        }
        return {
          sourceId: row.sourceId,
          responsibilityId: row.responsibilityId,
          runningClass: { id: row.runningClassId, operationalName: runningClass.operationalName },
          rootSessionId: row.rootSessionId,
          sessionId: row.sessionId,
          scheduledStartsLocal: session.scheduledStartsLocal,
          scheduledEndsLocal: session.scheduledEndsLocal,
        };
      });
      results.push({
        instanceId: first.instanceId,
        shiftAssignmentId: first.shiftAssignmentId,
        definitionRef: first.definitionRef,
        target: { type: "SPACE", id: first.targetId, displayName: space.displayName },
        timing: {
          startsLocal: sources.map((source) => source.scheduledStartsLocal).sort()[0]!,
          endsLocal: sources.map((source) => source.scheduledEndsLocal).sort().at(-1)!,
        },
        sources,
      });
    }
    return results;
  }
}

function normalizeRow(row: ProjectionRow) {
  if (!row.source_id || !row.responsibility_id || !row.running_class_id || !row.root_session_id || !row.session_id) {
    invalidProjection("Space duty provenance is incomplete");
  }
  return {
    instanceId: parseCanonicalId<"staff_duty_instance">(row.instance_id),
    shiftAssignmentId: parseCanonicalId<"shift_assignment">(row.shift_assignment_id),
    definitionRef: row.definition_ref,
    targetId: parseCanonicalId<"learning_space">(row.target_id) as LearningSpaceId,
    sourceId: parseCanonicalId<"staff_duty_instance_source">(row.source_id),
    responsibilityId: parseCanonicalId<"running_class_responsibility">(row.responsibility_id),
    runningClassId: parseCanonicalId<"running_class">(row.running_class_id) as RunningClassId,
    rootSessionId: parseCanonicalId<"session">(row.root_session_id) as SessionId,
    sessionId: parseCanonicalId<"session">(row.session_id) as SessionId,
  };
}

function invalidProjection(message: string): never {
  throw new DomainError({ code: ErrorCode.WorkforceTimekeepingConflict, message, category: "conflict", httpStatus: 409 });
}
