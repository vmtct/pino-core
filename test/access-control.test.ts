import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { evaluateFeatureAuthorization, evaluateFeatureEntryAuthorization } from "../src/modules/access-control/domain/authorization";
import { PERMISSION_REGISTRY,getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal, EffectiveGrant } from "../src/modules/access-control/domain/types";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";

const db = env.DB;
const context = () => createRequestContext("development");
const founderEmail = "founder-access-test@pino.invalid";
let founder: AccessPrincipal;
let service: AccessService;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, context(), founderEmail);
  service = new AccessService(db);
  founder = await service.validatePrincipal({ userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail });
});

describe("TOS Access Control runtime", () => {
  it("projects PAP-1506 UI platform metadata through the authorized Core catalog read", async () => {
    const catalog = await service.listPermissionRegistry(founder, {}) as Array<{
      key: string; surfaceApplicability: string; applicablePlatforms: string[] | null;
    }>;
    expect(catalog).toHaveLength(PERMISSION_REGISTRY.length);
    expect(catalog.find((row) => row.key === "pinoria.item.manage")).toMatchObject({
      surfaceApplicability: "BO", applicablePlatforms: ["HO"],
    });
    expect(catalog.find((row) => row.key === "tv.launch")).toMatchObject({
      surfaceApplicability: "TOS", applicablePlatforms: ["TOS"],
    });
    expect(catalog.find((row) => row.key === "access.role.create")?.applicablePlatforms).toEqual(["HO"]);
    expect(catalog.find((row) => row.key === "access.support.impersonate")).toMatchObject({ surfaceApplicability: "BO", applicablePlatforms: ["HO"] });
    expect(catalog.find((row) => row.key === "identity.staging_affiliation_fixture.manage")?.applicablePlatforms).toEqual([]);
  });
  it("registers the approved learner-delivery permissions exactly once without staff grants",()=>{const expected={"catalog.learning.manage":{surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER","PATH"]},"delivery.schedule.manage":{surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER","PATH","RUNNING_CLASS"]},"operating_cycle.manage":{surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER"]},"session.roster.view":{surfaceApplicability:"BOTH",allowedScopes:["GLOBAL","CENTER","PATH","RUNNING_CLASS"]}} as const;for(const [key,shape] of Object.entries(expected)){expect(PERMISSION_REGISTRY.filter(item=>item.key===key)).toHaveLength(1);expect(getPermissionDefinition(key)).toMatchObject(shape);}});

  it("registers bounded BO-only Center-scoped WFM-DUTY exception permissions",()=>{
    for(const key of ["workforce.duty_exception.view","workforce.duty_exception.approve"]){
      expect(PERMISSION_REGISTRY.filter(item=>item.key===key)).toHaveLength(1);
      expect(getPermissionDefinition(key)).toMatchObject({surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER"],contextualPolicy:null});
    }
  });

  it("registers the canonical Self Loadout permissions as BO Center-only and keeps non-granted actors denied", async () => {
    for (const [key, kind] of [["pinoria.self.loadout.view","read"],["pinoria.self.loadout.manage","mutation"]] as const) {
      expect(PERMISSION_REGISTRY.filter(item=>item.key===key)).toHaveLength(1);
      expect(getPermissionDefinition(key)).toMatchObject({surfaceApplicability:"BO",accessKind:kind,allowedScopes:["GLOBAL","CENTER"],contextualPolicy:null});
      await expect(service.authorize(founder,key,{centerId:parseCanonicalId<"center">("019a0000-0000-7000-8000-000000000010")})).resolves.toBeUndefined();
      expect(evaluateFeatureAuthorization(
        {userId:parseCanonicalId<"access_user">("019a0000-0000-7000-8000-000000000099"),staffMemberId:null,externalProvider:"local_password",externalSubject:"test",email:"manager-test@pino.invalid"},
        key,{centerId:parseCanonicalId<"center">("019a0000-0000-7000-8000-000000000010")},[]
      )).toMatchObject({allowed:false,reason:"PERMISSION_NOT_GRANTED"});
    }
  });
  it("bootstraps exactly one protected Founder and all canonical permissions", async () => {
    const rerun = await ensureFounderBootstrap(db, context(), "changed-email@pino.invalid");
    expect(rerun.created).toBe(false);
    expect(rerun.normalizedEmail).toBe(founderEmail);

    const counts = await db.prepare(`
      SELECT
        (SELECT count(*) FROM access_users) users,
        (SELECT count(*) FROM access_roles WHERE role_key='founder') founders,
        (SELECT count(*) FROM access_permissions) permissions,
        (SELECT count(*) FROM access_bootstrap_state) bootstrap_rows
    `).first<{ users: number; founders: number; permissions: number; bootstrap_rows: number }>();
    expect(counts?.users).toBe(1);
    expect(counts?.founders).toBe(1);
    expect(counts?.permissions).toBeGreaterThan(10);
    expect(counts?.bootstrap_rows).toBe(1);
  });

  it("gives protected GLOBAL Founder BO and TOS surface entry without a synthetic StaffMember", async () => {
    await expect(service.authorizeSurface(founder, "BO", {})).resolves.toBeUndefined();
    await expect(service.authorize(founder, "access.role.create", {})).resolves.toBeUndefined();
    expect(founder.staffMemberId).toBeNull();
    await expect(service.authorizeSurface(founder, "TOS", {})).resolves.toBeUndefined();
    await expect(service.authorize(founder, "staff.profile.view_self", {})).rejects.toMatchObject({
      code: "ACCESS_PERMISSION_DENIED",
    });
  });

  it("allows Founder into TOS only after linking a real active StaffMember and using normal TOS permission semantics", async () => {
    const staffMemberId = createCanonicalId<"staff_member">();
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
      .bind(staffMemberId, "Founder", at, at).run();
    await db.prepare(`UPDATE access_users SET staff_member_id=?, updated_at=? WHERE id=?`)
      .bind(staffMemberId, new Date().toISOString(), founder.userId)
      .run();
    founder = await service.validatePrincipal({ ...founder, staffMemberId });

    await expect(service.authorizeSurface(founder, "TOS", { targetStaffMemberId: staffMemberId }, {
      staffMemberId,
      active: true,
    })).resolves.toBeUndefined();
    await expect(service.authorize(founder, "workforce.availability.submit", {
      targetStaffMemberId: staffMemberId,
    })).resolves.toBeUndefined();
  });

  it("requires BO entry separately from BO feature permissions", async () => {
    const staff = await createStaffUser("bo-gate@pino.invalid");
    const featureRole = await service.createRole(context(), founder, {
      roleKey: "bo-feature-only",
      displayName: "BO feature only",
      permissionKeys: ["access.user.view"],
    });
    await service.assignRole(context(), founder, { userId: staff.userId, roleId: featureRole, scopeType: "GLOBAL", scopeId: null });
    await expect(service.authorize(staff.principal, "access.user.view", {})).resolves.toBeUndefined();
    await expect(service.authorizeSurface(staff.principal, "BO", {})).rejects.toMatchObject({ code: "ACCESS_SURFACE_DENIED" });

    const entryRole = await service.createRole(context(), founder, {
      roleKey: "bo-entry-test",
      displayName: "BO entry test",
      permissionKeys: ["team.bo.access"],
    });
    await service.assignRole(context(), founder, { userId: staff.userId, roleId: entryRole, scopeType: "GLOBAL", scopeId: null });
    await expect(service.authorizeSurfaceEntry(staff.principal, "BO")).resolves.toBeUndefined();
    await expect(service.authorizeSurface(staff.principal, "BO", {})).resolves.toBeUndefined();
  });

  it("PAP-1337 denies HO admission to a non-Founder even with GLOBAL BO permissions", async () => {
    const staff = await createStaffUser("ho-non-founder-contract@pino.invalid");
    const role = await service.createRole(context(), founder, {
      roleKey: "ho-contract-non-founder",
      displayName: "HO negative authorization test",
      permissionKeys: ["team.bo.access", "bo.operations.view"],
    });
    await service.assignRole(context(), founder, { userId: staff.userId, roleId: role, scopeType: "GLOBAL", scopeId: null });
    expect((await executeBoAccessAsPrincipal(env, { method: "GET", path: "context" }, staff.principal)).status).toBe(200);
    expect((await executeBoAccessAsPrincipal(env, { method: "GET", path: "ho/admission" }, staff.principal)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env, { method: "GET", path: "ho/admission" }, founder)).status).toBe(200);
  });

  it("lets scoped BO entry grants open the shell without weakening resource scope", async () => {
    const staff = await createStaffUser("bo-path-entry@pino.invalid");
    const pathA = createCanonicalId<"path_program">(), pathB = createCanonicalId<"path_program">();
    const role = await service.createRole(context(), founder, { roleKey: "bo-path-entry-test", displayName: "BO Path entry test", permissionKeys: ["team.bo.access"] });
    await service.assignRole(context(), founder, { userId: staff.userId, roleId: role, scopeType: "PATH", scopeId: pathA });

    await expect(service.authorizeSurfaceEntry(staff.principal, "BO")).resolves.toBeUndefined();
    await expect(service.authorizeSurface(staff.principal, "BO", {})).rejects.toMatchObject({ details: { reason: "BO_ENTITLEMENT_REQUIRED" } });
    await expect(service.authorizeSurface(staff.principal, "BO", { pathId: pathA })).resolves.toBeUndefined();
    await expect(service.authorizeSurface(staff.principal, "BO", { pathId: pathB })).rejects.toMatchObject({ details: { reason: "BO_ENTITLEMENT_REQUIRED" } });
  });

  it("allows Center-scoped billing read of the path-independent Product Plan catalog without widening resource authorization", async () => {
    const staff = await createStaffUser("billing-center-catalog@pino.invalid");
    const centerId = createCanonicalId<"center">();
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Billing Center Catalog','Asia/Ho_Chi_Minh','active',?,?)`)
      .bind(centerId, `billing-center-${centerId.slice(-8)}`, at, at).run();
    const role = await service.createRole(context(), founder, {
      roleKey: `billing-center-${staff.userId.slice(-8)}`,
      displayName: "Billing Center catalog",
      permissionKeys: ["team.bo.access", "billing.view"],
    });
    await service.assignRole(context(), founder, { userId: staff.userId, roleId: role, scopeType: "CENTER", scopeId: centerId });

    await expect(service.authorizeSurfaceEntry(staff.principal, "BO")).resolves.toBeUndefined();
    await expect(service.authorizeFeatureEntry(staff.principal, "billing.view")).resolves.toBeUndefined();
    await expect(service.authorize(staff.principal, "billing.view", {})).rejects.toMatchObject({ details: { reason: "SCOPE_MISMATCH" } });

    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "billing/product-plans" }, staff.principal);
    expect(response.status).toBe(200);
    expect(Array.isArray((response.body as { data?: unknown[] }).data)).toBe(true);
    expect((response.body as { data: unknown[] }).data.length).toBeGreaterThan(0);
  });

  it("derives TOS entry from active StaffMember proof plus a scoped TOS-applicable grant", async () => {
    const staff = await createStaffUser("tos-gate@pino.invalid");
    const centerA = createCanonicalId<"center">(), centerB = createCanonicalId<"center">();
    const role = await service.createRole(context(), founder, { roleKey: "tos-self-service-test", displayName: "TOS self service", permissionKeys: ["workforce.availability.submit"] });
    const assignmentId = await service.assignRole(context(), founder, { userId: staff.userId, roleId: role, scopeType: "CENTER", scopeId: centerA });

    await expect(service.authorizeSurface(staff.principal, "TOS", {}, { staffMemberId: staff.staffMemberId, active: true })).resolves.toBeUndefined();
    await expect(service.authorizeSurface(staff.principal, "TOS", { centerId: centerA }, { staffMemberId: staff.staffMemberId, active: true })).resolves.toBeUndefined();
    await expect(service.authorizeSurface(staff.principal, "TOS", { centerId: centerB }, { staffMemberId: staff.staffMemberId, active: true })).rejects.toMatchObject({ details: { reason: "TOS_PERMISSION_REQUIRED" } });
    await expect(service.authorizeSurface(staff.principal, "TOS", {}, { staffMemberId: staff.staffMemberId, active: false })).rejects.toMatchObject({ details: { reason: "TOS_STAFF_INACTIVE" } });

    await service.removeRoleAssignment(context(), founder, assignmentId);
    await expect(service.authorizeSurface(staff.principal, "TOS", {}, { staffMemberId: staff.staffMemberId, active: true })).rejects.toMatchObject({ details: { reason: "TOS_PERMISSION_REQUIRED" } });
  });

  it("serves self profile through Workforce transport for the exact CENTER-scoped Staff Check-In fixture grants", async () => {
    const staff = await createStaffUser("staff-checkin-profile-probe@pino.invalid");
    const centerId = createCanonicalId<"center">();
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Staff Check-In Profile Probe','Asia/Ho_Chi_Minh','active',?,?)`)
      .bind(centerId, `staff-checkin-profile-${centerId.slice(-8)}`, at, at).run();
    const role = await service.createRole(context(), founder, {
      roleKey: `staff-checkin-profile-${staff.userId.slice(-8)}`,
      displayName: "Staff Check-In profile fixture",
      permissionKeys: ["staff.profile.view_self", "staff.profile.update_self", "staff.schedule.view_self", "staff.timekeeping.view_self", "staff.timekeeping.record_self"],
    });
    await service.assignRole(context(), founder, { userId: staff.userId, roleId: role, scopeType: "CENTER", scopeId: centerId });

    const response = await executeWorkforceAsPrincipal(env, { method: "GET", path: "profile" }, staff.principal);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: { id: staff.staffMemberId, status: "active" } });

    const updated = await executeWorkforceAsPrincipal(env, { method: "PATCH", path: "profile", body: { mobile: "0901234567" } }, staff.principal);
    expect(updated.status).toBe(200);
    // PAP-2273 · Core migration verification and M3 handoff: actor mobile is returned in canonical international form.
    expect(updated.body).toMatchObject({ data: { id: staff.staffMemberId, mobile: "+84901234567" } });
  });

  it("enforces exact scopes and GLOBAL-only permission constraints", () => {
    const principal = syntheticPrincipal();
    const centerA = createCanonicalId<"center">();
    const centerB = createCanonicalId<"center">();
    const globalOnlyGrant = grant("access.user.manage", "CENTER", centerA);
    const editGrant = grant("workforce.plan.edit", "CENTER", centerA);

    expect(evaluateFeatureAuthorization(principal, "access.user.manage", { centerId: centerA }, [globalOnlyGrant])).toEqual({ allowed: false, reason: "SCOPE_MISMATCH" });
    expect(evaluateFeatureAuthorization(principal, "workforce.plan.edit", { centerId: centerA }, [editGrant]).allowed).toBe(true);
    expect(evaluateFeatureAuthorization(principal, "workforce.plan.edit", { centerId: centerB }, [editGrant])).toEqual({ allowed: false, reason: "SCOPE_MISMATCH" });
  });

  it("enforces target-self policy for Workforce self-service", () => {
    const principal = syntheticPrincipal();
    const own = principal.staffMemberId!;
    const other = createCanonicalId<"staff_member">();
    const selfService = grant("workforce.availability.submit", "GLOBAL", null, "TOS", "SELF_STAFF_ONLY");
    expect(evaluateFeatureAuthorization(principal, "workforce.availability.submit", { targetStaffMemberId: own }, [selfService]).allowed).toBe(true);
    expect(evaluateFeatureAuthorization(principal, "workforce.availability.submit", { targetStaffMemberId: other }, [selfService])).toEqual({ allowed: false, reason: "CONTEXTUAL_POLICY_DENIED" });
  });

  it("keeps scoped self-profile mutations bound to canonical resource scope while retaining subject-only reads", () => {
    const principal = syntheticPrincipal();
    const own = principal.staffMemberId!;
    const other = createCanonicalId<"staff_member">();
    const center = createCanonicalId<"center">();
    const foreignCenter = createCanonicalId<"center">();
    const profileRead = grant("staff.profile.view_self", "CENTER", center, "TOS", "SELF_STAFF_ONLY");
    const profileUpdate = grant("staff.profile.update_self", "CENTER", center, "TOS", "SELF_STAFF_ONLY");

    expect(evaluateFeatureAuthorization(principal, "staff.profile.view_self", { targetStaffMemberId: own }, [profileRead]).allowed).toBe(true);
    expect(evaluateFeatureAuthorization(principal, "staff.profile.view_self", { targetStaffMemberId: other }, [profileRead])).toEqual({ allowed: false, reason: "CONTEXTUAL_POLICY_DENIED" });
    expect(evaluateFeatureAuthorization(principal, "staff.profile.view_self", { targetStaffMemberId: own, centerId: foreignCenter }, [profileRead])).toEqual({ allowed: false, reason: "SCOPE_MISMATCH" });
    expect(evaluateFeatureAuthorization(principal, "staff.profile.update_self", { targetStaffMemberId: own }, [profileUpdate])).toEqual({ allowed: false, reason: "SCOPE_MISMATCH" });
    expect(evaluateFeatureAuthorization(principal, "staff.profile.update_self", { targetStaffMemberId: own, centerId: center }, [profileUpdate]).allowed).toBe(true);
    expect(evaluateFeatureAuthorization(principal, "staff.profile.update_self", { targetStaffMemberId: other, centerId: center }, [profileUpdate])).toEqual({ allowed: false, reason: "CONTEXTUAL_POLICY_DENIED" });
    expect(evaluateFeatureAuthorization(principal, "staff.profile.update_self", { targetStaffMemberId: own, centerId: foreignCenter }, [profileUpdate])).toEqual({ allowed: false, reason: "SCOPE_MISMATCH" });
  });

  it("denies unknown and suspended canonical principals promptly", async () => {
    const unknown: AccessPrincipal = { userId: createCanonicalId<"access_user">(), staffMemberId: null, externalProvider: "local_password", externalSubject: "local-password:unknown", email: "unknown@pino.invalid" };
    await expect(service.validatePrincipal(unknown)).rejects.toMatchObject({ code: "ACCESS_PRINCIPAL_UNKNOWN" });
    const staff = await createStaffUser("suspend-me@pino.invalid");
    await db.prepare(`UPDATE access_users SET status='suspended', updated_at=? WHERE id=?`).bind(new Date().toISOString(), staff.userId).run();
    await expect(service.validatePrincipal(staff.principal)).rejects.toMatchObject({ code: "ACCESS_USER_INACTIVE" });
  });
  it("duplicates eligible custom roles once and protects Founder from duplication", async () => {
    const source = await service.createRole(context(), founder, {
      roleKey: "source-role-test",
      displayName: "Source role",
      permissionKeys: ["student.profile.view", "team.bo.access"],
    });
    const copy = await service.duplicateRole(context(), founder, source, { roleKey: "copy-role-test", displayName: "Copy role" });
    const copied = await db.prepare(`SELECT count(*) count FROM access_role_permissions WHERE role_id=?`).bind(copy).first<{ count: number }>();
    expect(copied?.count).toBe(2);

    const founderRole = await db.prepare(`SELECT id FROM access_roles WHERE role_key='founder'`).first<{ id: string }>();
    await expect(service.duplicateRole(context(), founder, parseCanonicalId<"access_role">(founderRole!.id), { roleKey: "bad-copy", displayName: "Bad copy" })).rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });
  });

  it("denies direct database attempts to remove the final Founder recovery path", async () => {
    const bootstrap = await db.prepare(`SELECT founder_user_id userId, founder_role_id roleId FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<{ userId: string; roleId: string }>();
    const assignment = await db.prepare(`SELECT id FROM access_role_assignments WHERE user_id=? AND role_id=? AND status='active'`).bind(bootstrap!.userId, bootstrap!.roleId).first<{ id: string }>();
    await expect(db.prepare(`UPDATE access_role_assignments SET status='removed' WHERE id=?`).bind(assignment!.id).run()).rejects.toThrow(/last active founder assignment/i);
    await expect(db.prepare(`UPDATE access_users SET status='suspended' WHERE id=?`).bind(bootstrap!.userId).run()).rejects.toThrow(/last active founder user/i);
    await expect(db.prepare(`UPDATE access_roles SET status='archived' WHERE id=?`).bind(bootstrap!.roleId).run()).rejects.toThrow(/founder role is protected/i);
  });

  it("writes access audit for successful administration mutations", async () => {
    const row = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action LIKE 'ACCESS_%'`).first<{ count: number }>();
    expect(row?.count).toBeGreaterThan(5);
  });
});

