import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StaffCurrentContactEditService, normalizeStaffContactEdit, type StaffContactEditReceipt } from "../src/app/staff-current-contact-edit-service";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import { dispatchStaffOnboardingTransport } from "../src/transport/bo/staff-onboarding-transport";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-12-01T09:00:00.000Z";
const next = "2026-12-01T09:00:00.001Z";
const ctx = () => createRequestContext("development");
let access: AccessService;
let founder: AccessPrincipal;
const full = ["team.bo.access", "staff.record.view", "staff.record.update"];
beforeAll(async () => {
  const b = await ensureFounderBootstrap(db, ctx(), "contact-edit-founder@pino.invalid");
  await ensurePermissionRegistry(db, ctx());
  access = new AccessService(db);
  founder = { userId: b.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "synthetic-founder", email: b.normalizedEmail };
});
async function center() {
  const id = createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id, "contact-" + id.slice(-8), "Synthetic Center", at, at).run();
  return id;
}
async function fixture(permissions = full) {
  const centerId = await center(), otherCenter = await center(), staffId = createCanonicalId<"staff_member">(), userId = createCanonicalId<"access_user">();
  const email = "staff-" + staffId.slice(-8) + "@example.invalid";
  await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,legal_address,created_at,updated_at) VALUES(?,?,'active',?,?,?,?)")
    .bind(staffId, "Synthetic Staff", email, "Synthetic original address", at, at).run();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId, at, at).run();
  const roleId = await access.createRole(ctx(), founder, { roleKey: "contact-" + userId.slice(-8), displayName: "Synthetic contact editor", permissionKeys: permissions });
  await access.assignRole(ctx(), founder, { userId, roleId, scopeType: "CENTER", scopeId: centerId });
  const membershipId = createCanonicalId<"staff_center_membership">();
  await db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT',?,?,?,?,?)")
    .bind(membershipId, staffId, centerId, "synthetic-" + membershipId, at, founder.userId, at, founder.userId).run();
  const principal: AccessPrincipal = { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: "synthetic-contact-editor", email: "actor@example.invalid" };
  const service = new StaffCurrentContactEditService(db, access, () => new Date(at));
  return { service, staffId, centerId, otherCenter, membershipId, principal, roleId, email };
}
const address = (value: string | null = "Synthetic corrected address") => ({ field: "currentAddress", expectedStaffUpdatedAt: at, expectedValue: "Synthetic original address", value });
async function snapshot(staffId: CanonicalId<"staff_member">) {
  return db.prepare("SELECT display_label,email,legal_address,updated_at,status FROM workforce_staff_members WHERE id=?").bind(staffId).first();
}
async function audits(staffId: CanonicalId<"staff_member">) {
  return (await db.prepare("SELECT action,payload_json FROM audit_events WHERE subject_id=? AND action='WORKFORCE_STAFF_CURRENT_CONTACT_CORRECTED'")
    .bind(staffId).all<{action: string; payload_json: string}>()).results;
}
describe("PAP-2488 current Staff contact correction", () => {
  it("validates a single ordinary contact field and rejects all unrelated or malformed writes", () => {
    expect(normalizeStaffContactEdit(address("  Synthetic corrected address  ")).value).toBe("Synthetic corrected address");
    for (const bad of [{ ...address(), field: "password" }, { ...address(), field: "bankName" }, { ...address(), pin: "synthetic" },
      { ...address(), expectedStaffUpdatedAt: "bad" }, { ...address(), value: "x".repeat(501) }, { ...address(), field: "email", value: "bad" }])
      expect(() => normalizeStaffContactEdit(bad)).toThrow();
  });
  it("writes only the selected canonical contact field, with monotonic CAS and metadata-only audit", async () => {
    const f = await fixture(), before = await snapshot(f.staffId);
    const receipt = await f.service.update(ctx(), f.principal, f.staffId, f.centerId, address());
    expect(receipt).toEqual({ staffMemberId: f.staffId, selectedCenterId: f.centerId, field: "currentAddress", staffUpdatedAt: next, changed: true });
    expect(await snapshot(f.staffId)).toEqual({ ...before, legal_address: "Synthetic corrected address", updated_at: next });
    const rows = await audits(f.staffId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.payload_json)).toEqual({ centerId: f.centerId, changedFields: ["currentAddress"], previousStaffUpdatedAt: at, staffUpdatedAt: next });
    await expect(f.service.update(ctx(), f.principal, f.staffId, f.centerId, address())).rejects.toMatchObject({ httpStatus: 409 });
    expect(await audits(f.staffId)).toHaveLength(1);
  });
  it("normalizes Staff-owned email without touching Access user or directory identity", async () => {
    const f = await fixture(), before = await snapshot(f.staffId);
    const email = "corrected-" + f.staffId.slice(-8) + "@example.invalid";
    await f.service.update(ctx(), f.principal, f.staffId, f.centerId, { field: "email", expectedStaffUpdatedAt: at, expectedValue: f.email, value: email.toUpperCase() });
    expect(await snapshot(f.staffId)).toEqual({ ...before, email, updated_at: next });
    expect((await audits(f.staffId))[0]?.payload_json).not.toContain(email);
  });
  it("leaves no audit or timestamp change for no-op, stale expected value or denied scope", async () => {
    const f = await fixture(), before = await snapshot(f.staffId);
    expect((await f.service.update(ctx(), f.principal, f.staffId, f.centerId, address("Synthetic original address"))).changed).toBe(false);
    await expect(f.service.update(ctx(), f.principal, f.staffId, f.centerId, { ...address(), expectedValue: "Other value" })).rejects.toMatchObject({ httpStatus: 409 });
    await expect(f.service.update(ctx(), f.principal, f.staffId, f.otherCenter, address())).rejects.toMatchObject({ httpStatus: 403 });
    await expect(f.service.update(createRequestContext("production"), f.principal, f.staffId, f.centerId, address())).rejects.toMatchObject({ httpStatus: 404 });
    await expect(f.service.update(ctx(), { ...f.principal, externalProvider: "support" }, f.staffId, f.centerId, address())).rejects.toMatchObject({ httpStatus: 403 });
    expect(await snapshot(f.staffId)).toEqual(before); expect(await audits(f.staffId)).toHaveLength(0);
    const reader = await fixture(["team.bo.access", "staff.record.view"]);
    await expect(reader.service.update(ctx(), reader.principal, reader.staffId, reader.centerId, address())).rejects.toMatchObject({ httpStatus: 403 });
    expect(await audits(reader.staffId)).toHaveLength(0);
  });
  it("atomically rejects a membership ending after final application authorization", async () => {
    const f = await fixture(), before = await snapshot(f.staffId);
    let calls = 0;
    const wrapped = {
      validatePrincipal: access.validatePrincipal.bind(access), authorizeSurface: access.authorizeSurface.bind(access),
      async authorize(principal: AccessPrincipal, key: string, resource: Parameters<AccessService["authorize"]>[2]) {
        await access.authorize(principal, key, resource);
        if (key === "staff.record.update" && ++calls === 2) {
          await db.prepare("UPDATE workforce_staff_center_memberships SET status='ENDED',version=version+1,updated_at=?,updated_by_user_id=?,ended_at=?,ended_by_user_id=? WHERE id=?")
            .bind(next, founder.userId, next, founder.userId, f.membershipId).run();
        }
      },
    };
    const service = new StaffCurrentContactEditService(db, wrapped, () => new Date(at));
    await expect(service.update(ctx(), f.principal, f.staffId, f.centerId, address())).rejects.toMatchObject({ httpStatus: 409 });
    expect(await snapshot(f.staffId)).toEqual(before); expect(await audits(f.staffId)).toHaveLength(0);
  });

  it("atomically rejects a role permission revoked after final application authorization", async () => {
    const f = await fixture(), before = await snapshot(f.staffId);
    let calls = 0;
    const wrapped = {
      validatePrincipal: access.validatePrincipal.bind(access), authorizeSurface: access.authorizeSurface.bind(access),
      async authorize(principal: AccessPrincipal, key: string, resource: Parameters<AccessService["authorize"]>[2]) {
        await access.authorize(principal, key, resource);
        if (key === "staff.record.update" && ++calls === 2) {
          await db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id=(SELECT id FROM access_permissions WHERE permission_key='staff.record.update')")
            .bind(f.roleId).run();
        }
      },
    };
    const service = new StaffCurrentContactEditService(db, wrapped, () => new Date(at));
    await expect(service.update(ctx(), f.principal, f.staffId, f.centerId, address())).rejects.toMatchObject({ httpStatus: 403 });
    expect(await snapshot(f.staffId)).toEqual(before); expect(await audits(f.staffId)).toHaveLength(0);
  });
  it("mounted Core route accepts one selected Center and exact CAS, with current-profile readback", async () => {
    const f = await fixture(), path = "workforce/staff-records/" + f.staffId + "/current-contact-correction";
    const request = { method: "POST", path, resource: { centerId: f.centerId }, body: address() };
    for (const malformed of [{ ...request, method: "GET" }, { method: "POST", path, body: address() },
      { ...request, body: { ...address(), password: "synthetic" } },
      { ...request, resource: { centerId: f.centerId, pathId: f.otherCenter } },
      { ...request, idempotencyKey: "unsupported" }]) {
      expect((await executeBoAccessAsPrincipal(env, malformed, f.principal)).status).toBe(400);
    }
    expect((await executeBoAccessAsPrincipal(env, { ...request, resource: { centerId: f.otherCenter } }, f.principal)).status).toBe(403);
    await expect(dispatchStaffOnboardingTransport(env, createRequestContext("production"), f.principal, request)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(dispatchStaffOnboardingTransport(env, ctx(), { ...f.principal, externalProvider: "support" }, request)).rejects.toMatchObject({ httpStatus: 403 });
    expect(await audits(f.staffId)).toHaveLength(0);
    const response = await executeBoAccessAsPrincipal(env, request, f.principal);
    expect(response.status).toBe(200);
    const receipt = (response.body as { data: StaffContactEditReceipt }).data;
    expect(receipt).toEqual({ staffMemberId: f.staffId, selectedCenterId: f.centerId, field: "currentAddress",
      staffUpdatedAt: receipt.staffUpdatedAt, changed: true });
    expect(typeof receipt.staffUpdatedAt).toBe("string");
    expect(Number.isFinite(Date.parse(receipt.staffUpdatedAt))).toBe(true);
    const read = await executeBoAccessAsPrincipal(env, { method: "GET",
      path: "workforce/staff-records/" + f.staffId + "/current-profile", resource: { centerId: f.centerId } }, f.principal);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ data: { staffMemberId: f.staffId, selectedCenterId: f.centerId, currentAddress: address().value,
      email: f.email, staffUpdatedAt: receipt.staffUpdatedAt } });
    expect((await executeBoAccessAsPrincipal(env, request, f.principal)).status).toBe(409);
    const rows = await audits(f.staffId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.payload_json).not.toContain("Synthetic corrected address");
  });

});
