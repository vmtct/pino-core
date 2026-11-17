/**
 * PAP-763 · WFM Shift Evidence Discovery
 * Epic PAP-759 · Class Opening Evidence (SCH-OPENING-EVIDENCE)
 *
 * PREP ONLY: a typed, fail-closed boundary between per-Staff Workforce
 * assignments and a Center-wide Reception operational opening.
 * There is NOT YET a canonical Core shared-slot producer or OPEN writer.
 * The caller MUST supply repository-authenticated sources; do not pass
 * browser payloads here or claim that the literal "CORE_VERIFIED" is auth.
 *
 * Slot cardinality/overlap and number of daily operating openings are
 * Founder product decisions. This contract never invents those policies.
 * No timekeeping, wages, Duty, class-OPEN or photo review is mutated here.
 */

export type ReceptionCanonicalSlot = Readonly<{
  kind: "RECEPTION_OPERATIONAL_SLOT";
  source: "CORE_VERIFIED_SHARED_SLOT";
  slotId: string;
  centerId: string;
  localDate: string;
  eligibleShiftAssignmentIds: readonly string[];
}>;

export type ReceptionOpenedReceipt = Readonly<{
  kind: "RECEPTION_OPERATIONAL_OPENED";
  source: "CORE_COMMITTED_RECEPTION_OPEN";
  openingReceiptId: string;
  centerId: string;
  localDate: string;
  slotId: string;
  openedAt: string;
  openedByStaffId: string;
}>;

export type ReceptionEffectiveStaffAuthorization = Readonly<{
  source: "CORE_VERIFIED_EFFECTIVE_FRONT_DESK";
  staffId: string;
  centerId: string;
  localDate: string;
  shiftAssignmentId: string;
  role: "FRONT_DESK";
  targetType: "CENTER";
  status: "ACTIVE";
}>;

export type VerifiedReceptionOpeningSubject = Readonly<{
  subjectType: "RECEPTION";
  openingState: "OPENED";
  centerId: string;
  localDate: string;
  canonicalSlotId: string;
  firstOpeningReceiptId: string;
  openedAt: string;
  openedByStaffId: string;
}>;

export class ReceptionOpeningContractError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "ReceptionOpeningContractError";
  }
}

function fail(code: string): never { throw new ReceptionOpeningContractError(code); }
const idOK = (id: string): boolean =>
  typeof id === "string" && id.length > 0 && id.trim() === id &&
  id.length < 160 && !/\s|[:/\\]/u.test(id);
const localDateOK = (value: string): boolean => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};
const instantOK = (value: string): boolean =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
  !Number.isNaN(Date.parse(value));

/**
 * Assert consistency ONLY for trusted Core repository records.
 * The source of truth MUST issue slotId independently from any individual
 * shiftAssignmentId, timekeeping session or staff/Center selection widget.
 * This does not prove any of the supplied records are genuine by itself.
 */
export function assertVerifiedReceptionOpeningSubject(
  slot: ReceptionCanonicalSlot | null,
  opening: ReceptionOpenedReceipt | null,
  opener: ReceptionEffectiveStaffAuthorization | null,
  selectedAuthorizedCenterId: string,
): VerifiedReceptionOpeningSubject {
  if (!idOK(selectedAuthorizedCenterId)) fail("SELECTED_CENTER_REQUIRED");
  if (!slot || slot.kind !== "RECEPTION_OPERATIONAL_SLOT" ||
      slot.source !== "CORE_VERIFIED_SHARED_SLOT") fail("CANONICAL_RECEPTION_SLOT_REQUIRED");
  if (!idOK(slot.slotId) || !idOK(slot.centerId) ||
      !localDateOK(slot.localDate) ||
      !Array.isArray(slot.eligibleShiftAssignmentIds) ||
      slot.eligibleShiftAssignmentIds.length === 0 ||
      !slot.eligibleShiftAssignmentIds.every(idOK) ||
      new Set(slot.eligibleShiftAssignmentIds).size !== slot.eligibleShiftAssignmentIds.length ||
      slot.eligibleShiftAssignmentIds.includes(slot.slotId)) fail("INVALID_SHARED_SLOT");
  if (selectedAuthorizedCenterId !== slot.centerId) fail("CROSS_CENTER_DENIED");
  if (!opening || opening.kind !== "RECEPTION_OPERATIONAL_OPENED" ||
      opening.source !== "CORE_COMMITTED_RECEPTION_OPEN") fail("RECEPTION_COMMITTED_OPEN_REQUIRED");
  if (![opening.openingReceiptId, opening.centerId, opening.slotId, opening.openedByStaffId].every(idOK) ||
      !localDateOK(opening.localDate) || !instantOK(opening.openedAt)) fail("INVALID_RECEPTION_OPEN_RECEIPT");
  if (opening.centerId !== slot.centerId || opening.localDate !== slot.localDate ||
      opening.slotId !== slot.slotId) fail("RECEPTION_SLOT_OPEN_MISMATCH");
  if (!opener || opener.source !== "CORE_VERIFIED_EFFECTIVE_FRONT_DESK" ||
      opener.role !== "FRONT_DESK" || opener.targetType !== "CENTER" ||
      opener.status !== "ACTIVE") fail("VERIFIED_FRONT_DESK_ASSIGNMENT_REQUIRED");
  if (![opener.staffId, opener.centerId, opener.shiftAssignmentId].every(idOK) ||
      !localDateOK(opener.localDate) ||
      opener.centerId !== slot.centerId || opener.localDate !== slot.localDate ||
      opener.staffId !== opening.openedByStaffId ||
      !slot.eligibleShiftAssignmentIds.includes(opener.shiftAssignmentId)) {
    fail("FRONT_DESK_STAFF_SLOT_MISMATCH");
  }
  return Object.freeze({
    subjectType: "RECEPTION",
    openingState: "OPENED",
    centerId: slot.centerId,
    localDate: slot.localDate,
    canonicalSlotId: slot.slotId,
    firstOpeningReceiptId: opening.openingReceiptId,
    openedAt: opening.openedAt,
    openedByStaffId: opening.openedByStaffId,
  });
}
