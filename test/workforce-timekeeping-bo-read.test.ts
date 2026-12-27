import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { ManagerTimekeepingPage } from "../src/modules/workforce/application/timekeeping-manager-read-service";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
let founder: AccessPrincipal;
let scoped: AccessPrincipal;
let centerId: CanonicalId<"center">;
let otherCenterId: CanonicalId<"center">;
let staffId: CanonicalId<"staff_member">;
let historicalAssignmentId: CanonicalId<"shift_assignment">;
let historicalTemplateId: CanonicalId<"shift_template">;
let closedId: CanonicalId<"timekeeping_session">;
let openId: CanonicalId<"timekeeping_session">;

describe("WFM-TIME-BO F0 manager read plane", () => {
  beforeAll(async () => {
    const context = createRequestContext("development");
    const bootstrap = await ensureFounderBootstrap(db, context, "timekeeping-bo-founder@pino.invalid");
    founder = {
      userId: bootstrap.founderUserId,
      staffMemberId: null,
      externalProvider: "local_password",
      externalSubject: `local-password:${bootstrap.founderUserId}`,
      email: bootstrap.normalizedEmail,
    };
    await ensurePermissionRegistry(db, context);
    centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
    otherCenterId = createCanonicalId<"center">();
    const at = "2026-09-06T00:00:00.000Z";
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'wfm-time-bo-other','Other Timekeeping Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(otherCenterId, at, at).run();

    staffId = await insertStaff("Manager Read Staff");
    const historical = await insertAssignment(staffId, centerId, "2026-09-06", "08:00", "12:00");
    historicalAssignmentId = historical.assignmentId;
    historicalTemplateId = historical.templateId;
    closedId = await insertSession(staffId, centerId, historicalAssignmentId, "2026-09-06", "2026-09-06T01:00:00.000Z", "2026-09-06T04:30:00.000Z");
    openId = await insertSession(staffId, centerId, historicalAssignmentId, "2026-09-06", "2026-09-06T05:00:00.000Z", null);

    const userId = createCanonicalId<"access_user">();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at).run();
    const access = new AccessService(db);
    const roleId = await access.createRole(context, founder, {
      roleKey: `timekeeping-center-manager-${userId.slice(-8)}`,
      displayName: "Timekeeping Center Manager",
      permissionKeys: ["team.bo.access", "staff.timekeeping.view"],
    });
    await access.assignRole(context, founder, { userId, roleId, scopeType: "CENTER", scopeId: centerId });
    scoped = { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email: "timekeeping-center-manager@pino.invalid" };
  });

  it("returns exact OPEN/CLOSED attendance with bounded assignment summary and CLOSED duration", async () => {
    const response = await executeBoAccessAsPrincipal(env, {
      method: "GET",
      path: `workforce/timekeeping?centerId=${centerId}&workDate=2026-09-06`,
    }, founder);
    expect(response.status).toBe(200);
    const page = (response.body as { data: ManagerTimekeepingPage }).data;

    expect(page.nextCursor).toBeNull();
    expect(page.summary).toEqual({ totalSessions: 2, openSessions: 1, closedSessions: 1 });
    expect(page.data.map(row => row.id)).toEqual([openId, closedId]);
    expect(page.data[0]).toMatchObject({
      id: openId, staff: { id: staffId, displayLabel: "Manager Read Staff" }, centerId,
      workDate: "2026-09-06", status: "OPEN", checkOutAt: null, durationSeconds: null, anomalyFlags: [],
      assignment: { workDate: "2026-09-06", status: "ACTIVE", shift: { displayLabel: "BO Shift", startLocalTime: "08:00", endLocalTime: "12:00" } },
    });
    expect(page.data[1]).toMatchObject({ id: closedId, status: "CLOSED", durationSeconds: 12600, anomalyFlags: [] });
    expect(JSON.stringify(page)).not.toContain("cancellationReason");
    expect(JSON.stringify(page)).not.toContain("assignedByUserId");
    expect(JSON.stringify(page)).not.toContain("policyEvidence");
    expect(JSON.stringify(page)).not.toContain("ip");
  });

  it("shows only the latest Staff reason on its own session without changing payroll facts",async()=>{
    for (const day of ["07","08"]) {
      await db.prepare("INSERT INTO workforce_time_review_requests(id,session_id,requested_by,reason,created_at) VALUES(?,?,?,?,?)")
        .bind(crypto.randomUUID(),closedId,founder.userId,"Staff reason "+day,"2026-09-"+day+"T00:00:00.000Z").run();
    }
    const response=await executeBoAccessAsPrincipal(env,{method:"GET",path:"workforce/timekeeping?centerId="+centerId+"&workDate=2026-09-06"},scoped);
    const page=(response.body as {data:ManagerTimekeepingPage}).data;
    expect(page.data).toHaveLength(2);
    expect(page.data[0]!.latestReviewRequest).toBeUndefined();
    expect(page.data[1]!.latestReviewRequest).toEqual({reason:"Staff reason 08",createdAt:"2026-09-08T00:00:00.000Z"});
    expect(page.data[1]!.latestCorrection).toBeNull();
    expect(page.data[1]!.durationSeconds).toBe(12600);
  });

  it("returns only authorized active Centers for scoped Manager bootstrap", async () => {
    const scopedResponse = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping/centers" }, scoped);
    expect(scopedResponse.status).toBe(200);
    const scopedCenters = (scopedResponse.body as { data: Array<{ id: string; displayLabel: string }> }).data;
    expect(scopedCenters.map((center) => center.id)).toEqual([centerId]);

    const founderResponse = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping/centers" }, founder);
    expect(founderResponse.status).toBe(200);
    const founderCenters = (founderResponse.body as { data: Array<{ id: string; displayLabel: string }> }).data;
    expect(founderCenters.map((center) => center.id)).toEqual(expect.arrayContaining([centerId, otherCenterId]));
  });

  it("accepts millisecond-precision CLOSED timestamps for workDate and History range reads", async () => {
    const millisecondStaff = await insertStaff("Millisecond Precision Staff");
    const assignment = await insertAssignment(millisecondStaff, centerId, "2026-09-07", "08:00", "12:00");
    const sessionId = await insertSession(
      millisecondStaff,
      centerId,
      assignment.assignmentId,
      "2026-09-07",
      "2026-09-07T01:00:00.683Z",
      "2026-09-07T02:37:25.752Z",
    );

    for (const body of [
      { centerId, workDate: "2026-09-07" },
      { centerId, startDate: "2026-09-07", endDate: "2026-09-07" },
    ]) {
      const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body }, scoped);
      expect(response.status).toBe(200);
      const page = (response.body as { data: ManagerTimekeepingPage }).data;
      expect(page.data).toContainEqual(expect.objectContaining({ id: sessionId, status: "CLOSED", durationSeconds: 5845.069 }));
    }
  });

  it("supports status/staff filters and cursor pagination", async () => {
    const open = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body: { centerId, workDate: "2026-09-06", staffMemberId: staffId, status: "OPEN" } }, founder);
    expect(open.status).toBe(200);
    const openPage = (open.body as { data: ManagerTimekeepingPage }).data;
    expect(openPage.data).toHaveLength(1);
    expect(openPage.data[0]?.id).toBe(openId);

    const first = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body: { centerId, workDate: "2026-09-06", limit: 1 } }, founder);
    expect(first.status).toBe(200);
    const firstPage = (first.body as { data: ManagerTimekeepingPage }).data;
    expect(firstPage.data).toHaveLength(1);
    expect(firstPage.nextCursor).toBeTypeOf("string");
    const second = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body: { centerId, workDate: "2026-09-06", limit: 1, cursor: firstPage.nextCursor ?? undefined } }, founder);
    const secondPage = (second.body as { data: ManagerTimekeepingPage }).data;
    expect(secondPage.data.map(row => row.id)).toEqual([closedId]);
    expect(secondPage.summary).toEqual({ totalSessions: 2, openSessions: 1, closedSessions: 1 });

    const offsetPageResponse = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body: { centerId, workDate: "2026-09-06", limit: 1, offset: 1 } }, founder);
    expect(offsetPageResponse.status).toBe(200);
    const offsetPage = (offsetPageResponse.body as { data: ManagerTimekeepingPage }).data;
    expect(offsetPage.data.map(row => row.id)).toEqual([closedId]);
    expect(offsetPage.summary).toEqual({ totalSessions: 2, openSessions: 1, closedSessions: 1 });
  });

  it("projects legacy nullable assignment without relaxing new check-in authority", async () => {
    const legacyStaff = await insertStaff("Legacy Timekeeping Staff");
    const legacyId = await insertSession(legacyStaff, centerId, null, "2026-09-05", "2026-09-05T03:00:00.000Z", null);
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body: { centerId, workDate: "2026-09-05" } }, founder);
    expect(response.status).toBe(200);
    const page = (response.body as { data: ManagerTimekeepingPage }).data;
    expect(page.data).toContainEqual(expect.objectContaining({
      id: legacyId, assignmentId: null, assignment: null, anomalyFlags: ["MISSING_ASSIGNMENT"],
    }));
  });

  it("enforces CENTER-scoped BO authorization and rejects unauthorized foreign Center", async () => {
    const allowed = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body: { centerId, workDate: "2026-09-06" } }, scoped);
    expect(allowed.status).toBe(200);
    const denied = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body: { centerId: otherCenterId, workDate: "2026-09-06" } }, scoped);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
  });

  it("JCS02-TC04 keeps historical Assignment/Timekeeping readable after ShiftTemplate inactivation", async () => {
    const at = "2026-09-06T06:00:00.000Z";
    await db.prepare("UPDATE workforce_shift_templates SET status='INACTIVE',updated_at=? WHERE id=?").bind(at, historicalTemplateId).run();

    const response = await executeBoAccessAsPrincipal(env, {
      method: "GET",
      path: "workforce/timekeeping",
      body: { centerId, workDate: "2026-09-06" },
    }, founder);
    expect(response.status).toBe(200);
    const page = (response.body as { data: ManagerTimekeepingPage }).data;
    const historicalRows = page.data.filter((row) => row.assignmentId === historicalAssignmentId);
    expect(historicalRows).toHaveLength(2);
    expect(historicalRows.every((row) => row.assignment?.status === "ACTIVE")).toBe(true);
    expect(historicalRows.every((row) => row.assignment?.shift?.displayLabel === "BO Shift")).toBe(true);
    expect(historicalRows.some((row) => row.status === "OPEN")).toBe(true);
    expect(historicalRows.some((row) => row.status === "CLOSED")).toBe(true);
  });

  it("fails closed on invalid range/status and performs no attendance mutation", async () => {
    const before = await sessionSnapshot();
    for (const request of [
      { centerId, startDate: "2026-09-06", endDate: "2026-08-01" },
      { centerId, startDate: "2026-08-01", endDate: "2026-09-06" },
      { centerId, workDate: "2026-02-30" },
      { centerId, workDate: "2026-09-06", status: "BROKEN" },
      { centerId, workDate: "2026-09-06", offset: -1 },
      { centerId, workDate: "2026-09-06", offset: 1.5 },
      { centerId, workDate: "2026-09-06", offset: 1000001 },
      { centerId, workDate: "2026-09-06", offset: 1, cursor: "eyJjaGVja0luQXQiOiIyMDI2LTA5LTA2VDA1OjAwOjAwLjAwMFoiLCJpZCI6IjAxOTAwMDAwLTAwMDAtNzAwMC04MDAwLTAwMDAwMDAwMDAwIn0" },
    ]) {
      const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/timekeeping", body: request }, founder);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: { code: "WORKFORCE_TIMEKEEPING_INVALID_INPUT" } });
    }
    expect(await sessionSnapshot()).toEqual(before);
  });
});

