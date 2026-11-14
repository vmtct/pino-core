/**
 * PAP-763 · Reception Operational Ready — once per Center Shift Template occurrence
 * Epic PAP-759 · Class Opening Evidence (SCH-OPENING-EVIDENCE)
 *
 * PURE DISCOVERY / F2 SOURCE ONLY.
 * Founder's unit of readiness is ONE Center Reception operational READY
 * for each actual Shift Template occurrence, never per Staff shift assignment.
 *
 * The current WFM domain has ShiftTemplate.id plus StaffShiftAssignment
 * (centerId, workDate, shiftTemplateId) and ShiftRoleAssignment, but no
 * dedicated committed operational occurrence issuer. This helper correlates
 * those repository-read facts into a NON-CANONICAL CANDIDATE; it does not
 * create an occurrence, grant authorization, mint a slot ID or write READY.
 * Its callers must not pass untrusted browser inputs as verified Core facts.
 */
export type ReceptionTemplateRead = Readonly<{
  templateId: string;
  scopeType: "GLOBAL" | "CENTER";
  templateCenterId: string | null;
  currentStartLocalTime: string;
  currentEndLocalTime: string;
}>;

export type ReceptionAssignmentRoleRead = Readonly<{
  assignmentId: string;
  staffId: string;
  centerId: string;
  workDate: string;
  shiftTemplateId: string;
  assignmentStatus: "ACTIVE" | "CANCELLED";
  roleType: "FRONT_DESK" | "SHIFT_LEADER" | "TEACHER";
  roleStatus: "ACTIVE" | "CANCELLED";
  roleTargetType: "CENTER" | "SESSION";
  roleTargetId: string;
}>;

export type ReceptionShiftTemplateCandidate = Readonly<{
  kind: "RECEPTION_SHIFT_TEMPLATE_OCCURRENCE_CANDIDATE";
  authority: "NON_CANONICAL_UNISSUED";
  readyState: "UNKNOWN_NO_OPERATIONAL_READY_RECEIPT";
  centerId: string;
  localDate: string;
  shiftTemplateId: string;
  templateScope: "GLOBAL" | "CENTER";
  currentTemplateTimeBounds: Readonly<{
    startLocalTime: string;
    endLocalTime: string;
    historicalSnapshotVerified: false;
  }>;
  candidateAssignmentIds: readonly string[];
  // These booleans cannot be promoted to TRUE by a client-side caller.
  requiresActualOccurrenceIssuer: true;
  requiresReadyTimeEffectiveActorAuth: true;
}>;

export class ReceptionCandidateError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "ReceptionCandidateError";
  }
}
function deny(code: string): never {
  throw new ReceptionCandidateError(code);
}
const goodId = (value: string): boolean =>
  typeof value === "string" && value.length > 0 && value.length <= 160 &&
  value.trim() === value && /^[a-zA-Z0-9_-]+$/.test(value);
const goodDate = (value: string): boolean => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const goodTime = (value: string): boolean =>
  typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

/**
 * Correlate already repository-resolved FRONT_DESK role assignments for a
 * single Center + date + Shift Template. Groups are intentionally not READY
 * records. They must be promoted only by a future Core-issued actual
 * operational occurrence AND atomic authenticated READY writer.
 *
 * Multiple different templates (including overlapping time windows) should
 * be passed separately; we do NOT silently merge them based on clock time.
 */
export function deriveReceptionShiftTemplateCandidate(
  selectedAuthorizedCenterId: string,
  localDate: string,
  template: ReceptionTemplateRead | null,
  roleAssignments: readonly ReceptionAssignmentRoleRead[],
): ReceptionShiftTemplateCandidate {
  if (!goodId(selectedAuthorizedCenterId) || !goodDate(localDate)) {
    deny("SELECTED_CENTER_AND_OPERATING_DATE_REQUIRED");
  }
  if (!template || !goodId(template.templateId) ||
      (template.scopeType !== "CENTER" && template.scopeType !== "GLOBAL") ||
      (template.scopeType === "CENTER" && template.templateCenterId !== selectedAuthorizedCenterId) ||
      (template.scopeType === "GLOBAL" && template.templateCenterId !== null) ||
      !goodTime(template.currentStartLocalTime) || !goodTime(template.currentEndLocalTime) ||
      template.currentEndLocalTime <= template.currentStartLocalTime) {
    deny("RECEPTION_TEMPLATE_SCOPE_OR_TIME_INVALID");
  }
  // Keep the readonly element type; direct Array.isArray narrows it to any[].
  const arrayShapeOK = (value: unknown): boolean => Array.isArray(value);
  if (!arrayShapeOK(roleAssignments) || roleAssignments.length === 0) {
    deny("ACTIVE_FRONT_DESK_ASSIGNMENT_REQUIRED");
  }
  const knownAssignments = new Set<string>();
  for (const item of roleAssignments) {
    if (!item || !goodId(item.assignmentId) || !goodId(item.staffId) ||
        !goodId(item.centerId) || !goodId(item.shiftTemplateId) || !goodId(item.roleTargetId) ||
        !goodDate(item.workDate)) {
      deny("INVALID_RECEPTION_ASSIGNMENT_PROJECTION");
    }
    if (item.centerId !== selectedAuthorizedCenterId ||
        item.workDate !== localDate || item.shiftTemplateId !== template.templateId ||
        item.roleTargetId !== selectedAuthorizedCenterId) {
      deny("RECEPTION_ASSIGNMENT_CORRELATION_MISMATCH");
    }
    if (item.assignmentStatus !== "ACTIVE" ||
        item.roleStatus !== "ACTIVE" ||
        item.roleType !== "FRONT_DESK" || item.roleTargetType !== "CENTER") {
      deny("ACTIVE_FRONT_DESK_ASSIGNMENT_REQUIRED");
    }
    if (knownAssignments.has(item.assignmentId)) deny("DUPLICATE_RECEPTION_ASSIGNMENT");
    knownAssignments.add(item.assignmentId);
  }

  return Object.freeze({
    kind: "RECEPTION_SHIFT_TEMPLATE_OCCURRENCE_CANDIDATE",
    authority: "NON_CANONICAL_UNISSUED",
    readyState: "UNKNOWN_NO_OPERATIONAL_READY_RECEIPT",
    centerId: selectedAuthorizedCenterId,
    localDate,
    shiftTemplateId: template.templateId,
    templateScope: template.scopeType,
    currentTemplateTimeBounds: Object.freeze({
      startLocalTime: template.currentStartLocalTime,
      endLocalTime: template.currentEndLocalTime,
      historicalSnapshotVerified: false,
    }),
    candidateAssignmentIds: Object.freeze([...knownAssignments].sort()),
    requiresActualOccurrenceIssuer: true,
    requiresReadyTimeEffectiveActorAuth: true,
  });
}
