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
  it("PAP-1177 emits a Core-attested Center receipt only after scoped read succeeds", async () => {
    const center = createCanonicalId<"center">();
    const s = stub();
    const result = await execute(s, { method: "GET", path: "identity/parents/directory", resource: { centerId: center }, body: { limit: 25, offset: 0 } });
    expect(result?.status).toBe(200);
    expect(result?.body).toMatchObject({ data: { scopeCenterId: center, limit: 25, offset: 0 } });
    expect(s.calls.every(call => call.params.includes(center))).toBe(true);
    expect(result?.body).toMatchObject({data:{items:[{contactDisplay:{state:"AVAILABLE",type:"PHONE",value:"+84901234567"}}]}});
    const unscoped = await execute(stub(), { method: "GET", path: "identity/parents/directory" });
    expect((unscoped?.body as {data: Record<string, unknown>}).data).not.toHaveProperty("scopeCenterId");
    expect(JSON.stringify(unscoped)).not.toContain("+84901234567");

    const denied = stub();
    denied.access.authorize = (_principal, permission, resource) => {
      if (permission === "identity.parent_directory.view" && resource.centerId === center) return Promise.reject(new Error("403 Parent Center denied"));
      return Promise.resolve();
    };
    await expect(execute(denied, { method: "GET", path: "identity/parents/directory", resource: { centerId: center } })).rejects.toThrow(/Parent Center denied/);
    expect(denied.calls).toHaveLength(0);
  });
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
  it("accepts the actual BO facade body-only pagination without dropping the page", async () => {
    const s = stub();
    const response = await execute(s, {
      method: "GET", path: "identity/parents/directory", body: { limit: 25, offset: 2 },
    });
    expect(response?.status).toBe(200);
    expect(response?.body).toMatchObject({ data: { limit: 25, offset: 2, items: [{ id: s.id }] } });
    expect(s.calls[1]?.params.slice(-2)).toEqual([25, 2]);
    expect(JSON.stringify(response)).not.toContain("+84901234567");
  });
  it("rejects unexpected request-body fields before any D1 access", async () => {
    for (const body of [
      { unmasked: true }, { centerIds: [] }, { limit: 20, userId: "spoofed" },
    ]) {
      const s = stub();
      await expect(execute(s, { method: "GET", path: "identity/parents/directory", body }))
        .rejects.toThrow(/Unexpected Parent Directory body field/);
      expect(s.calls).toHaveLength(0);
    }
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
  it("denies Parent Directory without an explicit feature grant before any D1 read", async () => {
    const s = stub();
    s.access.getAuthorizedBoFeatureCenterScope = (_principal, key) => {
      if (key === "identity.parent_directory.view") throw new Error("403 missing grant");
      return Promise.resolve({ global: true, centerIds: [] });
    };
    await expect(execute(s, { method: "GET", path: "identity/parents/directory?limit=100&offset=0" })).rejects.toThrow(/missing grant/);
    expect(s.calls).toHaveLength(0);
  });
  it("denies a disjoint Student/Subscription/Parent Center intersection before any D1 read", async () => {
    const s = stub();
    const studentCenter = createCanonicalId<"center">();
    const otherCenter = createCanonicalId<"center">();
    s.access.getAuthorizedBoFeatureCenterScope = (_principal, key) => {
      if (key === "student.profile.view") return Promise.resolve({ global: false, centerIds: [studentCenter] });
      if (key === "membership.subscription.view") return Promise.resolve({ global: false, centerIds: [studentCenter] });
      if (key === "identity.parent_directory.view") return Promise.resolve({ global: false, centerIds: [otherCenter] });
      throw new Error("Unexpected permission " + key);
    };
    await expect(execute(s, { method: "GET", path: "identity/parents/directory?limit=100&offset=0" })).rejects.toThrow();
    expect(s.calls).toHaveLength(0);
  });
  it("applies the triple authorization intersection to Center predicates", async () => {
    const s = stub();
    const center = createCanonicalId<"center">();
    const irrelevant = createCanonicalId<"center">();
    s.access.getAuthorizedBoFeatureCenterScope = (_principal, key) => {
      if (key === "student.profile.view") return Promise.resolve({ global: false, centerIds: [center] });
      if (key === "membership.subscription.view") return Promise.resolve({ global: true, centerIds: [] });
      if (key === "identity.parent_directory.view") return Promise.resolve({ global: false, centerIds: [center, irrelevant] });
      throw new Error("Unexpected permission " + key);
    };
    const response = await execute(s, { method: "GET", path: "identity/parents/directory?limit=5&offset=0" });
    expect(response?.status).toBe(200);
    expect(s.calls.length).toBeGreaterThan(0);
    for (const call of s.calls) {
      expect(call.params).toContain(center);
      expect(call.params).not.toContain(irrelevant);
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
