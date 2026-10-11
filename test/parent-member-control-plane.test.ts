import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { executeParentMemberHttpRequest } from "../src/transport/member/member-http-transport";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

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

  it("keeps governed MEMBER Open Studio commands on the private control plane", async () => {
    const studentId = createCanonicalId<"student_profile">();
    const response = await executeParentMemberHttpRequest(
      env,
      new Request(`https://member-core.internal/v1/member/students/${studentId}/open-studio/admissions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    await expect(response.json()).resolves.toMatchObject({
      error: { message: "Member authentication is required" },
    });
  });

  it("dispatches governed Piano library reads on the private member control plane", async () => {
    const studentId = createCanonicalId<"student_profile">();
    const pathProgramId = createCanonicalId<"path_program">();
    const response = await executeParentMemberHttpRequest(
      env,
      new Request(`https://member-core.internal/v1/member/students/${studentId}/piano/library?pathProgramId=${pathProgramId}`),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    await expect(response.json()).resolves.toMatchObject({
      error: { message: "Member authentication is required" },
    });
  });

  it("dispatches governed Piano Practice reads on the private member control plane", async () => {
    const studentId = createCanonicalId<"student_profile">();
    const resourceId = createCanonicalId<"practice_resource">();
    const response = await executeParentMemberHttpRequest(
      env,
      new Request(`https://member-core.internal/v1/member/students/${studentId}/piano/practice-resources/${resourceId}`),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    await expect(response.json()).resolves.toMatchObject({
      error: { message: "Member authentication is required" },
    });
  });

  it("keeps protected Piano Practice media behind the private member auth boundary", async () => {
    const studentId = createCanonicalId<"student_profile">();
    const resourceId = createCanonicalId<"practice_resource">();
    const pageId = createCanonicalId<"practice_page">();
    const response = await executeParentMemberHttpRequest(
      env,
      new Request(`https://member-core.internal/v1/member/students/${studentId}/piano/practice-resources/${resourceId}/pages/${pageId}/media/SHEET`),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    await expect(response.json()).resolves.toMatchObject({
      error: { message: "Member authentication is required" },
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
