/** PAP-763 · Reception Operational Ready / Epic PAP-759 · SCH-OPENING-EVIDENCE.
 * Candidate correlation only. No official Core occurrence/READY/permission.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deriveReceptionShiftTemplateCandidate,
  type ReceptionTemplateRead,
  type ReceptionAssignmentRoleRead,
} from "../src/modules/workforce/domain/reception-shift-template-candidate";

const canTho: ReceptionTemplateRead = {
  templateId: "shift_am", scopeType: "CENTER", templateCenterId: "can_tho",
  currentStartLocalTime: "08:00", currentEndLocalTime: "12:00",
};
const staffA: ReceptionAssignmentRoleRead = {
  assignmentId: "assign_001", staffId: "staff_001", centerId: "can_tho",
  workDate: "2026-11-14", shiftTemplateId: "shift_am",
  assignmentStatus: "ACTIVE", roleType: "FRONT_DESK", roleStatus: "ACTIVE",
  roleTargetType: "CENTER", roleTargetId: "can_tho",
};
const staffB: ReceptionAssignmentRoleRead = {
  ...staffA, assignmentId: "assign_002", staffId: "staff_002",
};
const candidate = (
  center = "can_tho", date = "2026-11-14",
  template: ReceptionTemplateRead | null = canTho,
  assignments: readonly ReceptionAssignmentRoleRead[] = [staffA, staffB],
) => deriveReceptionShiftTemplateCandidate(center, date, template, assignments);
const fails = (act: () => unknown, code: string) =>
  assert.throws(act, (error: unknown) => error instanceof Error && error.message === code);

void test("PAP-763 two co-assigned Front Desk staff share one noncanonical template-date candidate", () => {
  const result = candidate();
  assert.equal(result.kind, "RECEPTION_SHIFT_TEMPLATE_OCCURRENCE_CANDIDATE");
  assert.equal(result.authority, "NON_CANONICAL_UNISSUED");
  assert.equal(result.readyState, "UNKNOWN_NO_OPERATIONAL_READY_RECEIPT");
  assert.deepEqual(result.candidateAssignmentIds, ["assign_001", "assign_002"]);
  assert.equal(result.centerId, "can_tho");
  assert.equal(result.localDate, "2026-11-14");
  assert.equal(result.shiftTemplateId, "shift_am");
  assert.equal(result.requiresActualOccurrenceIssuer, true);
  assert.equal(result.requiresReadyTimeEffectiveActorAuth, true);
  assert.equal(result.currentTemplateTimeBounds.historicalSnapshotVerified, false);
  assert.ok(!("canonicalSlotId" in result));
  assert.ok(!("openingReceiptId" in result));
  assert.ok(!("isReady" in result));
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.candidateAssignmentIds));
});

void test("PAP-763 group is deterministic independent of staff assignment input order", () => {
  assert.deepEqual(candidate("can_tho", "2026-11-14", canTho, [staffB, staffA]), candidate());
});

void test("PAP-763 two distinct templates on same Center/day remain distinct candidates even if overlapping", () => {
  const other: ReceptionTemplateRead = {...canTho, templateId: "shift_mid",
    currentStartLocalTime: "10:00", currentEndLocalTime: "14:00"};
  const ref = {...staffA, assignmentId: "assign_mid", shiftTemplateId: "shift_mid"};
  const a = candidate("can_tho", "2026-11-14", canTho, [staffA]);
  const b = candidate("can_tho", "2026-11-14", other, [ref]);
  assert.notEqual(a.shiftTemplateId, b.shiftTemplateId);
  assert.equal(a.centerId, b.centerId);
  assert.equal(a.localDate, b.localDate);
  assert.notDeepEqual(a.currentTemplateTimeBounds, b.currentTemplateTimeBounds);
});

void test("PAP-763 GLOBAL definition reused at two Centers never creates a shared operational READY", () => {
  const global: ReceptionTemplateRead = {
    ...canTho, scopeType: "GLOBAL", templateCenterId: null,
  };
  const b = {...staffA, assignmentId: "assign_other", staffId: "staff_other",
    centerId: "other_center", roleTargetId: "other_center"};
  const aCandidate = candidate("can_tho", "2026-11-14", global, [staffA]);
  const bCandidate = candidate("other_center", "2026-11-14", global, [b]);
  assert.equal(aCandidate.shiftTemplateId, bCandidate.shiftTemplateId);
  assert.notEqual(aCandidate.centerId, bCandidate.centerId);
  assert.equal(aCandidate.templateScope, "GLOBAL");
});

void test("PAP-763 same Template and Center on different dates is a different candidate", () => {
  const next = candidate("can_tho", "2026-11-15", canTho,
    [{...staffA, workDate: "2026-11-15"}]);
  assert.notEqual(next.localDate, candidate().localDate);
  assert.equal(next.shiftTemplateId, candidate().shiftTemplateId);
});

void test("PAP-763 fail closed on cross-Center, wrong day, template and role target mismatch", () => {
  fails(() => candidate("can_tho", "2026-11-14", canTho,
    [{...staffA, centerId: "other_center"}]), "RECEPTION_ASSIGNMENT_CORRELATION_MISMATCH");
  fails(() => candidate("can_tho", "2026-11-14", canTho,
    [{...staffA, workDate: "2026-11-15"}]), "RECEPTION_ASSIGNMENT_CORRELATION_MISMATCH");
  fails(() => candidate("can_tho", "2026-11-14", canTho,
    [{...staffA, shiftTemplateId: "another_template"}]), "RECEPTION_ASSIGNMENT_CORRELATION_MISMATCH");
  fails(() => candidate("can_tho", "2026-11-14", canTho,
    [{...staffA, roleTargetId: "other_center"}]), "RECEPTION_ASSIGNMENT_CORRELATION_MISMATCH");
});

void test("PAP-763 rejects inactive, non-Front Desk, per-session roles and duplicate assignment", () => {
  fails(() => candidate("can_tho", "2026-11-14", canTho, []), "ACTIVE_FRONT_DESK_ASSIGNMENT_REQUIRED");
  fails(() => candidate("can_tho", "2026-11-14", canTho, [
    {...staffA, assignmentStatus: "CANCELLED"}]), "ACTIVE_FRONT_DESK_ASSIGNMENT_REQUIRED");
  fails(() => candidate("can_tho", "2026-11-14", canTho, [
    {...staffA, roleStatus: "CANCELLED"}]), "ACTIVE_FRONT_DESK_ASSIGNMENT_REQUIRED");
  fails(() => candidate("can_tho", "2026-11-14", canTho, [
    {...staffA, roleType: "TEACHER"}]), "ACTIVE_FRONT_DESK_ASSIGNMENT_REQUIRED");
  fails(() => candidate("can_tho", "2026-11-14", canTho, [
    {...staffA, roleTargetType: "SESSION"}]), "ACTIVE_FRONT_DESK_ASSIGNMENT_REQUIRED");
  fails(() => candidate("can_tho", "2026-11-14", canTho, [staffA, {...staffA}]),
    "DUPLICATE_RECEPTION_ASSIGNMENT");
});

void test("PAP-763 rejects wrong template scope, invalid time and invalid Center/date", () => {
  fails(() => candidate("can_tho", "2026-11-14", {...canTho, templateCenterId: "other_center"}),
    "RECEPTION_TEMPLATE_SCOPE_OR_TIME_INVALID");
  fails(() => candidate("can_tho", "2026-11-14", {...canTho, scopeType: "GLOBAL"}),
    "RECEPTION_TEMPLATE_SCOPE_OR_TIME_INVALID");
  fails(() => candidate("can_tho", "2026-11-14", {...canTho, currentEndLocalTime: "08:00"}),
    "RECEPTION_TEMPLATE_SCOPE_OR_TIME_INVALID");
  fails(() => candidate("can_tho", "2026-11-14", {...canTho, currentStartLocalTime: "25:00"}),
    "RECEPTION_TEMPLATE_SCOPE_OR_TIME_INVALID");
  fails(() => candidate("", "2026-11-14"), "SELECTED_CENTER_AND_OPERATING_DATE_REQUIRED");
  fails(() => candidate("can_tho", "2026-02-30"), "SELECTED_CENTER_AND_OPERATING_DATE_REQUIRED");
  fails(() => candidate("can_tho", "2026-11-14", null), "RECEPTION_TEMPLATE_SCOPE_OR_TIME_INVALID");
});
