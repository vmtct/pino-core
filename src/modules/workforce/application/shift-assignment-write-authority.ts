import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import type { TermWeekId } from "../../operating-cycle/domain/operating-cycle";
import type { ShiftAssignmentId, ShiftCoverageMode, ShiftTemplateId, ShiftTimeBasis } from "../domain/shift-operations";

export interface CanonicalAssignmentCreateInput {
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  shiftTemplateId: ShiftTemplateId;
  note?: string | null;
  timeBasis?: ShiftTimeBasis;
  coverageMode?: ShiftCoverageMode;
  effectiveStartLocal?: string | null;
  effectiveEndLocal?: string | null;
  coverageSource?: Readonly<Record<string, unknown>> | null;
  coverageDecidedByUserId?: CanonicalId<"access_user"> | null;
  coverageDecidedAt?: string | null;
  termWeekId?: TermWeekId | null;
  replacesAssignmentId?: ShiftAssignmentId | null;
  sourceKind?: "UNSCHEDULED_CHECKIN_EXCEPTION" | null;
  sourceId?: string | null;
}

export interface CanonicalAssignmentCreateGuard {
  sql: string;
  args: unknown[];
}

export function prepareCanonicalAssignmentCreate(
  db: D1Database,
  context: RequestContext,
  principal: AccessPrincipal,
  id: ShiftAssignmentId,
  input: CanonicalAssignmentCreateInput,
  at: string,
  guard?: CanonicalAssignmentCreateGuard,
): D1PreparedStatement[] {
  const sourceKind = input.sourceKind ?? null;
  const sourceId = input.sourceId ?? null;
  const event = createAuditEvent(context, "WORKFORCE_SHIFT_ASSIGNMENT_CREATED", "shift_assignment", id, {
    staffMemberId: input.staffMemberId,
    centerId: input.centerId,
    workDate: input.workDate,
    shiftTemplateId: input.shiftTemplateId,
    note: input.note ?? null,
    timeBasis: input.timeBasis ?? "SHIFT_TEMPLATE",
    coverageMode: input.coverageMode ?? "FULL_SHIFT",
    effectiveStartLocal: input.effectiveStartLocal ?? null,
    effectiveEndLocal: input.effectiveEndLocal ?? null,
    coverageSource: input.coverageSource ?? null,
    coverageDecidedByUserId: input.coverageDecidedByUserId ?? null,
    coverageDecidedAt: input.coverageDecidedAt ?? null,
    termWeekId: input.termWeekId ?? null,
    replacesAssignmentId: input.replacesAssignmentId ?? null,
    sourceKind,
    sourceId,
  }, { type: "user", id: principal.userId }, at);
  const predicate = guard?.sql ?? "1=1";
  const args = guard?.args ?? [];
  return [
    db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at,source_kind,source_id,note) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,'ACTIVE',?,?,NULL,NULL,NULL,NULL,?,?,?,?,?,? WHERE ${predicate}`).bind(id,input.staffMemberId,input.centerId,input.workDate,input.shiftTemplateId,input.timeBasis??"SHIFT_TEMPLATE",input.coverageMode??"FULL_SHIFT",input.effectiveStartLocal??null,input.effectiveEndLocal??null,input.coverageSource?JSON.stringify(input.coverageSource):null,input.coverageDecidedByUserId??null,input.coverageDecidedAt??null,input.termWeekId??null,principal.userId,at,input.replacesAssignmentId??null,at,at,sourceKind,sourceId,input.note??null,...args),
    db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_shift_assignments WHERE id=?)`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,id),
  ];
}
