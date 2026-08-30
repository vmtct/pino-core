import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import type { TermWeekId } from "../src/modules/operating-cycle/domain/operating-cycle";
import { WorkforceShiftOperationsService, type AvailabilityPolicyGate, type WorkforceShiftAuthorizer } from "../src/modules/workforce/application/shift-operations-service";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import type { ShiftTemplateId } from "../src/modules/workforce/domain/shift-operations";
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const centerRepository = new D1CenterRepository(db);
const centers = new CenterService(centerRepository);
const cycles = new OperatingCycleService(new D1OperatingCycleRepository(db), centers);
const policyCalls: Array<{ action: string; staffMemberId: string; termWeekId: string }> = [];
let policyAllowed = true;
const policy: AvailabilityPolicyGate = { decide: (input) => { policyCalls.push(input); return Promise.resolve(policyAllowed ? { allowed: true } : { allowed: false, reason: "CUTOFF" }); } };
let granted = new Set<string>();
let boEntitled = true;
const authorizer: WorkforceShiftAuthorizer = {
  authorizeSurface: (_principal, surface, _resource, proof) => { if (surface === "BO" && !boEntitled) return Promise.reject(forbidden()); if (surface === "TOS" && !proof?.active) return Promise.reject(forbidden("ACCESS_SURFACE_DENIED")); return Promise.resolve(); },
  authorize: (_principal, permission) => granted.has(permission) ? Promise.resolve() : Promise.reject(forbidden()),
};
let centerId: CanonicalId<"center">;
let otherCenterId: CanonicalId<"center">;
let staffId: CanonicalId<"staff_member">;
let otherStaffId: CanonicalId<"staff_member">;
let userId: CanonicalId<"access_user">;
let principal: AccessPrincipal;
let weekId: TermWeekId;
let raceWeekId: TermWeekId;
let planningWeekId: TermWeekId;
let templateId: ShiftTemplateId;
let service: WorkforceShiftOperationsService;

