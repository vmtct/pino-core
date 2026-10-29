import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, AccessScopeType } from "../src/modules/access-control/domain/types";
import { RunningClassService } from "../src/modules/delivery/application/running-class-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { auditInput, SubjectAuditReader } from "../src/platform/audit/subject-audit-reader";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal, executeBoAccessPasswordSession } from "../src/transport/bo/bo-transport";

const db = env.DB, at = "2026-10-24T10:00:00.000Z";
const testEnv = { ...env, STAFF_PASSWORD_PEPPER: "pap979-local-test-secret-at-least-32-characters" };
let access: AccessService, founder: AccessPrincipal, centerA: CanonicalId<"center">, centerB: CanonicalId<"center">;
let student: string, classA: string, classB: string;
beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "audit-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "audit-founder", email: bootstrap.normalizedEmail };
  centerA = await center("audit-a"); centerB = await center("audit-b");
  const profile = await new StudentProfileService(db).create(createRequestContext("development"), { displayName: "Private student", birthYear: null, birthMonth: null, birthDay: null, birthPrecision: "UNKNOWN" });
  student = profile.id;
  classA = await runningClass(centerA); classB = await runningClass(centerB);
});

describe("PAP-979 private subject audit contract (LOCAL D1)", () => {
  it("uses authenticated BO and domain permissions, never job titles or Access-admin audit grants", async () => {
    const entry = await user(["team.bo.access"]), domainOnly = await user(["student.profile.view"]), accessAdmin = await user(["team.bo.access", "access.audit.view"]);
    for (const actor of [entry, domainOnly, accessAdmin]) expect((await call(actor, "student_profile", student)).status).toBe(403);
    expect((await executeBoAccessPasswordSession(testEnv, { method: "GET", path: "audit/subject", body: input("student_profile", student) }, "invalid-session")).status).toBe(401);
  });
  it("allows explicitly authorized global Manager and Staff; redacts all PII/values/actor IDs", async () => {
    const manager = await user(["team.bo.access", "student.profile.view", "student.profile.manage"]);
    const staff = await user(["team.bo.access", "student.profile.view"]);
    await event("student_profile", student, { email: "secret@example.invalid", password: "secret-token", before: "private-before", after: "private-after", description: "private-description" });
    for (const actor of [manager, staff]) {
      const response = await call(actor, "student_profile", student);
      expect(response.status).toBe(200);
      const page = data(response);
      expect(page.events.length).toBeGreaterThan(0);
      for (const item of page.events) {
        expect(item).toMatchObject({ subject_type: "student_profile", subject_id: student, actor_id: null, before: null, after: null, description: null, field: null, redacted: true });
        expect(["Nhân viên", "Hệ thống"]).toContain(item.actor_label);
      }
      const serialized = JSON.stringify(page);
      for (const secret of ["secret@example.invalid", "secret-token", "private-before", "private-after", "private-description", "payload_json", actor.userId]) expect(serialized).not.toContain(secret);
    }
    expect(data(await call(staff, "student_profile", student, { query: "secret-token" })).events).toEqual([]);
    expect(data(await call(staff, "student_profile", student, { query: "Cập nhật" })).events.length).toBeGreaterThan(0);
  });
  it("denies foreign Centers and caller-selected scope; unresolved Student provenance never widens scope", async () => {
    const staff = await user(["team.bo.access", "delivery.schedule.view", "student.profile.view"], "CENTER", centerA);
    await event("running_class", classA, { centerId: centerA });
    expect((await call(staff, "running_class", classA)).status).toBe(200);
    expect((await call(staff, "running_class", classB)).status).toBe(403);
    expect((await call(staff, "student_profile", student)).status).toBe(403);
    const spoofed = await executeBoAccessAsPrincipal(testEnv, { method: "GET", path: "audit/subject", resource: { centerId: centerA }, body: input("running_class", classB) }, staff);
    expect(spoofed.status).toBe(400); expect(JSON.stringify(spoofed.body)).not.toContain(classB);
  });
  it("fails closed with 409 for missing or foreign historical Center provenance", async () => {
    const staff = await user(["team.bo.access", "delivery.schedule.view"], "CENTER", centerA);
    const target = await runningClass(centerA);
    await event("running_class", target, { centerId: centerA, beforeCenterId: centerB });
    expect((await call(staff, "running_class", target)).status).toBe(409);
    const missing = await runningClass(centerA); await event("running_class", missing, {});
    expect((await call(staff, "running_class", missing)).status).toBe(409);
    expect((await call(founder, "running_class", missing)).status).toBe(200);
    for (const beforeCenterId of [null, 4, [], {}]) {
      const malformed = await runningClass(centerA);
      await event("running_class", malformed, { centerId: centerA, beforeCenterId });
      expect((await call(staff, "running_class", malformed, { query: "no-match", limit: 1 })).status).toBe(409);
    }
  });
  it("does not let PATH/Class-only or mixed grants bypass the historical Center intersection", async () => {
    const current = (await new RunningClassService(db).get(parseCanonicalId<"running_class">(classB)))!;
    await event("running_class", classB, { centerId: centerB });
    const permissions = ["team.bo.access", "delivery.schedule.view"];
    for (const actor of [await user(permissions, "PATH", current.pathProgramId), await user(permissions, "RUNNING_CLASS", current.id)]) {
      expect((await call(actor, "running_class", classB)).status).toBe(403);
    }
    const mixed = await user(permissions, "CENTER", centerA);
    const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: "audit-mixed-" + createCanonicalId().slice(-12), displayName: "Mixed scope", permissionKeys: permissions });
    await access.assignRole(createRequestContext("development"), founder, { userId: mixed.userId, roleId, scopeType: "PATH", scopeId: current.pathProgramId });
    expect((await call(mixed, "running_class", classB)).status).toBe(403);
    expect((await call(mixed, "running_class", classA)).status).toBe(200);
  });
  it("rechecks the supported Center intersection after query, even when PATH grants still authorize current resource", async () => {
    const current = (await new RunningClassService(db).get(parseCanonicalId<"running_class">(classA)))!;
    const permissions = ["team.bo.access", "delivery.schedule.view"];
    const actor = await user(permissions, "CENTER", centerA);
    const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: "audit-revoke-" + createCanonicalId().slice(-12), displayName: "Path after revoke", permissionKeys: permissions });
    await access.assignRole(createRequestContext("development"), founder, { userId: actor.userId, roleId, scopeType: "PATH", scopeId: current.pathProgramId });
    const assignment = await db.prepare("SELECT id FROM access_role_assignments WHERE user_id=? AND scope_type='CENTER'").bind(actor.userId).first<{ id: string }>();
    const reader = new SubjectAuditReader(db, testEnv.STAFF_PASSWORD_PEPPER, env.APP_ENV), original = reader.page.bind(reader);
    const spy = vi.spyOn(SubjectAuditReader.prototype, "page").mockImplementationOnce(async (...args) => {
      const page = await original(...args);
      await access.removeRoleAssignment(createRequestContext("development"), founder, parseCanonicalId<"access_role_assignment">(assignment!.id));
      return page;
    });
    try { expect((await call(actor, "running_class", classA)).status).toBe(403); } finally { spy.mockRestore(); }
  });
  it("filters exact type AND ID AND environment, with no related-entity expansion", async () => {
    const target = await runningClass(centerA), other = await runningClass(centerA);
    const own = await event("running_class", target, {});
    await event("student_profile", target, {}); await event("running_class", other, {});
    await event("running_class", target, {}, at, "production");
    expect(data(await call(founder, "running_class", target)).events.map(e => e.id)).toEqual([own]);
    expect((await call(founder, "student_profile", target)).status).toBe(403);
    expect((await call(founder, "running_class", createCanonicalId())).status).toBe(403);
  });
  it("orders equal-time events by ID DESC and keyset pages do not duplicate after intervening inserts", async () => {
    const target = await runningClass(centerA);
    const ids = await Promise.all([event("running_class", target, {}), event("running_class", target, {}), event("running_class", target, {})]);
    const first = data(await call(founder, "running_class", target, { limit: 2 }));
    expect(first.events.map(e => e.id)).toEqual([...ids].sort().reverse().slice(0, 2));
    expect(typeof first.nextCursor).toBe("string");
    await event("running_class", target, {}, "2026-10-25T10:00:00.000Z");
    const next = data(await call(founder, "running_class", target, { limit: 2, cursor: first.nextCursor }));
    expect(next.events.map(e => e.id)).toEqual([...ids].sort().slice(0, 1)); expect(next.nextCursor).toBeNull();
  });
  it("rejects cursor tampering and replay across subject, type, query, actor and scope", async () => {
    const target = await runningClass(centerA), other = await runningClass(centerA);
    await event("running_class", target, {}); await event("running_class", target, {});
    const page = data(await call(founder, "running_class", target, { limit: 1 })), cursor = page.nextCursor!;
    const actor = await user(["team.bo.access", "delivery.schedule.view"]);
    // AES-GCM uses a random IV: the first Base64URL character can already be "x".
    // Mutate deterministically so this negative case never accidentally replays the valid cursor.
    const tampered = (cursor[0] === "x" ? "y" : "x") + cursor.slice(1);
    expect(tampered).not.toBe(cursor);
    for (const result of [
      await call(founder, "running_class", target, { cursor: tampered }),
      await call(founder, "running_class", other, { cursor }),
      await call(founder, "student_profile", student, { cursor }),
      await call(founder, "running_class", target, { cursor, query: "Tạo" }),
      await call(actor, "running_class", target, { cursor }),
    ]) expect(result.status).toBe(400);
    expect((await call(founder, "running_class", target, { cursor })).status).toBe(200);
  });
  it("bounds and validates all parameters and rejects unknown type/tenant/global requests", async () => {
    for (const patch of [{ limit: 0 }, { limit: 51 }, { limit: 1.2 }, { limit: "1" }, { query: "x".repeat(121) }, { query: 3 }, { subject_type: "student" }, { subject_id: "not-an-id" }, { tenant_id: "foreign" }, { cursor: "" }]) {
      expect((await call(founder, "student_profile", student, patch)).status).toBe(400);
    }
    expect((await executeBoAccessAsPrincipal(testEnv, { method: "GET", path: "audit/subject" }, founder)).status).toBe(400);
    expect((await executeBoAccessAsPrincipal(testEnv, { method: "GET", path: "audit" }, founder)).status).not.toBe(200);
  });
  it("does not release results when scope/version changes during a read", async () => {
    const target = await runningClass(centerA);
    const reader = new SubjectAuditReader(db, testEnv.STAFF_PASSWORD_PEPPER, env.APP_ENV);
    const original = reader.page.bind(reader);
    const spy = vi.spyOn(SubjectAuditReader.prototype, "page").mockImplementationOnce(async (...args) => {
      const result = await original(...args);
      await db.prepare("UPDATE running_classes SET version=version+1 WHERE id=?").bind(target).run();
      return result;
    });
    try { expect((await call(founder, "running_class", target)).status).toBe(409); } finally { spy.mockRestore(); }
  });
  it("fails closed on database/signing configuration errors and suspended actors", async () => {
    const actor = await user(["team.bo.access", "student.profile.view"]);
    expect((await executeBoAccessAsPrincipal({ ...testEnv, STAFF_PASSWORD_PEPPER: "" }, { method: "GET", path: "audit/subject", body: input("student_profile", student) }, actor)).status).toBe(500);
    await db.prepare("UPDATE access_users SET status='suspended' WHERE id=?").bind(actor.userId).run();
    expect((await call(actor, "student_profile", student)).status).toBe(403);
    const spy = vi.spyOn(SubjectAuditReader.prototype, "page").mockRejectedValueOnce(new Error("private-database-error"));
    try {
      const failed = await call(founder, "student_profile", student);
      expect(failed.status).toBe(500); expect(JSON.stringify(failed.body)).not.toContain("private-database-error");
    } finally { spy.mockRestore(); }
  });
});
function input(type: string, id: string, patch: Record<string, unknown> = {}) { return { subject_type: type, subject_id: id, ...patch }; }
function call(actor: AccessPrincipal, type: string, id: string, patch: Record<string, unknown> = {}) { return executeBoAccessAsPrincipal(testEnv, { method: "GET", path: "audit/subject", body: input(type, id, patch) }, actor); }
function data(response: Awaited<ReturnType<typeof call>>) { return (response.body as { data: { events: Array<{ id: string; actor_label: string }>; nextCursor: string | null } }).data; }
async function center(key: string) { const id = createCanonicalId<"center">(); await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id, key, key, at, at).run(); return id; }
async function runningClass(centerId: CanonicalId<"center">) {
  const id = createCanonicalId(), path = createCanonicalId(), space = createCanonicalId();
  await db.batch([
    db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)").bind(path, path, "Audit path", at, at),
    db.prepare("INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?, ?,5,'ACTIVE',1,?,?)").bind(space, centerId, space, "Audit room", at, at),
    db.prepare("INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,3,'09:00','10:00','FIXED_COHORT',60,5,'ACTIVE',1,?,?)").bind(id, centerId, path, space, "Audit class", at, at),
  ]); return id;
}
async function event(type: string, id: string, payload: unknown, time = at, environment = "development") {
  const eventId = createCanonicalId();
  await db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,?,?,?, 'succeeded',?,?,1)")
    .bind(eventId, time, createCanonicalId(), founder.userId, type === "student_profile" ? "identity.student_updated" : type === "subscription" ? "membership.subscription_created" : "delivery.running_class_updated", type, id, environment, JSON.stringify(payload)).run();
  return eventId;
}
async function user(permissionKeys: string[], scopeType: AccessScopeType = "GLOBAL", scopeId: CanonicalId | null = null): Promise<AccessPrincipal> {
  const id = createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(id, at, at).run();
  const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: "audit-" + id.slice(-12), displayName: "Audit actor", permissionKeys });
  await access.assignRole(createRequestContext("development"), founder, { userId: id, roleId, scopeType, scopeId });
  return { userId: id, staffMemberId: null, externalProvider: "local_password", externalSubject: id, email: "actor@pino.invalid" };
}

