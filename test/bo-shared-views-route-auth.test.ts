import { afterEach, describe, expect, it, vi } from "vitest";
import { teamBoSharedViews } from "../src/transport/http/routes/team-bo-shared-views";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { PublicBoViewsService } from "../src/modules/bo-shared-views/application/public-view-service";
import { createRequestContext } from "../src/app/request-context";

const principal = { userId: "test-staff" };
const env = { APP_ENV: "production", STAFF_PASSWORD_PEPPER: "test-password-pepper-that-is-at-least-thirty-two-characters", DB: {} } as unknown as Env;
const context = createRequestContext("production");
function req(path: string, method = "GET") {
  return new Request(`https://bo.pinohouse.art/v1/team/bo/views/${path}`, {
    method, headers: { authorization: "Bearer exampletoken" },
  });
}
afterEach(() => vi.restoreAllMocks());

describe("PAP-923 public saved view server permission gates", () => {
  it("rejects an unauthenticated caller before any domain query", async () => {
    const list = vi.spyOn(PublicBoViewsService.prototype, "list");
    await expect(teamBoSharedViews(new Request("https://bo.pinohouse.art/v1/team/bo/views/staff"), env, context))
      .rejects.toMatchObject({ httpStatus: 401 });
    expect(list).not.toHaveBeenCalled();
  });

  it("rejects Staff mutation after module read when global manage grant is denied", async () => {
    vi.spyOn(StaffPasswordService.prototype, "resolve").mockResolvedValue(principal as never);
    const entry = vi.spyOn(AccessService.prototype, "authorizeSurfaceEntry").mockResolvedValue(undefined);
    const authorize = vi.spyOn(AccessService.prototype, "authorize").mockImplementation((_user, permission) => {
      if (permission === "bo.shared_view.manage") return Promise.reject(Object.assign(new Error("Forbidden"), { httpStatus: 403 }));
      return Promise.resolve();
    });
    const create = vi.spyOn(PublicBoViewsService.prototype, "create");
    await expect(teamBoSharedViews(req("staff", "POST"), env, context)).rejects.toMatchObject({ httpStatus: 403 });
    expect(entry).toHaveBeenCalledOnce();
    expect(authorize.mock.calls.map(args => args[1])).toEqual(["staff.record.view", "bo.shared_view.manage"]);
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects module-read-denied GET without querying view records", async () => {
    vi.spyOn(StaffPasswordService.prototype, "resolve").mockResolvedValue(principal as never);
    vi.spyOn(AccessService.prototype, "authorizeSurfaceEntry").mockResolvedValue(undefined);
    const authorize = vi.spyOn(AccessService.prototype, "authorize").mockRejectedValue(Object.assign(new Error("Forbidden"), { httpStatus: 403 }));
    const list = vi.spyOn(PublicBoViewsService.prototype, "list");
    await expect(teamBoSharedViews(req("staff"), env, context)).rejects.toMatchObject({ httpStatus: 403 });
    expect(authorize.mock.calls.map(args => args[1])).toEqual(["staff.record.view"]);
    expect(list).not.toHaveBeenCalled();
  });
});
