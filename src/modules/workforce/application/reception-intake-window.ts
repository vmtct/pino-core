import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import type { ShiftAssignmentId, ShiftTemplateId } from "../domain/shift-operations";
import type { ReceptionScheduledSlotReader } from "./reception-scheduled-slot-reader";
import type { WorkforceEffectiveWorkWindowService } from "./effective-work-window-service";

type IntakeScope = Readonly<{
  centerId: CenterId;
  workDate: string;
  shiftTemplateId: ShiftTemplateId;
  assignmentId: ShiftAssignmentId;
}>;

// PAP-2958 TOS Tiếp Tân. Internal precondition only. The caller supplies a
// trusted Center-local clock and checks intake permission independently.
// Re-resolve per request and recheck at commit, never cache this as a grant.
export async function hasCurrentReceptionWindow(
  slots: Pick<ReceptionScheduledSlotReader, "resolveOwnFrontDeskAssignment">,
  work: Pick<WorkforceEffectiveWorkWindowService, "resolve">,
  principal: AccessPrincipal,
  scope: IntakeScope,
  centerLocalMinute: () => string,
): Promise<boolean> {
  if (!principal.staffMemberId) return false;
  const {centerId, workDate, shiftTemplateId, assignmentId} = scope;
  const own = await slots.resolveOwnFrontDeskAssignment(principal, centerId, workDate, shiftTemplateId);
  if (!own || own.assignmentId !== assignmentId) return false;
  const key = own.slot.key;
  if (key.centerId !== centerId || key.workDate !== workDate || key.shiftTemplateId !== shiftTemplateId) return false;

  const projection = await work.resolve(assignmentId);
  if (projection.reconciliationRequired || projection.assignmentId !== assignmentId) return false;
  const now = centerLocalMinute();
  const valid = (value: string) => value.startsWith(workDate + "T") &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!valid(now)) return false;
  // Preserve gaps between teaching sessions. A template alone cannot extend coverage.
  return projection.windows.some(({startsLocal, endsLocal}) =>
    valid(startsLocal) && valid(endsLocal) && startsLocal <= now && now < endsLocal);
}
