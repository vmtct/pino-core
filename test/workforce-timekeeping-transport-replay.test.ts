import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";

it("fails timekeeping mutations closed when Idempotency-Key is missing", async () => {
  const ctx = createRequestContext("development");
  const bootstrap = await ensureFounderBootstrap(env.DB, ctx, "timekeeping-replay-founder@pino.invalid");
  const access = new AccessService(env.DB);
  const founder: AccessPrincipal = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };
  const staffMemberId = createCanonicalId<"staff_member">();
  const userId = createCanonicalId<"access_user">();
  const at = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffMemberId, "Replay Guard Staff", at, at),
    env.DB.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
  ]);
  const roleId = await access.createRole(ctx, founder, {
    roleKey: `timekeeping-replay-${userId}`,
    displayName: "Timekeeping replay guard",
    permissionKeys: ["staff.timekeeping.record_self"],
  });
  await access.assignRole(ctx, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  const principal: AccessPrincipal = {
    userId,
    staffMemberId,
    externalProvider: "local_password",
    externalSubject: `local-password:${userId}`,
    email: "timekeeping-replay@pino.invalid",
  };

  for (const path of ["timekeeping/check-in", "timekeeping/check-out"]) {
    const body = path.endsWith("check-in")
      ? { centerId: createCanonicalId<"center">(), assignmentId: createCanonicalId<"shift_assignment">() }
      : {};
    const response = await executeWorkforceAsPrincipal(env, { method: "POST", path, body }, principal);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      error: {
        code: "PLATFORM_INVALID_INPUT",
        message: "Idempotency-Key is required for timekeeping mutations",
      },
    });
  }
});