async function createStaffUser(email: string): Promise<{ userId: ReturnType<typeof createCanonicalId<"access_user">>; staffMemberId: ReturnType<typeof createCanonicalId<"staff_member">>; principal: AccessPrincipal; email: string }> {
  const userId = createCanonicalId<"access_user">();
  const staffMemberId = createCanonicalId<"staff_member">();
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffMemberId, email, now, now),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, now, now),
  ]);
  const principal = await service.validatePrincipal({ userId, staffMemberId, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email });
  return { userId, staffMemberId, principal, email };
}

function syntheticPrincipal(): AccessPrincipal {
  return {
    userId: createCanonicalId<"access_user">(),
    staffMemberId: createCanonicalId<"staff_member">(),
    externalProvider: "local_password",
    externalSubject: "local-password:synthetic",
    email: "synthetic@pino.invalid",
  };
}
function grant(
  permissionKey: string,
  scopeType: "GLOBAL" | "CENTER" | "PATH" | "RUNNING_CLASS",
  scopeId: ReturnType<typeof createCanonicalId> | null,
  surfaceApplicability: "TOS" | "BO" | "BOTH" = "BO",
  contextualPolicy: string | null = null,
): EffectiveGrant {
  return {
    roleId: createCanonicalId<"access_role">(),
    roleKey: "synthetic-role",
    roleType: "custom",
    scopeType,
    scopeId,
    permissionKey,
    surfaceApplicability,
    contextualPolicy,
  };
}

describe("Ward catalog Manager entry scope", () => {
  it("allows center-scoped Manager grants to read the shared Ward catalog while global-only mutations remain denied", () => {
    const centerId = createCanonicalId<"center">();
    expect(getPermissionDefinition("pinoria.ward.catalog.view")?.allowedScopes).toContain("CENTER");
    expect(evaluateFeatureEntryAuthorization("pinoria.ward.catalog.view", [grant("pinoria.ward.catalog.view", "CENTER", centerId)]).allowed).toBe(true);
    expect(evaluateFeatureEntryAuthorization("pinoria.ward.catalog.manage", [grant("pinoria.ward.catalog.manage", "CENTER", centerId)]).allowed).toBe(false);
  });
});
