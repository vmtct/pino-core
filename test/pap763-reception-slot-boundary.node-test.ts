/** PAP-763 · WFM Shift Evidence / Epic PAP-759 · SCH-OPENING-EVIDENCE.
 * Source-only negative guard; no operational OPEN, D1, Staff timekeeping or media.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertVerifiedReceptionOpeningSubject,
  type ReceptionCanonicalSlot,
  type ReceptionOpenedReceipt,
  type ReceptionEffectiveStaffAuthorization,
} from "../src/modules/workforce/domain/reception-operational-opening-contract";

const slot: ReceptionCanonicalSlot = {
  kind: "RECEPTION_OPERATIONAL_SLOT",
  source: "CORE_VERIFIED_SHARED_SLOT",
  slotId: "operating_slot_am_001",
  centerId: "center_cantho",
  localDate: "2026-11-14",
  eligibleShiftAssignmentIds: ["assignment_a", "assignment_b"],
};
const opening: ReceptionOpenedReceipt = {
  kind: "RECEPTION_OPERATIONAL_OPENED",
  source: "CORE_COMMITTED_RECEPTION_OPEN",
  openingReceiptId: "opened_reception_001",
  centerId: "center_cantho",
  localDate: "2026-11-14",
  slotId: "operating_slot_am_001",
  openedAt: "2026-11-14T02:00:00.000Z",
  openedByStaffId: "staff_a",
};
const actor: ReceptionEffectiveStaffAuthorization = {
  source: "CORE_VERIFIED_EFFECTIVE_FRONT_DESK",
  staffId: "staff_a",
  centerId: "center_cantho",
  localDate: "2026-11-14",
  shiftAssignmentId: "assignment_a",
  role: "FRONT_DESK",
  targetType: "CENTER",
  status: "ACTIVE",
};
const project = (
  s: ReceptionCanonicalSlot | null = slot,
  o: ReceptionOpenedReceipt | null = opening,
  a: ReceptionEffectiveStaffAuthorization | null = actor,
  center = "center_cantho",
) => assertVerifiedReceptionOpeningSubject(s, o, a, center);
const denied = (operation: () => unknown, code: string) =>
  assert.throws(operation, (err: unknown) => err instanceof Error && err.message === code);

void test("PAP-763 accepts a Core-authenticated shared reception slot, not a per-staff open", () => {
  const result = project();
  assert.deepEqual(result, {
    subjectType: "RECEPTION", openingState: "OPENED",
    centerId: "center_cantho", localDate: "2026-11-14",
    canonicalSlotId: "operating_slot_am_001",
    firstOpeningReceiptId: "opened_reception_001",
    openedAt: "2026-11-14T02:00:00.000Z", openedByStaffId: "staff_a",
  });
  assert.ok(Object.isFrozen(result));
  assert.ok(!("timekeepingSession" in result));
  assert.ok(!("reviewStatus" in result));
});

void test("PAP-763 co-staff can share the same operational slot without duplicating per-staff opens", () => {
  const coworkerReceipt: ReceptionOpenedReceipt = {...opening, openedByStaffId: "staff_b"};
  const coworker: ReceptionEffectiveStaffAuthorization = {
    ...actor, staffId: "staff_b", shiftAssignmentId: "assignment_b",
  };
  assert.equal(project(slot, coworkerReceipt, coworker).canonicalSlotId, slot.slotId);
  assert.equal(project().canonicalSlotId, slot.slotId);
  // Pure consistency must not allocate or count slots: remains Founder product decision.
});

void test("PAP-763 never confuses a Staff Assignment or shift clock-in with canonical slot OPEN", () => {
  denied(() => project(null), "CANONICAL_RECEPTION_SLOT_REQUIRED");
  denied(() => project({...slot, source: "PER_STAFF_ASSIGNMENT"} as unknown as ReceptionCanonicalSlot),
    "CANONICAL_RECEPTION_SLOT_REQUIRED");
  denied(() => project({...slot, slotId: "assignment_a"}), "INVALID_SHARED_SLOT");
  denied(() => project(slot, null), "RECEPTION_COMMITTED_OPEN_REQUIRED");
  denied(() => project(slot, {...opening, source: "STAFF_CHECK_IN"} as unknown as ReceptionOpenedReceipt),
    "RECEPTION_COMMITTED_OPEN_REQUIRED");
});

void test("PAP-763 rejects Center, day, or slot mismatch at both subject and actor", () => {
  denied(() => project(slot, opening, actor, "center_other"), "CROSS_CENTER_DENIED");
  denied(() => project(slot, {...opening, centerId: "center_other"}), "RECEPTION_SLOT_OPEN_MISMATCH");
  denied(() => project(slot, {...opening, localDate: "2026-11-15"}), "RECEPTION_SLOT_OPEN_MISMATCH");
  denied(() => project(slot, {...opening, slotId: "operating_slot_pm_001"}), "RECEPTION_SLOT_OPEN_MISMATCH");
  denied(() => project(slot, opening, {...actor, centerId: "center_other"}),
    "FRONT_DESK_STAFF_SLOT_MISMATCH");
  denied(() => project(slot, opening, {...actor, localDate: "2026-11-15"}),
    "FRONT_DESK_STAFF_SLOT_MISMATCH");
});

void test("PAP-763 requires actual effective CENTER Front Desk assignment for recorded opener", () => {
  denied(() => project(slot, opening, null), "VERIFIED_FRONT_DESK_ASSIGNMENT_REQUIRED");
  denied(() => project(slot, opening, {...actor, role: "TEACHER"} as unknown as ReceptionEffectiveStaffAuthorization),
    "VERIFIED_FRONT_DESK_ASSIGNMENT_REQUIRED");
  denied(() => project(slot, opening, {...actor, status: "CANCELLED"} as unknown as ReceptionEffectiveStaffAuthorization),
    "VERIFIED_FRONT_DESK_ASSIGNMENT_REQUIRED");
  denied(() => project(slot, opening, {...actor, targetType: "SESSION"} as unknown as ReceptionEffectiveStaffAuthorization),
    "VERIFIED_FRONT_DESK_ASSIGNMENT_REQUIRED");
  denied(() => project(slot, opening, {...actor, shiftAssignmentId: "assignment_other"}),
    "FRONT_DESK_STAFF_SLOT_MISMATCH");
  denied(() => project(slot, opening, {...actor, staffId: "staff_other"}),
    "FRONT_DESK_STAFF_SLOT_MISMATCH");
});

void test("PAP-763 must fail closed on malformed slot provenance, dates or identifiers", () => {
  denied(() => project({...slot, eligibleShiftAssignmentIds: []}), "INVALID_SHARED_SLOT");
  denied(() => project({...slot, eligibleShiftAssignmentIds: ["assignment_a", "assignment_a"]}),
    "INVALID_SHARED_SLOT");
  denied(() => project({...slot, localDate: "2026-02-30"}), "INVALID_SHARED_SLOT");
  denied(() => project(slot, {...opening, openedAt: "2026-11-14"}), "INVALID_RECEPTION_OPEN_RECEIPT");
  denied(() => project(slot, {...opening, openingReceiptId: ""}), "INVALID_RECEPTION_OPEN_RECEIPT");
  denied(() => project(slot, opening, actor, ""), "SELECTED_CENTER_REQUIRED");
});

void test("PAP-763 does not impose one-per-day cardinality without Founder approval", () => {
  const pmSlot: ReceptionCanonicalSlot = {
    ...slot, slotId: "operating_slot_pm_001",
    eligibleShiftAssignmentIds: ["assignment_b"],
  };
  const pmOpening: ReceptionOpenedReceipt = {
    ...opening, openingReceiptId: "opened_reception_002",
    slotId: "operating_slot_pm_001", openedByStaffId: "staff_b",
  };
  const pmActor: ReceptionEffectiveStaffAuthorization = {
    ...actor, staffId: "staff_b", shiftAssignmentId: "assignment_b",
  };
  const am = project();
  const pm = project(pmSlot, pmOpening, pmActor);
  assert.notEqual(am.canonicalSlotId, pm.canonicalSlotId);
  assert.equal(am.localDate, pm.localDate);
  // Validating both receipts does NOT authorize dual slots; issuer still absent.
});
