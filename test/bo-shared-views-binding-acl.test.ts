import { afterEach, describe, expect, it, vi } from "vitest";
import { executeBoAccessPasswordSession } from "../src/transport/bo/bo-transport";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { PublicBoViewsService } from "../src/modules/bo-shared-views/application/public-view-service";

const principal = {userId:"test-staff"};
const env = { APP_ENV:"development",DB:{},STAFF_PASSWORD_PEPPER:"binding-acl-fixture-pepper-32-characters" } as unknown as Env;
afterEach(()=>vi.restoreAllMocks());
function setup(denyManage=false) {
  vi.spyOn(StaffPasswordService.prototype,"resolve").mockResolvedValue(principal as never);
  vi.spyOn(AccessService.prototype,"authorizeSurfaceEntry").mockResolvedValue(undefined);
  const grants=vi.spyOn(AccessService.prototype,"authorize").mockImplementation((_user,permission)=>
    denyManage && permission==="bo.shared_view.manage"
      ? Promise.reject(new DomainError({code:ErrorCode.AccessSurfaceDenied,message:"Denied",httpStatus:403,category:"forbidden"})) : Promise.resolve());
  return grants;
}
describe("PAP-924 BO Core service binding grants",()=>{
  it("denies Staff write before touching D1 view service",async()=>{
    const grants=setup(true);
    const create=vi.spyOn(PublicBoViewsService.prototype,"create");
    const result=await executeBoAccessPasswordSession(env,{path:"views/staff",method:"POST",body:{name:"New",config:{}}},"token");
    expect(result.status).toBe(403);
    expect(grants.mock.calls.map(args=>args[1])).toEqual(["staff.record.view","bo.shared_view.manage"]);
    expect(create).not.toHaveBeenCalled();
  });
  it("denies a module without allowlisted policy",async()=>{
    const grants=setup();
    const list=vi.spyOn(PublicBoViewsService.prototype,"list");
    const result=await executeBoAccessPasswordSession(env,{path:"views/unknown-module",method:"GET"},"token");
    expect(result.status).toBe(400);
    expect(grants).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });
  it("reads require module access, without global manage grant",async()=>{
    const grants=setup();
    vi.spyOn(PublicBoViewsService.prototype,"list").mockResolvedValue([]);
    const result=await executeBoAccessPasswordSession(env,{path:"views/staff",method:"GET"},"token");
    expect(result.status).toBe(200);
    expect(grants.mock.calls.map(args=>args[1])).toEqual(["staff.record.view"]);
  });
});