import { env } from "cloudflare:test";
import { WorkforceStaffDutyService } from "../src/modules/workforce/application/staff-duty-orchestration-service";
import { WorkforceStaffDutyGateService } from "../src/modules/workforce/application/staff-duty-gate-service";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { CenterTimeContextAdapter } from "../src/modules/workforce/application/center-time-context-adapter";
import type { WorkforceShiftAuthorizer } from "../src/modules/workforce/application/shift-operations-service";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import { WorkforceTimekeepingService, type TimekeepingPresenceBridge } from "../src/modules/workforce/application/timekeeping-service";
import { SessionService } from "../src/modules/delivery/application/session-service";
import type { ShiftAssignmentId } from "../src/modules/workforce/domain/shift-operations";
import type { CenterTimeContextProvider } from "../src/modules/workforce/domain/timekeeping";
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const centerRepository = new D1CenterRepository(db);
const centerService = new CenterService(centerRepository);
const centerTime = new CenterTimeContextAdapter(centerService);
let centerId: CanonicalId<"center">;
let otherCenterId: CanonicalId<"center">;
let staffId: CanonicalId<"staff_member">;
let otherStaffId: CanonicalId<"staff_member">;
let userId: CanonicalId<"access_user">;
let principal: AccessPrincipal;
let now: Date;
let granted: Set<string>;
let service: WorkforceTimekeepingService;

const authorizer: WorkforceShiftAuthorizer = {
  authorizeSurface: (_principal, surface, _resource, proof) => surface === "TOS" && !proof?.active ? Promise.reject(forbidden("ACCESS_SURFACE_DENIED")) : Promise.resolve(),
  authorize: (_principal, permission) => granted.has(permission) ? Promise.resolve() : Promise.reject(forbidden()),
};