describe("Workforce shift operations", () => {
  beforeAll(async () => {
    centerId = (await ensureInitialCenter(centerRepository)).id;
    otherCenterId = createCanonicalId<"center">();
    const at = "2026-08-21T00:00:00.000Z";
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'shift-other','Other','Asia/Ho_Chi_Minh','active',?,?)`).bind(otherCenterId, at, at).run();
    staffId = await insertStaff("Shift Staff", "active");
    otherStaffId = await insertStaff("Other Staff", "active");
    userId = createCanonicalId<"access_user">();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffId, at, at).run();
    principal = { userId, staffMemberId: staffId, externalProvider: "cloudflare_access", externalSubject: "shift-user", email: "shift@example.com" };
    const term = await cycles.createTerm({ centerId, code: "SHIFT-TERM", displayName: "Shift Term", startDate: "2026-09-01", endDate: "2026-09-30" });
    weekId = (await cycles.createTermWeek({ termId: term.id, code: "W01", ordinal: 1, startDate: "2026-09-01", endDate: "2026-09-07", rhythmKey: "BUILD" })).id;
    raceWeekId = (await cycles.createTermWeek({ termId: term.id, code: "W02", ordinal: 2, startDate: "2026-09-08", endDate: "2026-09-14", rhythmKey: "BUILD" })).id;
    planningWeekId = (await cycles.createTermWeek({ termId: term.id, code: "W03", ordinal: 3, startDate: "2026-09-15", endDate: "2026-09-21", rhythmKey: "BUILD" })).id;
  });

  beforeEach(async () => {
    granted = new Set(["workforce.plan.view", "workforce.shift_template.manage", "workforce.assignment.assign", "workforce.availability.submit", "staff.schedule.view_self"]);
    boEntitled = true;
    policyAllowed = true;
    policyCalls.length = 0;
    service = new WorkforceShiftOperationsService(db, authorizer, cycles, policy, new StaffMemberService(db));
    const template = await service.createShiftTemplate(principal, { centerId, code: `SHIFT-${createCanonicalId().slice(-8)}`, displayLabel: "Evening", startLocalTime: "17:30", endLocalTime: "21:00" });
    templateId = template.id;
  });

  it("creates Center-scoped UUIDv7 templates, enforces code/time, and activates/deactivates", async () => {
    expect(isCanonicalId(templateId)).toBe(true);
    await expect(service.createShiftTemplate(principal, { centerId, code: "BAD-TIME", displayLabel: "Bad", startLocalTime: "21:00", endLocalTime: "17:30" })).rejects.toMatchObject({ code: "WORKFORCE_SHIFT_INVALID_INPUT" });
    const uniqueCode = `UNIQUE-${createCanonicalId().slice(-8)}`;
    await service.createShiftTemplate(principal, { centerId, code: uniqueCode, displayLabel: "One", startLocalTime: "08:00", endLocalTime: "09:00" });
    await expect(service.createShiftTemplate(principal, { centerId, code: uniqueCode, displayLabel: "Two", startLocalTime: "09:00", endLocalTime: "10:00" })).rejects.toMatchObject({ code: "WORKFORCE_SHIFT_CONFLICT" });
    await service.setShiftTemplateStatus(principal, centerId, templateId, "INACTIVE");
    expect((await service.getShiftTemplate(principal, centerId, templateId))?.status).toBe("INACTIVE");
    await service.setShiftTemplateStatus(principal, centerId, templateId, "ACTIVE");
    expect((await service.listShiftTemplates(principal, centerId)).every((item) => item.centerId === centerId)).toBe(true);
    await expect(db.prepare(`UPDATE workforce_shift_templates SET start_local_time='16:00' WHERE id=?`).bind(templateId).run()).rejects.toThrow(/WORKFORCE_SHIFT_TEMPLATE_IMMUTABLE/);
    await expect(db.prepare(`DELETE FROM workforce_shift_templates WHERE id=?`).bind(templateId).run()).rejects.toThrow(/WORKFORCE_SHIFT_TEMPLATE_DELETE_FORBIDDEN/);
  });

  it("keeps one own draft per StaffMember+TermWeek and invokes the policy gate", async () => {
    const first = await service.getOrCreateOwnAvailabilityDraft(principal, weekId);
    const second = await service.getOrCreateOwnAvailabilityDraft(principal, weekId);
    expect(first.id).toBe(second.id);
    expect(first.staffMemberId).toBe(staffId);
    expect(policyCalls.map((call) => call.action)).toEqual(["EDIT", "EDIT"]);
    const count = await db.prepare(`SELECT count(*) count FROM workforce_availability_submissions WHERE staff_member_id=? AND term_week_id=?`).bind(staffId, weekId).first<{ count: number }>();
    expect(count?.count).toBe(1);
  });

  it("replaces DRAFT items optimistically and rejects stale versions, dates, and Center mismatch", async () => {
    const draft = await service.getOrCreateOwnAvailabilityDraft(principal, weekId);
    const replaced = await service.replaceOwnAvailabilityItems(principal, draft.id, draft.version, [{ workDate: "2026-09-03", shiftTemplateId: templateId }]);
    expect(replaced.version).toBe(draft.version + 1);
    expect(replaced.items).toEqual([{ workDate: "2026-09-03", shiftTemplateId: templateId }]);
    await expect(service.replaceOwnAvailabilityItems(principal, draft.id, draft.version, [])).rejects.toMatchObject({ code: "WORKFORCE_AVAILABILITY_STALE_VERSION" });
    await expect(service.replaceOwnAvailabilityItems(principal, draft.id, replaced.version, [{ workDate: "2026-09-08", shiftTemplateId: templateId }])).rejects.toMatchObject({ code: "WORKFORCE_SHIFT_CONFLICT" });
    const foreign = await service.createShiftTemplate(principal, { centerId: otherCenterId, code: `FOREIGN-${createCanonicalId().slice(-8)}`, displayLabel: "Foreign", startLocalTime: "12:00", endLocalTime: "13:00" });
    await expect(service.replaceOwnAvailabilityItems(principal, draft.id, replaced.version, [{ workDate: "2026-09-04", shiftTemplateId: foreign.id }])).rejects.toMatchObject({ code: "WORKFORCE_SHIFT_CONFLICT" });
  });

  it("keeps concurrent same-version replacements fail-closed even when command timestamps collide", async () => {
    const fixed = new WorkforceShiftOperationsService(db, authorizer, cycles, policy, new StaffMemberService(db), () => new Date("2026-08-21T12:00:00.000Z"));
    const draft = await fixed.getOrCreateOwnAvailabilityDraft(principal, weekId);
    const competing = await fixed.createShiftTemplate(principal, { centerId, code: `RACE-${createCanonicalId().slice(-8)}`, displayLabel: "Race", startLocalTime: "08:00", endLocalTime: "09:00" });
    const results = await Promise.allSettled([
      fixed.replaceOwnAvailabilityItems(principal, draft.id, draft.version, [{ workDate: "2026-09-02", shiftTemplateId: templateId }]),
      fixed.replaceOwnAvailabilityItems(principal, draft.id, draft.version, [{ workDate: "2026-09-03", shiftTemplateId: competing.id }]),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const current = await fixed.getOwnAvailability(principal, weekId);
    expect(current?.items).toHaveLength(1);
    expect(["2026-09-02", "2026-09-03"]).toContain(current?.items[0]?.workDate);
  });

  it("fails closed on policy denial/inactive staff and makes SUBMITTED immutable with atomic audit", async () => {
    const draft = await service.getOrCreateOwnAvailabilityDraft(principal, weekId);
    policyAllowed = false;
    await expect(service.replaceOwnAvailabilityItems(principal, draft.id, draft.version, [])).rejects.toMatchObject({ code: "WORKFORCE_AVAILABILITY_POLICY_DENIED" });
    policyAllowed = true;
    const submitted = await service.submitOwnAvailability(createRequestContext("development"), principal, draft.id, draft.version);
    expect(submitted.status).toBe("SUBMITTED");
    await expect(service.replaceOwnAvailabilityItems(principal, draft.id, submitted.version, [])).rejects.toMatchObject({ code: "WORKFORCE_AVAILABILITY_IMMUTABLE" });
    const audit = await db.prepare(`SELECT actor_id FROM audit_events WHERE action='WORKFORCE_AVAILABILITY_SUBMITTED' AND subject_id=?`).bind(draft.id).first<{ actor_id: string }>();
    expect(audit?.actor_id).toBe(userId);
    await db.prepare(`UPDATE workforce_staff_members SET status='inactive' WHERE id=?`).bind(staffId).run();
    await expect(service.getOwnAvailability(principal, weekId)).rejects.toMatchObject({ code: "ACCESS_SURFACE_DENIED" });
    await db.prepare(`UPDATE workforce_staff_members SET status='active' WHERE id=?`).bind(staffId).run();
  });

  it("derives self target from principal and prevents another staff submission read", async () => {
    const otherUserId = createCanonicalId<"access_user">();
    const at = "2026-08-21T00:00:00.000Z";
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(otherUserId, otherStaffId, at, at).run();
    const otherPrincipal: AccessPrincipal = { userId: otherUserId, staffMemberId: otherStaffId, externalProvider: "cloudflare_access", externalSubject: "other", email: "other@example.com" };
    const own = await service.getOrCreateOwnAvailabilityDraft(principal, weekId);
    const other = await service.getOrCreateOwnAvailabilityDraft(otherPrincipal, weekId);
    expect(other.staffMemberId).toBe(otherStaffId);
    expect(other.id).not.toBe(own.id);
    await expect(service.replaceOwnAvailabilityItems(otherPrincipal, own.id, own.version, [])).rejects.toMatchObject({ code: "PLATFORM_NOT_FOUND" });
  });

  it("projects only submitted availability and bounded scheduling identity for BO", async () => {
    const draft = await service.getOrCreateOwnAvailabilityDraft(principal, planningWeekId);
    const replaced = await service.replaceOwnAvailabilityItems(principal, draft.id, draft.version, [{ workDate: "2026-09-17", shiftTemplateId: templateId }]);
    await service.submitOwnAvailability(createRequestContext("development"), principal, replaced.id, replaced.version);

    const otherPrincipal: AccessPrincipal = { userId: createCanonicalId<"access_user">(), staffMemberId: otherStaffId, externalProvider: "cloudflare_access", externalSubject: "planning-other", email: "planning-other@example.com" };
    const otherDraft = await service.getOrCreateOwnAvailabilityDraft(otherPrincipal, planningWeekId);
    await service.replaceOwnAvailabilityItems(otherPrincipal, otherDraft.id, otherDraft.version, [{ workDate: "2026-09-18", shiftTemplateId: templateId }]);

    const inactiveTemplate = await service.createShiftTemplate(principal, { centerId, code: `INACTIVE-${createCanonicalId().slice(-8)}`, displayLabel: "Inactive", startLocalTime: "09:00", endLocalTime: "10:00" });
    await service.setShiftTemplateStatus(principal, centerId, inactiveTemplate.id, "INACTIVE");
    const assignment = await service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: otherStaffId, centerId, workDate: "2026-09-18", shiftTemplateId: templateId, termWeekId: planningWeekId });

    const projection = await service.getWeeklyPlanningProjection(principal, { centerId, termWeekId: planningWeekId });
    expect(projection).toMatchObject({ centerId, termWeekId: planningWeekId, startDate: "2026-09-15", endDate: "2026-09-21" });
    expect(projection.availability.map((item) => item.staffMemberId)).toEqual([staffId]);
    expect(projection.availability.every((item) => item.status === "SUBMITTED")).toBe(true);
    expect(projection.templates.some((item) => item.id === templateId)).toBe(true);
    expect(projection.templates.some((item) => item.id === inactiveTemplate.id)).toBe(false);
    expect(projection.assignments.some((item) => item.id === assignment.id)).toBe(true);
    expect(projection.staff.find((item) => item.id === staffId)).toEqual({ id: staffId, displayLabel: "Shift Staff" });
    expect(Object.keys(projection.staff[0] ?? {}).sort()).toEqual(["displayLabel", "id"]);
  });

  it("keeps planner read permission separate from assignment mutation", async () => {
    granted = new Set(["workforce.plan.view"]);
    const projection = await service.getWeeklyPlanningProjection(principal, { centerId, termWeekId: weekId });
    expect(projection.centerId).toBe(centerId);
    await expect(service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: staffId, centerId, workDate: "2026-09-03", shiftTemplateId: templateId, termWeekId: weekId })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    await expect(service.getWeeklyPlanningProjection(principal, { centerId: otherCenterId, termWeekId: weekId })).rejects.toMatchObject({ code: "WORKFORCE_SHIFT_CONFLICT" });
  });

  it("rejects assignment to inactive Staff before persistence", async () => {
    await db.prepare(`UPDATE workforce_staff_members SET status='inactive' WHERE id=?`).bind(otherStaffId).run();
    await expect(service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: otherStaffId, centerId, workDate: "2026-09-03", shiftTemplateId: templateId, termWeekId: weekId })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_MEMBER_INACTIVE" });
    const count = await db.prepare(`SELECT count(*) count FROM workforce_shift_assignments WHERE staff_member_id=? AND work_date='2026-09-03'`).bind(otherStaffId).first<{ count: number }>();
    expect(count?.count).toBe(0);
    await db.prepare(`UPDATE workforce_staff_members SET status='active' WHERE id=?`).bind(otherStaffId).run();
  });

  it("creates attributed assignments with optional validated TermWeek and rejects duplicate/overlap", async () => {
    const assigned = await service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: staffId, centerId, workDate: "2026-09-03", shiftTemplateId: templateId, termWeekId: weekId });
    expect(isCanonicalId(assigned.id)).toBe(true);
    expect(assigned.assignedByUserId).toBe(userId);
    await expect(service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: staffId, centerId, workDate: "2026-09-03", shiftTemplateId: templateId })).rejects.toMatchObject({ code: "WORKFORCE_SHIFT_CONFLICT" });
    const overlap = await service.createShiftTemplate(principal, { centerId, code: `OVERLAP-${createCanonicalId().slice(-8)}`, displayLabel: "Overlap", startLocalTime: "20:30", endLocalTime: "22:00" });
    await expect(service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: staffId, centerId, workDate: "2026-09-03", shiftTemplateId: overlap.id })).rejects.toMatchObject({ code: "WORKFORCE_SHIFT_CONFLICT" });
    await expect(service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: otherStaffId, centerId, workDate: "2026-09-08", shiftTemplateId: templateId, termWeekId: weekId })).rejects.toMatchObject({ code: "WORKFORCE_SHIFT_CONFLICT" });
    const nonTerm = await service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: otherStaffId, centerId, workDate: "2026-10-01", shiftTemplateId: templateId });
    expect(nonTerm.termWeekId).toBeNull();
  });

  it("cancels rather than mutating history, then creates a linked correction with atomic audit", async () => {
    const old = await service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: otherStaffId, centerId, workDate: "2026-09-04", shiftTemplateId: templateId, termWeekId: weekId });
    const cancelled = await service.cancelAssignment(createRequestContext("development"), principal, old.id, "Operational correction", assignmentReplay());
    expect(cancelled).toMatchObject({ id: old.id, status: "CANCELLED", cancelledByUserId: userId, cancellationReason: "Operational correction" });
    const correctedTemplate = await service.createShiftTemplate(principal, { centerId, code: `CORRECT-${createCanonicalId().slice(-8)}`, displayLabel: "Corrected", startLocalTime: "15:00", endLocalTime: "17:00" });
    const corrected = await service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: otherStaffId, centerId, workDate: "2026-09-04", shiftTemplateId: correctedTemplate.id, termWeekId: weekId, replacesAssignmentId: old.id });
    expect(corrected.replacesAssignmentId).toBe(old.id);
    const actions = await db.prepare(`SELECT action FROM audit_events WHERE subject_id IN (?,?) ORDER BY action`).bind(old.id, corrected.id).all<{ action: string }>();
    expect(actions.results.map((row) => row.action)).toEqual(expect.arrayContaining(["WORKFORCE_SHIFT_ASSIGNMENT_CANCELLED", "WORKFORCE_SHIFT_ASSIGNMENT_CREATED"]));
    await expect(db.prepare(`UPDATE workforce_shift_assignments SET work_date='2026-09-05' WHERE id=?`).bind(old.id).run()).rejects.toThrow(/WORKFORCE_ASSIGNMENT_IMMUTABLE/);
  });

  it("emits one audit event for concurrent submit/cancel losers with identical timestamps", async () => {
    const fixed = new WorkforceShiftOperationsService(db, authorizer, cycles, policy, new StaffMemberService(db), () => new Date("2026-08-21T15:00:00.000Z"));
    const draft = await fixed.getOrCreateOwnAvailabilityDraft(principal, raceWeekId);
    const submitResults = await Promise.allSettled([
      fixed.submitOwnAvailability(createRequestContext("development"), principal, draft.id, draft.version),
      fixed.submitOwnAvailability(createRequestContext("development"), principal, draft.id, draft.version),
    ]);
    expect(submitResults.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(submitResults.filter((result) => result.status === "rejected")).toHaveLength(1);
    const submitAudit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_AVAILABILITY_SUBMITTED' AND subject_id=?`).bind(draft.id).first<{ count: number }>();
    expect(submitAudit?.count).toBe(1);
    await expect(db.prepare(`UPDATE workforce_availability_submissions SET status='DRAFT' WHERE id=?`).bind(draft.id).run()).rejects.toThrow(/WORKFORCE_AVAILABILITY_SUBMITTED_IMMUTABLE/);

    const assignment = await fixed.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: otherStaffId, centerId, workDate: "2026-09-06", shiftTemplateId: templateId, termWeekId: weekId });
    const cancelResults = await Promise.allSettled([
      fixed.cancelAssignment(createRequestContext("development"), principal, assignment.id, "First", assignmentReplay()),
      fixed.cancelAssignment(createRequestContext("development"), principal, assignment.id, "Second", assignmentReplay()),
    ]);
    expect(cancelResults.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(cancelResults.filter((result) => result.status === "rejected")).toHaveLength(1);
    const cancelAudit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_SHIFT_ASSIGNMENT_CANCELLED' AND subject_id=?`).bind(assignment.id).first<{ count: number }>();
    expect(cancelAudit?.count).toBe(1);
  });

  it("enforces own-schedule and separate BO entitlement/permission boundaries", async () => {
    await service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: staffId, centerId, workDate: "2026-09-05", shiftTemplateId: templateId, termWeekId: weekId });
    const own = await service.listOwnAssignments(principal, { centerId, startDate: "2026-09-01", endDate: "2026-09-07", termWeekId: weekId });
    expect(own.every((assignment) => assignment.staffMemberId === staffId)).toBe(true);
    granted.delete("staff.schedule.view_self");
    await expect(service.listOwnAssignments(principal, { centerId, startDate: "2026-09-01", endDate: "2026-09-07" })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    granted.add("staff.schedule.view_self");
    boEntitled = false;
    await expect(service.createAssignment(createRequestContext("development"), principal, { ...assignmentReplay(), staffMemberId: staffId, centerId, workDate: "2026-09-06", shiftTemplateId: templateId })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    boEntitled = true;
    granted.delete("workforce.assignment.assign");
    await expect(service.listAssignmentsForCenter(principal, { centerId, startDate: "2026-09-01", endDate: "2026-09-07" })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
  });
});

async function insertStaff(label: string, status: "active" | "inactive"): Promise<CanonicalId<"staff_member">> { const id = createCanonicalId<"staff_member">(); const at = "2026-08-21T00:00:00.000Z"; await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,?,?,?)`).bind(id,label,status,at,at).run(); return id; }
let replaySequence = 0;
function assignmentReplay() { const value = (++replaySequence).toString(16).padStart(64, "0"); return { idempotencyKeyHash: value, requestFingerprint: value }; }
function forbidden(code = "ACCESS_PERMISSION_DENIED") { return Object.assign(new Error("denied"), { code }); }
