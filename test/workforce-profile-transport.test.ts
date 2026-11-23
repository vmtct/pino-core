import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";

it("normalizes blank optional self-profile strings to null", async () => {
  const context = createRequestContext("development");
  const founderEmail = "profile-transport-founder@pino.invalid";
  const bootstrap = await ensureFounderBootstrap(env.DB, context, founderEmail);
  const access = new AccessService(env.DB);
  const founder: AccessPrincipal = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
  const userId = createCanonicalId<"access_user">();
  const staffMemberId = createCanonicalId<"staff_member">();
  const personId = createCanonicalId<"person">();
  const email = "profile-transport-staff@pino.invalid";
  const at = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,legal_address,department,role_label,employment_type,created_at,updated_at) VALUES(?,?,'active',?,'old-address','Operations','Manager','FULL_TIME',?,?)`).bind(staffMemberId, "Profile Transport Staff", email, at, at),
    env.DB.prepare(`INSERT INTO persons(id,full_name,mobile,created_at,updated_at,version) VALUES(?,?,?,?,?,1)`).bind(personId, "Profile Transport Staff", "+84900000000", at, at),
    env.DB.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)`).bind(staffMemberId, personId, at),
    env.DB.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
  ]);
  const roleId = await access.createRole(context, founder, {
    roleKey: `profile-transport-${userId}`,
    displayName: "Profile transport self service",
    permissionKeys: ["staff.profile.view_self", "staff.profile.update_self"],
  });
  await access.assignRole(context, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  const principal: AccessPrincipal = { userId, staffMemberId, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email };

  const before = await executeWorkforceAsPrincipal(env, { method: "GET", path: "profile" }, principal);
  expect(before.status).toBe(200);
  expect(before.body).toMatchObject({ data: {
    id: staffMemberId,
    displayLabel: "Profile Transport Staff",
    department: "Operations",
    roleLabel: "Manager",
    employmentType: "FULL_TIME",
  } });

  const response = await executeWorkforceAsPrincipal(env, {
    method: "PATCH",
    path: "profile",
    body: { email: ` ${email} `, mobile: "  ", legalAddress: "" },
  }, principal);

  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ data: {
    id: staffMemberId,
    department: "Operations",
    roleLabel: "Manager",
    employmentType: "FULL_TIME",
    email,
    mobile: null,
    legalAddress: null,
  } });
});