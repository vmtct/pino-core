import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { executeParentMemberHttpRequest } from "../src/transport/member/member-http-transport";

describe("ParentMemberControlPlane boundary", () => {
  it("fails closed for routes outside the Parent/member surface", async () => {
    const response = await executeParentMemberHttpRequest(
      env,
      new Request("https://member-core.internal/health"),
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    await expect(response.json()).resolves.toMatchObject({
      error: { message: "Member operation not found" },
    });
  });

  it("dispatches only the governed Parent/member auth transport", async () => {
    const response = await executeParentMemberHttpRequest(
      env,
      new Request("https://member-core.internal/v1/parent-auth/challenges", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifierType: "PHONE", identifierValue: "+84999999999" }),
      }),
    );

    expect(response.status).toBe(410);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "PARENT_OTP_LOGIN_RETIRED" },
    });
  });
});
