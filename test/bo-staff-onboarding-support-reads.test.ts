import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, AccessUserStatus } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "bo-support-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };
});

describe("BO staff onboarding support reads", () => {
  it("serves the bounded Access role catalog", async () => {
    const user = await provisionUser("bo-onboarding-roles", "active", ["team.bo.access", "access.role.view"]);
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "access/roles" }, user.principal);
    expect(response.status).toBe(200);
    const roles = (response.body as { data: Array<Record<string, unknown>> }).data;
    expect(roles.some((role) => role.roleKey !== undefined && role.displayName !== undefined)).toBe(true);
  });

  it("serves Access users with assignments for conflict checks", async () => {
    const user = await provisionUser("bo-onboarding-users", "active", ["team.bo.access", "access.user.view"]);
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "access/users" }, user.principal);
    expect(response.status).toBe(200);
    const users = (response.body as { data: Array<Record<string, unknown>> }).data;
    const target = users.find((entry) => entry.id === user.userId);
    expect(target).toMatchObject({
      id: user.userId,
      staffMemberId: null,
      status: "active",
      email: null,
    });
    expect(Array.isArray(target?.assignments)).toBe(true);
  });

  it("lets an unlinked BO admin list only broad Staff fields", async () => {
    const user = await provisionUser("bo-onboarding-staff", "active", ["team.bo.access", "staff.record.view"]);
    const staffMemberId = createCanonicalId<"staff_member">();
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,department,role_label,created_at,updated_at) VALUES(?,?,'active',?,?,?,?,?)`)
      .bind(staffMemberId, "Onboarding Staff", "private@pino.invalid", "Ops", "Mentor", at, at).run();
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/staff-records" }, user.principal);
    expect(response.status).toBe(200);
    const records = (response.body as { data: Array<Record<string, unknown>> }).data;
    const record = records.find((entry) => entry.id === staffMemberId);
    expect(record).toEqual({ id: staffMemberId, displayLabel: "Onboarding Staff", status: "active", department: "Ops", roleLabel: "Mentor" });
    expect(record).not.toHaveProperty("email");
    expect(record).not.toHaveProperty("mobile");
  });

  it("PAP-1536 fails closed for a Center resource even with broad Staff permission", async () => {
    const user = await provisionUser("bo-center-read-denied", "active", ["team.bo.access", "staff.record.view"]);
    const phantomCenterId = createCanonicalId<"center">();
    const scoped = await executeBoAccessAsPrincipal(env, {
      method: "GET", path: "workforce/staff-records", resource: { centerId: phantomCenterId },
    }, user.principal);
    expect(scoped.status).toBe(403);
    expect(scoped.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
    expect(scoped.body).not.toHaveProperty("data");

    const legacy = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/staff-records" }, user.principal);
    expect(legacy.status).toBe(200);
  });

  it("PAP-1536 mounts a canonical Center directory without granting global Staff access", async () => {
    const at = new Date().toISOString(), ctx = createRequestContext("development");
    const center = createCanonicalId<"center">(), foreign = createCanonicalId<"center">();
    for (const id of [center, foreign]) {
      await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,"Synthetic",at,at).run();
    }
    const userId = createCanonicalId<"access_user">();
    await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
    const roleId = await access.createRole(ctx,founder,{roleKey:"pap1536-"+userId.slice(-8),displayName:"Synthetic Manager",permissionKeys:["team.bo.access","staff.record.view"]});
    await access.assignRole(ctx,founder,{userId,roleId,scopeType:"CENTER",scopeId:center});
    const principal: AccessPrincipal = {userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+userId,email:"synthetic@pino.invalid"};
    const own = createCanonicalId<"staff_member">(), inactive = createCanonicalId<"staff_member">(), other = createCanonicalId<"staff_member">();
    for (const [id,scope,status] of [[own,center,"active"],[inactive,center,"inactive"],[other,foreign,"active"]] as const) {
      await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,?,?,?,?)").bind(id,"Synthetic "+id,status,"private-"+id+"@pino.invalid",at,at).run();
      const membership = createCanonicalId();
      await db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','HO_MANUAL_CREATE',?,?,?,?,?)").bind(membership,id,scope,membership,at,founder.userId,at,founder.userId).run();
    }
    const path = "workforce/staff-records";
    const response = await executeBoAccessAsPrincipal(env,{method:"GET",path,resource:{centerId:center}},principal);
    expect(response.status).toBe(200);
    const rows = (response.body as {data:Array<Record<string,unknown>>}).data;
    expect(rows.map(r=>r.id).sort()).toEqual([own,inactive].sort());
    for(const row of rows)expect(Object.keys(row).sort()).toEqual(["department","displayLabel","id","roleLabel","status"].sort());
    for(const resource of [{centerId:foreign},undefined]) {
      const denied=await executeBoAccessAsPrincipal(env,{method:"GET",path,...(resource?{resource}:{})},principal);
      expect(denied.status).toBe(403);expect(denied.body).not.toHaveProperty("data");
    }
    for(const resource of [{},{centerId:"bad"},{centerId:center,pathId:foreign}]) {
      const malformed=await executeBoAccessAsPrincipal(env,{method:"GET",path,resource},principal);
      expect(malformed.status).toBe(400);expect(malformed.body).not.toHaveProperty("data");
    }
    const now=new Date().toISOString();
    await db.prepare("UPDATE access_role_assignments SET status='removed',removed_at=?,removed_by_user_id=? WHERE user_id=? AND scope_id=?").bind(now,founder.userId,userId,center).run();
    expect((await executeBoAccessAsPrincipal(env,{method:"GET",path,resource:{centerId:center}},principal)).status).toBe(403);
  });

  it("serves and updates the full authorized Staff profile while broad listing stays narrow", async () => {
    const user = await provisionUser("bo-staff-full-profile", "active", ["team.bo.access", "staff.record.view", "staff.record.update", "staff.record.status.manage"]);
    const staffMemberId = createCanonicalId<"staff_member">();
    const personId = createCanonicalId<"person">();
    const at = new Date().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,employment_type,department,role_label,date_of_birth,gender,government_id,government_id_issue_date,government_id_issue_place,legal_address,start_date,created_at,updated_at) VALUES(?,?,'active',?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(staffMemberId, "Full Profile Staff", "full-profile@pino.invalid", "Employee", "Studio", "Mentor", "1993-04-05", "Female", "OLD-ID", "2020-01-01", "Can Tho", "Old address", "2026-01-01", at, at),
      db.prepare(`INSERT INTO persons(id,full_name,mobile,created_at,updated_at,version) VALUES(?,?,?,?,?,1)`).bind(personId, "Full Profile Staff", "+84911111111", at, at),
      db.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)`).bind(staffMemberId, personId, at),
    ]);

    const read = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffMemberId}` }, user.principal);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ data: {
      id: staffMemberId, dateOfBirth: "1993-04-05", gender: "Female", legalAddress: "Old address",
    } });
    expect((read.body as { data: Record<string, unknown> }).data).not.toHaveProperty("governmentId");
    expect((read.body as { data: Record<string, unknown> }).data).not.toHaveProperty("governmentIdIssueDate");
    expect((read.body as { data: Record<string, unknown> }).data).not.toHaveProperty("governmentIdIssuePlace");

    const update = await executeBoAccessAsPrincipal(env, { method: "POST", path: `workforce/staff-records/${staffMemberId}`, body: {
      dateOfBirth: "1994-06-07", gender: "Other", governmentId: "NEW-ID", governmentIdIssueDate: "2024-02-03",
      governmentIdIssuePlace: "HCMC", legalAddress: "New address",
    } }, user.principal);
    expect(update.status).toBe(200);
    expect(update.body).toMatchObject({ data: {
      dateOfBirth: "1994-06-07", gender: "Other", legalAddress: "New address",
    } });
    expect((update.body as { data: Record<string, unknown> }).data).not.toHaveProperty("governmentId");
    expect((update.body as { data: Record<string, unknown> }).data).not.toHaveProperty("governmentIdIssueDate");
    expect((update.body as { data: Record<string, unknown> }).data).not.toHaveProperty("governmentIdIssuePlace");

    const broad = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/staff-records" }, user.principal);
    const record = (broad.body as { data: Array<Record<string, unknown>> }).data.find((entry) => entry.id === staffMemberId);
    expect(record).toEqual({ id: staffMemberId, displayLabel: "Full Profile Staff", status: "active", department: "Studio", roleLabel: "Mentor" });

    const conflictStaffId = createCanonicalId<"staff_member">();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(conflictStaffId, "Email Conflict Staff", "taken@pino.invalid", at, at).run();
    const emailConflict = await executeBoAccessAsPrincipal(env, { method: "POST", path: `workforce/staff-records/${staffMemberId}`, body: { email: "taken@pino.invalid" } }, user.principal);
    expect(emailConflict.status).toBe(409);
    expect(emailConflict.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_CONFLICT" } });

    const sameStatus = await executeBoAccessAsPrincipal(env, { method: "POST", path: `workforce/staff-records/${staffMemberId}/status`, body: { status: "active" } }, user.principal);
    expect(sameStatus.status).toBe(409);
    expect(sameStatus.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_CONFLICT" } });

    const missing = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${createCanonicalId<"staff_member">()}` }, user.principal);
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_MEMBER_NOT_FOUND" } });
  });

  it("denies support reads without the owning feature permission", async () => {
    const user = await provisionUser("bo-onboarding-denied", "active", ["team.bo.access"]);
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "workforce/staff-records" }, user.principal);
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
  });
});

async function provisionUser(prefix: string, status: AccessUserStatus, permissionKeys: string[]) {
  const userId = createCanonicalId<"access_user">();
  const email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  const at = new Date().toISOString();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,?,?,?)`).bind(userId, status, at, at).run();
  const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: `${prefix}-${userId.slice(-8)}`, displayName: prefix, permissionKeys });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  const principal: AccessPrincipal = { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email };
  return { userId, email, principal };
}