async function insertStaff(label:string):Promise<CanonicalId<"staff_member">>{
  const id=createCanonicalId<"staff_member">(),at="2026-09-06T00:00:00.000Z";
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(id,label,at,at).run();
  return id;
}
async function insertAssignment(memberId:CanonicalId<"staff_member">,assignmentCenterId:CanonicalId<"center">,workDate:string,start:string,end:string){
  const templateId=createCanonicalId<"shift_template">(),assignmentId=createCanonicalId<"shift_assignment">(),at="2026-09-06T00:00:00.000Z";
  await db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'BO Shift',?,?,'ACTIVE',?,?)`).bind(templateId,assignmentCenterId,`BO-${templateId.slice(-8)}`,start,end,at,at).run();
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(assignmentId,memberId,assignmentCenterId,workDate,templateId,`${workDate}T${start}`,`${workDate}T${end}`,JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:templateId}),founder.userId,at,founder.userId,at,at,at).run();
  return { assignmentId, templateId };
}
async function insertSession(memberId:CanonicalId<"staff_member">,sessionCenterId:CanonicalId<"center">,assignmentId:CanonicalId<"shift_assignment">|null,workDate:string,checkInAt:string,checkOutAt:string|null){
  const id=createCanonicalId<"timekeeping_session">();
  await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)`).bind(id,memberId,sessionCenterId,assignmentId,workDate,checkInAt,checkInAt,checkInAt).run();
  if(checkOutAt){
    await db.prepare(`UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=?`).bind(checkOutAt,createCanonicalId<"workforce_mutation">(),checkOutAt,id).run();
  }
  return id;
}
async function sessionSnapshot(){
  return (await db.prepare(`SELECT id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at FROM workforce_timekeeping_sessions ORDER BY id`).all()).results;
}