import {describe,expect,it,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {dispatchStaffCompensationTransport} from "../src/transport/bo/staff-compensation-transport";
import type {BoAccessRequest} from "../src/transport/bo/bo-transport";

const staffId="00000000-0000-4000-8000-000000000001";
const compensationId="00000000-0000-4000-8000-000000000002";
const path="workforce/staff-records/"+staffId+"/private/compensation";
function denyProbe(path:string,body:Record<string,unknown>) {
  const authorizeSurface=vi.fn(()=>Promise.resolve(undefined));
  const authorize=vi.fn(()=>Promise.resolve(undefined));
  // An intentionally unusable DB catches any regression that reaches storage.
  const env={get DB(){throw Error("BO transport MUST NOT access D1 on salary-rate write");}} as unknown as Env;
  const access={authorizeSurface,authorize} as unknown as AccessService;
  const principal={userId:"00000000-0000-4000-8000-000000000003"} as AccessPrincipal;
  const request={method:"POST",path,resource:{},body} as unknown as BoAccessRequest;
  return {call:()=>dispatchStaffCompensationTransport(env,createRequestContext("staging"),access,principal,request),
    authorizeSurface,authorize};
}
describe("PAP-996 HO-exclusive Staff wage rate authority",()=>{
  it("rejects BO create even for any nominally privileged actor before authorization or D1",async()=>{
    const p=denyProbe(path,{effectiveFrom:"2026-10-01",amountMinor:15000000});
    await expect(p.call()).rejects.toMatchObject({httpStatus:403,code:ErrorCode.AccessPermissionDenied});
    expect(p.authorizeSurface).not.toHaveBeenCalled();
    expect(p.authorize).not.toHaveBeenCalled();
  });
  it("rejects BO correction including existing record IDs without D1 or grants",async()=>{
    const p=denyProbe(path+"/"+compensationId,{amountMinor:18000000,expectedVersion:1});
    await expect(p.call()).rejects.toMatchObject({httpStatus:403,code:ErrorCode.AccessPermissionDenied});
    expect(p.authorizeSurface).not.toHaveBeenCalled();
    expect(p.authorize).not.toHaveBeenCalled();
  });
});
