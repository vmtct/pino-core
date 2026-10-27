import { describe, expect, it } from "vitest";
import { dispatchLearnerLifecycleTransport } from "../src/transport/bo/learner-lifecycle-transport";
import { createRequestContext } from "../src/app/request-context";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import type { BoAccessRequest } from "../src/transport/bo/bo-transport";

function stub() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const authorizations: string[] = [];
  const id = createCanonicalId<"parent_user">();
  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          calls.push({ sql, params });
          return {
            first() { return Promise.resolve({ total: 1 }); },
            all() {
              return Promise.resolve({ results: [{
                id, display_name: "Current Parent", updated_at: "2026-10-27T00:00:00Z",
                linked_student_count: 1, primary_contact: "+84901234567", contact_type: "PHONE",
              }] });
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  const access = {
    getAuthorizedBoFeatureCenterScope(_principal: unknown, permission: string) {
      authorizations.push(permission);
      return Promise.resolve({ global: true, centerIds: [] });
    },
    authorizeSurface() { return Promise.resolve(); },
    authorize() { return Promise.resolve(); },
  } as unknown as AccessService;
  const principal = { userId: createCanonicalId<"access_user">() } as AccessPrincipal;
  const env = { DB: db } as Env;
  const context = createRequestContext("development");
  return { calls, authorizations, env, access, principal, context, id };
}
const execute = (s: ReturnType<typeof stub>, request: BoAccessRequest) =>
  dispatchLearnerLifecycleTransport(s.env, s.context, s.access, s.principal, request);

describe("PAP-1029 Parent Directory actual BO transport path", () => {
  it("dispatches URL query pagination and returns strictly masked data", async () => {
    const s = stub();
    const result = await execute(s, { method: "GET", path: "identity/parents/directory?limit=25&offset=2" });
    expect(result?.status).toBe(200);
    expect(result?.body).toMatchObject({ data: {
      items: [{ id: s.id, displayName: "Current Parent", maskedContact: "+8••••67", linkedStudentCount: 1 }],
      limit: 25, offset: 2, total: 1,
    } });
    expect(JSON.stringify(result)).not.toContain("+84901234567");
    expect(s.calls[1]?.params.slice(-2)).toEqual([25, 2]);
    expect(s.authorizations).toEqual([
      "student.profile.view", "membership.subscription.view", "identity.parent_directory.view",
    ]);
  });
  it("fails closed before reading D1 on ambiguous, malformed, or unrecognized query inputs", async () => {
    for (const path of [
      "identity/parents/directory?limit=25&limit=30",
      "identity/parents/directory?limit=0",
      "identity/parents/directory?limit=101",
      "identity/parents/directory?offset=-1",
      "identity/parents/directory?offset=10001",
      "identity/parents/directory?limit=",
      "identity/parents/directory?offset=1.5",
      "identity/parents/directory?unmasked=true",
    ]) {
      const s = stub();
      await expect(execute(s, { method: "GET", path })).rejects.toThrow();
      expect(s.calls).toHaveLength(0);
    }
  });
  it("rejects conflicting pagination supplied in body and URL", async () => {
    const s = stub();
    await expect(execute(s, {
      method: "GET", path: "identity/parents/directory?limit=20", body: { limit: 10 },
    })).rejects.toThrow(/Ambiguous Parent Directory pagination/);
    expect(s.calls).toHaveLength(0);
  });
});
