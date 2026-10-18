import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

let founder: AccessPrincipal;
const centerId = createCanonicalId<"center">();
beforeAll(async () => {
  const boot = await ensureFounderBootstrap(env.DB, createRequestContext("development"), "bo-visit-guard-founder@pino.invalid");
  await ensurePermissionRegistry(env.DB, createRequestContext("development"));
  founder = { userId:boot.founderUserId, staffMemberId:null, externalProvider:"local_password", externalSubject:`local-password:${boot.founderUserId}`, email:boot.normalizedEmail };
});
describe("BO Student Visit transport safety", () => {
  it("rejects missing Center scope before returning Visit records", async () => {
    const result = await executeBoAccessAsPrincipal(env,{method:"GET",path:"student-visits"},founder);
    expect(result.status).toBe(400);
  });
  it("returns 404 rather than leaking an unknown or foreign Center Visit", async () => {
    const result = await executeBoAccessAsPrincipal(env,{method:"GET",path:`student-visits/${createCanonicalId<"student_visit">()}`,body:{centerId}},founder);
    expect(result.status).toBe(404);
  });
  it("denies a non-privileged principal before returning Center Visit data", async () => {
    const userId = createCanonicalId<"access_user">();
    const now = new Date().toISOString();
    await env.DB.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,?,?,?)`)
      .bind(userId,"active",now,now).run();
    const visitor: AccessPrincipal = { userId, staffMemberId:null, externalProvider:"local_password", externalSubject:`local-password:${userId}`, email:"bo-visit-unprivileged@pino.invalid" };
    const result = await executeBoAccessAsPrincipal(env,{method:"GET",path:"student-visits",body:{centerId}},visitor);
    expect(result.status).toBe(403);
  });  it("does not admit manual check-in without enrollment authority", async () => {
    const result = await executeBoAccessAsPrincipal(env,{method:"POST",path:"student-visits/check-in",body:{centerId}},founder);
    expect(result.status).toBe(501);
    expect(JSON.stringify(result.body)).toContain("STUDENT_VISIT_BO_CHECK_IN_NOT_READY");
  });
});
