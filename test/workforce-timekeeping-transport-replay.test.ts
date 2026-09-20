import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";

it("keeps legacy timekeeping transport compatible when Idempotency-Key is omitted", async () => {
  const principal: AccessPrincipal = {
    userId: createCanonicalId<"access_user">(),
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: "legacy-no-key",
    email: "legacy-no-key@pino.invalid",
  };
  const response = await executeWorkforceAsPrincipal(env, {
    method: "POST",
    path: "timekeeping/check-in",
    body: {
      centerId: createCanonicalId<"center">(),
      assignmentId: createCanonicalId<"shift_assignment">(),
    },
  }, principal);

  expect(response.status).toBe(403);
  expect(response.body).toMatchObject({ error: { code: "ACCESS_PRINCIPAL_UNKNOWN" } });
});