describe("Workforce timekeeping", () => {
  beforeAll(async () => {
    centerId = (await ensureInitialCenter(centerRepository)).id;
    otherCenterId = createCanonicalId<"center">();
    const at = "2026-08-21T00:00:00.000Z";
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'timekeeping-other','Other','UTC','active',?,?)`).bind(otherCenterId, at, at).run();
    staffId = await insertStaff("Timekeeping Staff", "active");
    otherStaffId = await insertStaff("Other Timekeeping Staff", "active");
    userId = createCanonicalId<"access_user">();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffId, at, at).run();
    principal = { userId, staffMemberId: staffId, externalProvider: "local_password", externalSubject: "timekeeping-user", email: "timekeeping@example.com" };
  });

  beforeEach(() => {
    now = new Date("2026-08-21T18:30:00.000Z");
    granted = new Set(["staff.timekeeping.record_self", "staff.timekeeping.view_self"]);
    service = new WorkforceTimekeepingService(db, authorizer, new StaffMemberService(db), centerTime, () => now);
  });

  it("creates an assigned UUIDv7 OPEN session with UTC instant and Center-local work_date", async () => {
    const assignmentId = await activeAssignment();
    const session = await service.checkInSelf(context(), principal, centerId, assignmentId);
    expect(isCanonicalId(session.id)).toBe(true);
    expect(session).toMatchObject({ staffMemberId: staffId, centerId, assignmentId, status: "OPEN", checkInAt: "2026-08-21T18:30:00.000Z", workDate: "2026-08-22" });
    await closeCurrent();
  });

  it("records physical check-in even when teaching Session windows require Manager reconciliation", async () => {
    const { assignmentId, sessionId } = await insertTeachingTimeAssignment();
    await service.checkInSelf(context(), principal, centerId, assignmentId);
    await closeCurrent();
    await new SessionService(db).cancel(context(), sessionId, {
      expectedVersion: 1,
      cancelledByUserId: userId,
      reason: "Teaching schedule cancelled",
    });
    const physicalCheckIn = await service.checkInSelf(context(), principal, centerId, assignmentId);
    expect(physicalCheckIn).toMatchObject({ status: "OPEN", staffMemberId: staffId, assignmentId });
    await closeCurrent();
  });

  it("commits physical presence, audit and replay even if Session coverage is cancelled during presence-bridge evaluation", async () => {
    await db.prepare(`UPDATE workforce_shift_assignments SET status='CANCELLED',cancelled_by_user_id=?,cancelled_at=?,cancellation_reason='test cleanup',cancellation_mutation_id=?,updated_at=? WHERE staff_member_id=? AND work_date='2026-08-22' AND status='ACTIVE'`).bind(userId,now.toISOString(),createCanonicalId<"workforce_mutation">(),now.toISOString(),staffId).run();
    const { assignmentId, sessionId } = await insertTeachingTimeAssignment();
    await db.prepare(`CREATE TABLE IF NOT EXISTS wftb_presence_probe(id TEXT PRIMARY KEY)`).run();
    await db.prepare(`DELETE FROM wftb_presence_probe`).run();
    const beforeAudit = await db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_CHECKED_IN'`).first<{count:number}>();
    const replay = { idempotencyKeyHash:"a".repeat(64), requestFingerprint:"b".repeat(64) };
    let cancelled = false;
    const presence:TimekeepingPresenceBridge = {
      planCheckIn: async () => {
        if (!cancelled) {
          cancelled = true;
          await new SessionService(db).cancel(context(), sessionId, { expectedVersion: 1, cancelledByUserId: userId, reason: "Cancelled before attendance commit" });
        }
        return [db.prepare("INSERT INTO wftb_presence_probe(id) VALUES(?)").bind(createCanonicalId())];
      },
      planCheckOut: () => Promise.resolve([]),
    };
    const racing = new WorkforceTimekeepingService(db, authorizer, new StaffMemberService(db), centerTime, () => now, presence);
    const checkedIn = await racing.checkInSelf(context(), principal, centerId, assignmentId, replay);
    expect(checkedIn).toMatchObject({ assignmentId, staffMemberId: staffId, status: "OPEN" });
    const [persisted,afterAudit,receipt,probe] = await Promise.all([
      db.prepare(`SELECT COUNT(*) count FROM workforce_timekeeping_sessions WHERE assignment_id=?`).bind(assignmentId).first<{count:number}>(),
      db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_CHECKED_IN'`).first<{count:number}>(),
      db.prepare(`SELECT COUNT(*) count FROM command_receipts WHERE command_scope='workforce.timekeeping.check-in' AND idempotency_key_hash=?`).bind(replay.idempotencyKeyHash).first<{count:number}>(),
      db.prepare(`SELECT COUNT(*) count FROM wftb_presence_probe`).first<{count:number}>(),
    ]);
    expect(persisted?.count).toBe(1);
    expect(afterAudit?.count).toBe((beforeAudit?.count ?? 0) + 1);
    expect(receipt?.count).toBe(1);
    expect(probe?.count).toBe(1);
    const replayed = await racing.checkInSelf(context(), principal, centerId, assignmentId, replay);
    expect(replayed.id).toBe(checkedIn.id);
    await closeCurrent();
  });

  it("converges legacy no-key check-in/out retries by canonical session state", async () => {
    const assignmentId = await activeAssignment();
    const firstIn = await service.checkInSelf(context(), principal, centerId, assignmentId, undefined, true);
    const retryIn = await service.checkInSelf(context(), principal, centerId, assignmentId, undefined, true);
    expect(retryIn.id).toBe(firstIn.id);
    now = new Date(now.valueOf() + 60_000);
    const firstOut = await service.checkOutSelf(context(), principal, undefined, true);
    const retryOut = await service.checkOutSelf(context(), principal, undefined, true);
    expect(retryOut.id).toBe(firstOut.id);
    expect(retryOut.status).toBe("CLOSED");
  });

  it("fails closed when the canonical Center timezone is unavailable", async () => {
    const unavailable: CenterTimeContextProvider = { getCenterTimeContext: () => Promise.resolve(null) };
    const noTime = new WorkforceTimekeepingService(db, authorizer, new StaffMemberService(db), unavailable, () => now);
    const assignmentId = await activeAssignment();
    await expect(noTime.checkInSelf(context(), principal, centerId, assignmentId)).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CENTER_TIME_UNAVAILABLE" });
  });
  it("denies inactive staff and never accepts a client-selected staff target", async () => {
    const assignmentId = await activeAssignment();
    await db.prepare(`UPDATE workforce_staff_members SET status='inactive' WHERE id=?`).bind(staffId).run();
    await expect(service.checkInSelf(context(), principal, centerId, assignmentId)).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    await expect(service.checkOutSelf(context(), principal)).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    await db.prepare(`UPDATE workforce_staff_members SET status='active' WHERE id=?`).bind(staffId).run();
    const session = await service.checkInSelf(context(), principal, centerId, assignmentId);
    expect(session.staffMemberId).toBe(staffId);
    await closeCurrent();
  });

  it("ignores retired Center TIMEKEEPING_ELIGIBILITY v2 deny while preserving ACL on both commands", async () => {
    const streamId = createCanonicalId<"policy_stream">();
    const v1 = createCanonicalId<"policy_version">();
    const v2 = createCanonicalId<"policy_version">();
    const at = "2026-08-21T00:00:00.000Z";
    await db.batch([
      db.prepare("INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'workforce','TIMEKEEPING_ELIGIBILITY','CENTER',?,4,?,?)").bind(streamId, centerId, at, userId),
      db.prepare("INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,supersedes_version_id,publish_mutation_id) VALUES(?,?,1,'PUBLISHED',?,?,?, ?,?,'historical allow',NULL,?)").bind(v1,streamId,at,"2026-08-21T18:00:00.000Z",JSON.stringify({allowedActions:["CHECK_IN","CHECK_OUT"]}),userId,at,createCanonicalId<"policy_mutation">()),
      db.prepare("INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,supersedes_version_id,publish_mutation_id) VALUES(?,?,2,'PUBLISHED',?,NULL,?, ?,?,'historical deny',?,?)").bind(v2,streamId,"2026-08-21T18:00:00.000Z",JSON.stringify({allowedActions:[]}),userId,at,v1,createCanonicalId<"policy_mutation">()),
    ]);
    expect((await db.prepare("SELECT payload_json FROM policy_versions WHERE id=?").bind(v2).first<{payload_json:string}>())?.payload_json).toBe(JSON.stringify({allowedActions:[]}));
    const assignmentId = await activeAssignment();
    granted.delete("staff.timekeeping.record_self");
    await expect(service.checkInSelf(context(), principal, centerId, assignmentId)).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    granted.add("staff.timekeeping.record_self");
    const opened = await service.checkInSelf(context(), principal, centerId, assignmentId);
    expect(opened.status).toBe("OPEN");
    now = new Date("2026-08-21T19:30:00.000Z");
    granted.delete("staff.timekeeping.record_self");
    await expect(service.checkOutSelf(context(), principal)).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    granted.add("staff.timekeeping.record_self");
    await expect(service.checkOutSelf(context(), principal, undefined, false, opened.id)).resolves.toMatchObject({ status: "CLOSED", id: opened.id });
  });
  it("requires an ACTIVE assignment matching StaffMember, Center, and work date", async () => {
    const assignmentId = await insertAssignment(staffId, centerId, "2026-08-22", "ACTIVE");
    const linked = await service.checkInSelf(context(), principal, centerId, assignmentId);
    expect(linked.assignmentId).toBe(assignmentId);
    await closeCurrent();
    for (const invalidId of [
      await insertAssignment(otherStaffId, centerId, "2026-08-22", "ACTIVE"),
      await insertAssignment(staffId, otherCenterId, "2026-08-21", "ACTIVE"),
      await insertAssignment(staffId, centerId, "2026-08-23", "ACTIVE"),
      await insertAssignment(staffId, centerId, "2026-08-22", "CANCELLED"),
    ]) await expect(service.checkInSelf(context(), principal, centerId, invalidId)).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_ASSIGNMENT_INVALID" });
  });

  it("keeps the immutable assignment link after the assignment is cancelled", async () => {
    const assignmentId = await insertAssignment(staffId, centerId, "2026-08-22", "ACTIVE");
    const session = await service.checkInSelf(context(), principal, centerId, assignmentId);
    const token = createCanonicalId<"workforce_mutation">();
    await db.prepare(`UPDATE workforce_shift_assignments SET status='CANCELLED',cancelled_by_user_id=?,cancelled_at=?,cancellation_reason='Cancelled later',cancellation_mutation_id=?,updated_at=? WHERE id=?`).bind(userId, now.toISOString(), token, now.toISOString(), assignmentId).run();
    expect((await service.getCurrentSelfSession(principal))?.assignmentId).toBe(assignmentId);
    expect((await db.prepare(`SELECT assignment_id FROM workforce_timekeeping_sessions WHERE id=?`).bind(session.id).first<{ assignment_id: string }>())?.assignment_id).toBe(assignmentId);
    await closeCurrent();
  });

  it("permits only one concurrent OPEN session and audits only the winner", async () => {
    const results = await Promise.allSettled([service.checkInSelf(context(), principal, centerId, await activeAssignment()), service.checkInSelf(context(), principal, centerId, await activeAssignment())]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const open = await service.getCurrentSelfSession(principal);
    const audit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_CHECKED_IN' AND subject_id=?`).bind(open!.id).first<{ count: number }>();
    expect(audit?.count).toBe(1);
    await closeCurrent();
  });

  it("rejects checkout with no session history and checkout at/before check-in", async () => {
    const noHistoryStaffId = await insertStaff("No history Staff", "active");
    const noHistoryPrincipal: AccessPrincipal = { ...principal, userId: createCanonicalId<"access_user">(), staffMemberId: noHistoryStaffId };
    await expect(service.checkOutSelf(context(), noHistoryPrincipal)).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_OPEN_SESSION_NOT_FOUND" });
    await service.checkInSelf(context(), principal, centerId, await activeAssignment());
    await expect(service.checkOutSelf(context(), principal)).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_INVALID_INPUT" });
    now = new Date("2026-08-21T18:29:59.000Z");
    await expect(service.checkOutSelf(context(), principal)).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_INVALID_INPUT" });
    now = new Date("2026-08-21T18:31:00.000Z");
    await service.checkOutSelf(context(), principal);
  });

  it("fails closed when checkout expected-session authority no longer matches the current open session", async () => {
    const opened = await service.checkInSelf(context(), principal, centerId, await activeAssignment());
    now = new Date("2026-08-21T19:30:00.000Z");
    await expect(service.checkOutSelf(context(), principal, undefined, false, createCanonicalId<"timekeeping_session">())).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CONFLICT" });
    expect(await service.getCurrentSelfSession(principal)).toMatchObject({ id: opened.id, status: "OPEN" });
    await expect(service.checkOutSelf(context(), principal, undefined, false, opened.id)).resolves.toMatchObject({ id: opened.id, status: "CLOSED" });
  });

  it("lets only one concurrent checkout win and emits one success audit", async () => {
    const opened = await service.checkInSelf(context(), principal, centerId, await activeAssignment());
    now = new Date("2026-08-21T19:30:00.000Z");
    const results = await Promise.allSettled([service.checkOutSelf(context(), principal), service.checkOutSelf(context(), principal)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const audit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_CHECKED_OUT' AND subject_id=?`).bind(opened.id).first<{ count: number }>();
    expect(audit?.count).toBe(1);
  });

  it("keeps CLOSED rows immutable and permits split sessions on one work_date", async () => {
    const first = await service.checkInSelf(context(), principal, centerId, await activeAssignment());
    now = new Date("2026-08-21T19:00:00.000Z");
    await service.checkOutSelf(context(), principal);
    now = new Date("2026-08-21T20:00:00.000Z");
    const second = await service.checkInSelf(context(), principal, centerId, await activeAssignment());
    expect(second.workDate).toBe(first.workDate);
    now = new Date("2026-08-21T21:00:00.000Z");
    await service.checkOutSelf(context(), principal);
    await expect(db.prepare(`UPDATE workforce_timekeeping_sessions SET check_in_at='2026-08-21T18:00:00.000Z' WHERE id=?`).bind(first.id).run()).rejects.toThrow(/WORKFORCE_TIMEKEEPING_IMMUTABLE/);
    await expect(db.prepare(`DELETE FROM workforce_timekeeping_sessions WHERE id=?`).bind(first.id).run()).rejects.toThrow(/WORKFORCE_TIMEKEEPING_DELETE_FORBIDDEN/);
  });

  it("authorizes an empty current read against an explicit Center hint without widening scope", async () => {
    const scopedAuthorizer: WorkforceShiftAuthorizer = {
      authorizeSurface: (_principal, surface, resource, proof) => surface === "TOS" && proof?.active && resource.centerId === centerId ? Promise.resolve() : Promise.reject(forbidden("ACCESS_SURFACE_DENIED")),
      authorize: (_principal, permission, resource) => permission === "staff.timekeeping.view_self" && resource.centerId === centerId ? Promise.resolve() : Promise.reject(forbidden()),
    };
    const scoped = new WorkforceTimekeepingService(db, scopedAuthorizer, new StaffMemberService(db), centerTime, () => now);
    await expect(scoped.getCurrentSelfSession(principal)).rejects.toMatchObject({ code: "ACCESS_SURFACE_DENIED" });
    await expect(scoped.getCurrentSelfSession(principal, centerId)).resolves.toBeNull();
  });

  it("only the current assigned leader can sign once and handoff does not clock out",async()=>{
    const assignment=await activeAssignment();
    const session=await service.checkInSelf(context(),principal,centerId,assignment);
    const scope={centerId,workDate:session.workDate,sessionId:session.id};
    const duty=new WorkforceStaffDutyService(db,authorizer,{getBriefing:()=>Promise.resolve(null)},new WorkforceStaffDutyGateService(),
      {authorize:()=>Promise.resolve()},()=>now);
    const submit=(note="Complete")=>duty.leaderHandoff(principal,scope,note);
    expect((await duty.leaderHandoff(principal,scope)).eligible).toBe(false);
    await expect(submit()).rejects.toMatchObject({httpStatus:403});
    const at=now.toISOString();
    await db.prepare(`INSERT INTO workforce_shift_leader_responsibilities
      (id,shift_assignment_id,center_id,shift_template_id,work_date,status,version,assigned_by_user_id,assigned_at,created_at,updated_at)
      SELECT ?,id,center_id,shift_template_id,work_date,'ACTIVE',1,?,?,?,? FROM workforce_shift_assignments WHERE id=?`)
      .bind(createCanonicalId<"shift_role_assignment">(),userId,at,at,at,assignment).run();
    await expect(duty.leaderHandoff(principal,{...scope,centerId:otherCenterId},"Invalid")).rejects.toMatchObject({httpStatus:409});
    expect((await duty.leaderHandoff(principal,scope)).ready).toBe(true);
    const first=await submit();
    expect(first.receipt?.note).toBe("Complete");
    expect(await submit()).toEqual(first);
    expect(await duty.leaderHandoff(principal,scope)).toEqual(first);
    await expect(submit("Different")).rejects.toMatchObject({httpStatus:409});
    expect((await service.getCurrentSelfSession(principal))?.id).toBe(session.id);
    await closeCurrent();
    await expect(submit()).rejects.toMatchObject({httpStatus:409});
  });

  it("scopes staff review requests without changing clock facts",async()=>{
    const own=await service.checkInSelf(context(),principal,centerId,await activeAssignment());
    const submit=()=>service.selfTimeReview(principal,centerId,own.id,"Review entry");
    await expect(submit()).rejects.toMatchObject({httpStatus:409});
    now=new Date(now.valueOf()+60000);
    const closed=await service.checkOutSelf(context(),principal);
    const first=await submit();
    expect(first).toHaveLength(1);
    expect(await submit()).toEqual(first);
    expect(await service.selfTimeReview(principal,centerId,own.id)).toEqual(first);
    await expect(service.selfTimeReview(principal,otherCenterId,own.id)).rejects.toMatchObject({httpStatus:403});
    await expect(service.selfTimeReview({...principal,staffMemberId:otherStaffId},centerId,own.id)).rejects.toMatchObject({httpStatus:403});
    granted.delete("staff.timekeeping.record_self");
    await expect(submit()).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
    const history=await service.listSelfSessions(principal,{centerId,startDate:closed.workDate,endDate:closed.workDate});
    expect(history.find(row=>row.id===own.id)?.checkOutAt).toEqual(closed.checkOutAt);
  });

  it("protects own current/history reads with view_self and Center/date scoping", async () => {
    const own = await service.checkInSelf(context(), principal, centerId, await activeAssignment());
    const history = await service.listSelfSessions(principal, { centerId, startDate: "2026-08-22", endDate: "2026-08-22" });
    expect(history.some((item) => item.id === own.id)).toBe(true);
    expect(await service.listSelfSessions(principal, { centerId: otherCenterId, startDate: "2026-08-22", endDate: "2026-08-22" })).toEqual([]);
    granted.delete("staff.timekeeping.view_self");
    await expect(service.getCurrentSelfSession(principal)).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    await expect(service.listSelfSessions(principal, { centerId, startDate: "2026-08-22", endDate: "2026-08-22" })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    granted.add("staff.timekeeping.view_self");
    await closeCurrent();
  });

  it("does not require a Center Network anchor for authorized attendance (network proof is advisory)", async () => {
    const assignmentId = await activeAssignment();
    const session = await service.checkInSelf({ ...context(), serverObservedIp: "203.0.113.99" }, principal, centerId, assignmentId);
    expect(session.status).toBe("OPEN");
    now = new Date(now.valueOf() + 60_000);
    await expect(service.checkOutSelf({ ...context(), serverObservedIp: "203.0.113.99" }, principal)).resolves.toMatchObject({ status: "CLOSED" });
  });
  it("does not persist policy/network evidence or derived payroll semantics", async () => {
    const richContext = { ...context(), policyEvidence: { ip: "203.0.113.1", latitude: 10.7, longitude: 106.6 } };
    const session = await service.checkInSelf(richContext, principal, centerId, await activeAssignment());
    const columns = await db.prepare(`PRAGMA table_info(workforce_timekeeping_sessions)`).all<{ name: string }>();
    expect(columns.results.map((row) => row.name)).toEqual(["id", "staff_member_id", "center_id", "assignment_id", "work_date", "status", "check_in_at", "check_out_at", "close_mutation_id", "created_at", "updated_at"]);
    const audit = await db.prepare(`SELECT payload_json FROM audit_events WHERE subject_id=? AND action='WORKFORCE_TIMEKEEPING_CHECKED_IN'`).bind(session.id).first<{ payload_json: string }>();
    expect(audit?.payload_json).not.toContain("203.0.113.1");
    await closeCurrent();
  });
});

function context() { return createRequestContext("development"); }
async function activeAssignment(): Promise<ShiftAssignmentId> { return insertAssignment(staffId, centerId, "2026-08-22", "ACTIVE"); }
async function closeCurrent() { now = new Date(now.valueOf() + 60_000); await service.checkOutSelf(context(), principal); }
async function insertStaff(label: string, status: "active" | "inactive"): Promise<CanonicalId<"staff_member">> { const id = createCanonicalId<"staff_member">(); const at = "2026-08-21T00:00:00.000Z"; await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,?,?,?)`).bind(id,label,status,at,at).run(); return id; }
let assignmentSlot = 0;
async function insertAssignment(memberId: CanonicalId<"staff_member">, assignmentCenterId: CanonicalId<"center">, workDate: string, status: "ACTIVE" | "CANCELLED"): Promise<ShiftAssignmentId> {
  const at = "2026-08-21T00:00:00.000Z";
  const templateId = createCanonicalId<"shift_template">();
  const startMinute = assignmentSlot++ * 2;
  const start = `${String(Math.floor(startMinute / 60)).padStart(2, "0")}:${String(startMinute % 60).padStart(2, "0")}`;
  const endMinute = startMinute + 1;
  const end = `${String(Math.floor(endMinute / 60)).padStart(2, "0")}:${String(endMinute % 60).padStart(2, "0")}`;
  await db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'Timekeeping',?,?,'ACTIVE',?,?)`).bind(templateId, assignmentCenterId, `TK-${templateId.slice(-8)}`, start, end, at, at).run();
  const id = createCanonicalId<"shift_assignment">();
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(id, memberId, assignmentCenterId, workDate, templateId, `${workDate}T${start}`, `${workDate}T${end}`, JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:templateId}), userId, at, userId, at, at, at).run();
  if (status === "CANCELLED") { const token = createCanonicalId<"workforce_mutation">(); await db.prepare(`UPDATE workforce_shift_assignments SET status='CANCELLED',cancelled_by_user_id=?,cancelled_at=?,cancellation_reason='Cancelled',cancellation_mutation_id=?,updated_at=? WHERE id=?`).bind(userId, at, token, at, id).run(); }
  return id;
}
async function insertTeachingTimeAssignment(): Promise<{ assignmentId: ShiftAssignmentId; sessionId: CanonicalId<"session"> }> {
  const at="2026-08-21T00:00:00.000Z";
  const pathId=createCanonicalId<"path_program">(), spaceId=createCanonicalId<"learning_space">(), runningClassId=createCanonicalId<"running_class">(), sessionId=createCanonicalId<"session">(), templateId=createCanonicalId<"shift_template">(), assignmentId=createCanonicalId<"shift_assignment">(), roleId=createCanonicalId<"shift_role_assignment">();
  await db.batch([
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId,`wftb-${pathId.slice(-6)}`,"WFTB Piano",at,at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'WFTB Room',6,8,'ACTIVE',1,?,?)`).bind(spaceId,centerId,`wftb-${spaceId.slice(-6)}`,at,at),
    db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,6,'18:00','19:30','FIXED_COHORT',90,6,8,'ACTIVE',1,?,?)`).bind(runningClassId,centerId,pathId,spaceId,"WFTB Class",at,at),
    db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,'2026-08-22','2026-08-22T18:00','2026-08-22T19:30','2026-08-22T11:00:00.000Z','2026-08-22T12:30:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'WFTB_TEST_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`).bind(sessionId,centerId,pathId,spaceId,runningClassId,userId,at,at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'WFTB Shift','17:30','21:00','ACTIVE',?,?)`).bind(templateId,centerId,`WFTB-${templateId.slice(-6)}`,at,at),
    db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'TEACHING_SESSIONS','CLASSROOM_TIME',NULL,NULL,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(assignmentId,staffId,centerId,"2026-08-22",templateId,JSON.stringify({sourceType:"LEGACY_TEACHING_SESSIONS",sessionIds:[sessionId]}),userId,at,userId,at,at,at),
    db.prepare(`INSERT INTO workforce_shift_role_assignments(id,shift_assignment_id,role_type,target_type,target_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHER','SESSION',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`).bind(roleId,assignmentId,sessionId,userId,at,at,at),
  ]);
  return {assignmentId,sessionId};
}

function forbidden(code = "ACCESS_PERMISSION_DENIED") { return Object.assign(new Error("denied"), { code }); }
