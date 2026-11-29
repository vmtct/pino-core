// PAP-2437: local synthetic regression for the existing Team authority boundaries.
// This does not issue a support session or implement the new VIEW runtime.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { WorkforceStaffMemberAccessProofProvider } from "../src/modules/workforce/application/staff-member-access-proof-provider";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const context = () => createRequestContext("development");

describe("PAP-2437 existing Team subject authority boundaries", () => {
  it("requires explicit Person linkage, current Center grants and non-Founder subject permissions", async () => {
    const access = new AccessService(db);
    const bootstrap = await ensureFounderBootstrap(db, context(), "pap2437-team-founder@pino.invalid");
    const founder = await access.validatePrincipal({
      userId: bootstrap.founderUserId, staffMemberId: null,
      externalProvider: "local_password", externalSubject: "local-password:" + bootstrap.founderUserId,
      email: bootstrap.normalizedEmail,
    });
    const at = new Date().toISOString();
    const staffMemberId = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    const centerId = createCanonicalId<"center">();
    const otherCenterId = createCanonicalId<"center">();
    const otherStaffId = createCanonicalId<"staff_member">();
    const email = "pap2437-team-" + userId.slice(-8) + "@pino.invalid";
    const subject: AccessPrincipal = {
      userId, staffMemberId, email, externalProvider: "local_password",
      externalSubject: "local-password:" + userId,
    };
    await db.batch([
      ...[centerId, otherCenterId].map(id => db.prepare(
        "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)",
      ).bind(id, "pap2437-" + id.slice(-8), "Synthetic Center", at, at)),
      db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)")
        .bind(staffMemberId, "Synthetic Staff", email, at, at),
      db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
        .bind(userId, staffMemberId, at, at),
    ]);
    const people = new PersonIdentityService(db);
    expect(await people.personForStaff(staffMemberId)).toBeNull();
    const person = await people.createAndLinkStaff(context(), staffMemberId);
    expect((await people.personForStaff(staffMemberId))?.id).toBe(person.id);
    await access.validatePrincipal(subject);
    await expect(access.validatePrincipal({ ...subject, staffMemberId: otherStaffId })).rejects.toThrow();
    await expect(access.authorizeFounderHo(subject)).rejects.toThrow();
    await expect(access.authorizeSurface(subject, "BO", { centerId })).rejects.toThrow();

    const roleId = await access.createRole(context(), founder, {
      roleKey: "pap2437-team-" + userId.slice(-8), displayName: "Synthetic Team scope",
      permissionKeys: ["team.bo.access", "staff.record.view", "staff.profile.view_self"],
    });
    const assignmentId = await access.assignRole(context(), founder, {
      userId, roleId, scopeType: "CENTER", scopeId: centerId,
    });
    const proof = await new WorkforceStaffMemberAccessProofProvider(db).getProof(staffMemberId);
    expect(proof).toMatchObject({ staffMemberId, active: true });
    await access.authorizeSurface(subject, "BO", { centerId });
    await access.authorize(subject, "staff.record.view", { centerId });
    await expect(access.authorizeSurface(subject, "BO", { centerId: otherCenterId })).rejects.toThrow();
    await expect(access.authorize(subject, "staff.record.view", { centerId: otherCenterId })).rejects.toThrow();
    await expect(access.authorizeFounderHo(subject)).rejects.toThrow();
    await access.authorizeSurface(subject, "TOS", {}, proof);
    await expect(access.authorizeSurface(subject, "TOS", {}, null)).rejects.toThrow();
    await expect(access.authorizeSurface(subject, "TOS", {}, { staffMemberId, active: false })).rejects.toThrow();
    await access.authorize(subject, "staff.profile.view_self", { centerId, targetStaffMemberId: staffMemberId });
    await expect(access.authorize(subject, "staff.profile.view_self", { centerId, targetStaffMemberId: otherStaffId })).rejects.toThrow();

    await access.removeRoleAssignment(context(), founder, assignmentId);
    await expect(access.authorizeSurface(subject, "BO", { centerId })).rejects.toThrow();
    await expect(access.authorizeSurface(subject, "TOS", {}, proof)).rejects.toThrow();
    expect((await people.personForStaff(staffMemberId))?.id).toBe(person.id);
  });
});