describe("PAP-1139 Subscription subject audit (GLOBAL-only historical provenance v1)", () => {
  it("requires both GLOBAL BO and membership read, denies Center/Path/class-only grants", async () => {
    const { id, path } = await auditedSubscription();
    await event("subscription", id, { email: "hidden@example.invalid", secret: "not-for-bo" });
    const global = await user(["team.bo.access", "membership.subscription.view"]);
    const centerOnly = await user(["team.bo.access", "membership.subscription.view"], "CENTER", centerA);
    const pathOnly = await user(["team.bo.access", "membership.subscription.view"], "PATH", path);
    const boOnly = await user(["team.bo.access"]);
    const memberOnly = await user(["membership.subscription.view"]);
    expect((await call(global, "subscription", id)).status).toBe(200);
    for (const actor of [centerOnly, pathOnly, boOnly, memberOnly]) {
      const denied = await call(actor, "subscription", id);
      expect(denied.status).toBe(403);
      expect(JSON.stringify(denied.body)).not.toContain("hidden@example.invalid");
    }
    const spoof = await executeBoAccessAsPrincipal(testEnv, {
      method: "GET", path: "audit/subject",
      resource: { centerId: centerA }, body: input("subscription", id),
    }, global);
    expect(spoof.status).toBe(400);
  });
  it("isolates the actual Subscription subject and provides only redacted action labels", async () => {
    const { id } = await auditedSubscription(), { id: other } = await auditedSubscription();
    const own = await event("subscription", id, { email: "hidden@example.invalid", actor: founder.userId, before: "sensitive-before" });
    await event("subscription", other, { email: "different@example.invalid" });
    await event("student_profile", id, { secret: "cross-type" });
    await event("subscription", id, { secret: "production-event" }, at, "production");
    const actor = await user(["team.bo.access", "membership.subscription.view"]);
    const page = data(await call(actor, "subscription", id));
    expect(page.events.map(e => e.id)).toEqual([own]);
    const text = JSON.stringify(page);
    expect(text).toContain("Tạo Subscription");
    for (const privateValue of ["hidden@example.invalid", "sensitive-before", founder.userId, "different@example.invalid", "production-event"]) expect(text).not.toContain(privateValue);
  });
  it("rejects cross-subscription/actor cursor replay, tampering, and invalid subjects", async () => {
    const { id } = await auditedSubscription(), { id: other } = await auditedSubscription();
    const actor = await user(["team.bo.access", "membership.subscription.view"]);
    const secondActor = await user(["team.bo.access", "membership.subscription.view"]);
    await event("subscription", id, {}); await event("subscription", id, {});
    const first = data(await call(actor, "subscription", id, { limit: 1 }));
    expect(first.nextCursor).not.toBeNull();
    const token = first.nextCursor!;
    for (const result of [
      await call(actor, "subscription", other, { cursor: token }),
      await call(secondActor, "subscription", id, { cursor: token }),
      await call(actor, "subscription", id, { cursor: token.slice(0, -1) + "!" }),
      await call(actor, "subscription", id, { limit: 0 }),
    ]) expect(result.status).toBe(400);
    expect((await call(actor, "subscription", id, { cursor: token })).status).toBe(200);
    expect((await call(actor, "subscription", createCanonicalId())).status).toBe(403);
  });
  it("blocks release on subscription version change or revoked grant during read", async () => {
    const { id } = await auditedSubscription();
    const actor = await user(["team.bo.access", "membership.subscription.view"]);
    await event("subscription", id, {});
    const auditReader = new SubjectAuditReader(db, testEnv.STAFF_PASSWORD_PEPPER, env.APP_ENV);
    const original = auditReader.page.bind(auditReader);
    const versionSpy = vi.spyOn(SubjectAuditReader.prototype, "page").mockImplementationOnce(async function (this: SubjectAuditReader, ...args) {
      const page = await original(...args);
      await db.prepare("UPDATE subscriptions SET version=version+1 WHERE id=?").bind(id).run();
      return page;
    });
    try { expect((await call(actor, "subscription", id)).status).toBe(409); } finally { versionSpy.mockRestore(); }
    const role = await db.prepare("SELECT id FROM access_role_assignments WHERE user_id=? AND scope_type='GLOBAL'").bind(actor.userId).first<{id: string}>();
    const revokeSpy = vi.spyOn(SubjectAuditReader.prototype, "page").mockImplementationOnce(async function (this: SubjectAuditReader, ...args) {
      const page = await original(...args);
      await access.removeRoleAssignment(createRequestContext("development"), founder, parseCanonicalId<"access_role_assignment">(role!.id));
      return page;
    });
    try { expect((await call(actor, "subscription", id)).status).toBe(403); } finally { revokeSpy.mockRestore(); }
  });
});

async function auditedSubscription() {
  const id = createCanonicalId<"subscription">(), path = createCanonicalId<"path_program">();
  await db.batch([
    db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)").bind(path, path, "Audit Subscription path", at, at),
    db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_ends_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,?,1,?,?,1)").bind(id, student, path, "2026-10-28", "2027-01-20", at, at),
  ]);
  return {id, path};
}

describe("audit input boundary", () => {
  it("rejects nonobjects and control characters", () => {
    for (const value of [null, [], "", { ...input("student_profile", "bad"), query: "\n" }]) expect(() => auditInput(value)).toThrow();
  });
});
