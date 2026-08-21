import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceRequest } from "../src/transport/workforce/workforce-transport";

it("normalizes blank optional self-profile strings to null", async () => {
  const context = createRequestContext("development");
  const founderEmail = "profile-transport-founder@pino.invalid";
  await ensureFounderBootstrap(env.DB, context, founderEmail);
  const access = new AccessService(env.DB);
  const founder = await access.resolvePrincipal(identity("profile-transport-founder", founderEmail));
  const userId = createCanonicalId<"access_user">();
  const staffMemberId = createCanonicalId<"staff_member">();
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `profile-transport-${userId}`;
  const email = "profile-transport-staff@pino.invalid";
  const at = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,mobile,legal_address,created_at,updated_at) VALUES(?,?,'active',?,'old-mobile','old-address',?,?)`).bind(staffMemberId, "Profile Transport Staff", email, at, at),
    env.DB.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
    env.DB.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId, userId, subject, email, at, at),
  ]);
  const roleId = await access.createRole(context, founder, {
    roleKey: `profile-transport-${userId}`,
    displayName: "Profile transport self service",
    permissionKeys: ["staff.profile.view_self", "staff.profile.update_self"],
  });
  await access.assignRole(context, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });

  const response = await executeWorkforceRequest(env, {
    method: "PATCH",
    path: "profile",
    body: { email: ` ${email} `, mobile: "  ", legalAddress: "" },
  }, identity(subject, email));

  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ data: { id: staffMemberId, email, mobile: null, legalAddress: null } });
});

function identity(subject: string, email: string): VerifiedAccessIdentity {
  return { provider: "cloudflare_access", subject, email, issuer: "https://test.cloudflareaccess.com", audience: ["test-aud"], expiresAt: 4_000_000_000 };
}
