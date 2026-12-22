/**
 * PAP-763 · Reception Operational Ready / Epic PAP-759 · SCH-OPENING-EVIDENCE.
 * Internal read resolver, not a transport or READY authorization/writer.
 * Existing PAP-1112 migration 0144 already defines WFM shift-slot identity as
 * (center_id, shift_template_id, work_date). Migration 0165 protects referenced
 * template time bounds and immutable scope/identity.
 */
import { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { validateIsoDate } from "../../operating-cycle/domain/operating-cycle";
import { isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import type { ShiftTemplateId } from "../domain/shift-operations";
import type { WorkforceShiftOperationsService } from "./shift-operations-service";

export type ReceptionScheduledSlot = Readonly<{
  kind: "WFM_SCHEDULED_RECEPTION_SLOT";
  key: Readonly<{ centerId: CenterId; workDate: string; shiftTemplateId: ShiftTemplateId }>;
  templateScope: "GLOBAL" | "CENTER";
  startLocalTime: string;
  endLocalTime: string;
  readyState: "NOT_READ";
  readyWriteAuthorization: "NOT_EVALUATED";
}>;

interface SlotRow {
  assignment_id: string;
  center_id: string;
  work_date: string;
  shift_template_id: string;
  scope_type: "GLOBAL" | "CENTER";
  start_local_time: string;
  end_local_time: string;
}

/**
 * Reuse the existing own-assignment authorization service (TOS entitlement,
 * staff.schedule.view_self, active Staff and selected Center). The second query
 * rechecks the authenticated user's own ACTIVE assignment and FRONT_DESK/CENTER
 * role against current storage. Never expose another staff member's assignment.
 * The structured tuple is an existing WFM logical slot key, NOT a generated UUID.
 * A caller must still authorize READY, check time and revalidate facts atomically
 * at the eventual write boundary. Reading a slot cannot establish readiness.
 */
export class ReceptionScheduledSlotReader {
  constructor(
    private readonly db: D1Database,
    private readonly ownSchedule: Pick<WorkforceShiftOperationsService, "listOwnAssignments">,
  ) {}

  async readOwnFrontDeskSlot(
    principal: AccessPrincipal,
    centerId: CenterId,
    workDate: string,
    shiftTemplateId: ShiftTemplateId,
  ): Promise<ReceptionScheduledSlot | null> {
    return (await this.resolveOwnFrontDeskAssignment(principal,centerId,workDate,shiftTemplateId))?.slot ?? null;
  }

  /** Server-only resolution; never project the assignment ID to the TOS client. */
  async resolveOwnFrontDeskAssignment(
    principal: AccessPrincipal, centerId: CenterId, workDate: string, shiftTemplateId: ShiftTemplateId,
  ): Promise<Readonly<{slot: ReceptionScheduledSlot; assignmentId: string}> | null> {
    validateIsoDate(workDate, "workDate");
    if (!isCanonicalId(centerId) || !isCanonicalId(shiftTemplateId)) {
      throw new TypeError("Canonical Center and Shift Template IDs required");
    }
    // Do not execute a new repository read if the existing service denies access.
    const own = await this.ownSchedule.listOwnAssignments(principal, {
      centerId, startDate: workDate, endDate: workDate,
    });
    const staffId = principal.staffMemberId;
    if (!staffId) return null;
    const candidates = own.filter(a => a.status === "ACTIVE" &&
      a.staffMemberId === staffId && a.centerId === centerId &&
      a.workDate === workDate && a.shiftTemplateId === shiftTemplateId);
    // Multiple active own rows for the same slot are inconsistent; fail closed.
    if (candidates.length !== 1) return null;
    const assignment = candidates[0];
    if (!assignment) return null;

    // Identity belongs to Access Control; never query its persistence here.
    await new AccessService(this.db).validatePrincipal(principal);

    const row = await this.db.prepare(`
      SELECT a.id assignment_id,a.center_id,a.work_date,a.shift_template_id,
        t.scope_type,CASE WHEN a.coverage_mode='CUSTOM_RANGE' THEN substr(a.effective_start_local,12,5) ELSE t.start_local_time END AS start_local_time,
        CASE WHEN a.coverage_mode='CUSTOM_RANGE' THEN substr(a.effective_end_local,12,5) ELSE t.end_local_time END AS end_local_time
      FROM workforce_shift_assignments a
      JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
      JOIN workforce_staff_members s ON s.id=a.staff_member_id AND s.status='active'
      JOIN centers c ON c.id=a.center_id AND c.status='active'
      WHERE a.id=? AND a.staff_member_id=? AND a.center_id=? AND a.work_date=?
        AND a.shift_template_id=? AND a.status='ACTIVE'
        AND ((t.scope_type='GLOBAL' AND t.center_id IS NULL)
          OR (t.scope_type='CENTER' AND t.center_id=a.center_id))
        AND EXISTS (
          SELECT 1 FROM workforce_shift_role_assignments r
          WHERE r.shift_assignment_id=a.id AND r.status='ACTIVE'
            AND r.role_type='FRONT_DESK' AND r.target_type='CENTER'
            AND r.target_id=a.center_id
        )
      LIMIT 1
    `).bind(assignment.id,staffId,centerId,workDate,shiftTemplateId).first<SlotRow>();

    if (!row || row.assignment_id !== assignment.id ||
      row.center_id !== centerId || row.work_date !== workDate ||
      row.shift_template_id !== shiftTemplateId ||
      (row.scope_type !== "GLOBAL" && row.scope_type !== "CENTER") ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.start_local_time) ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.end_local_time) ||
      row.end_local_time <= row.start_local_time) return null;

    const slot: ReceptionScheduledSlot = Object.freeze({
      kind: "WFM_SCHEDULED_RECEPTION_SLOT",
      key: Object.freeze({
        centerId: parseCanonicalId<"center">(row.center_id),
        workDate: row.work_date,
        shiftTemplateId: parseCanonicalId<"shift_template">(row.shift_template_id),
      }),
      templateScope: row.scope_type,
      startLocalTime: row.start_local_time,
      endLocalTime: row.end_local_time,
      readyState: "NOT_READ",
      readyWriteAuthorization: "NOT_EVALUATED",
    });
    return Object.freeze({slot,assignmentId:row.assignment_id});
  }
}
