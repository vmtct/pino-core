import {afterEach,describe,expect,it,vi} from "vitest";
import {executeBoAccessAsPrincipal,executeBoAccessPasswordSession,type BoAccessRequest} from "../src/transport/bo/bo-transport";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";

const id=(n:number)=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(1)),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-mount-test",email:"world@example.invalid"};
const centerId=id(2);
const path="pinoria/avatars/"+id(3)+"/world";
const read:BoAccessRequest={method:"GET",path,resource:{centerId}};
const command:BoAccessRequest={method:"POST",path:path+"/commands",resource:{centerId},body:{kind:"live",instanceId:id(4),expectedVersion:1},idempotencyKey:"synthetic-mount"};
afterEach(()=>vi.restoreAllMocks());
function setup(deniedKey?:string){
 const prepare=vi.fn((sql:string)=>{throw Error("LOCAL_LEARNER_BOUNDARY "+sql)});
 const env={APP_ENV:"development",DB:{prepare},STAFF_PASSWORD_PEPPER:"synthetic-world-mounted-test-fixture-only"} as unknown as Env;
 vi.spyOn(StaffPasswordService.prototype,"resolve").mockResolvedValue(principal);
 vi.spyOn(AccessService.prototype,"validatePrincipal").mockResolvedValue(principal);
 const surface=vi.spyOn(AccessService.prototype,"authorizeSurface").mockResolvedValue(undefined);
 const authorize=vi.spyOn(AccessService.prototype,"authorize").mockImplementation((_p,k)=>k===deniedKey?Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Denied",category:"forbidden",httpStatus:403})):Promise.resolve());
 return {env,prepare,surface,authorize};
}
describe("PAP-2153 mounted BO selected-Center dispatcher",()=>{
 it("dispatches exact password-session read to canonical authorization and learner boundary",async()=>{
  const {env,prepare,surface,authorize}=setup();
  const response=await executeBoAccessPasswordSession(env,read,"synthetic-session");
  expect(response.status).toBe(500);
  expect(surface).toHaveBeenCalledWith(principal,"BO",{centerId});
  expect(authorize.mock.calls.map(args=>[args[1],args[2]])).toEqual(["pinoria.avatar.directory.view","pinoria.self.loadout.view","pinoria.world.avatar.view"].map(key=>[key,{centerId}]));
  expect(prepare).toHaveBeenCalledOnce();
  expect(String(prepare.mock.calls[0])).toContain("FROM pinoria_selfs");
 });
 it("rejects missing mutation grant before learner DB",async()=>{
  const {env,prepare,authorize}=setup("pinoria.world.avatar.set_live");
  const response=await executeBoAccessPasswordSession(env,command,"synthetic-session");
  expect(response.status).toBe(403);
  expect(authorize.mock.calls.map(args=>args[1])).toEqual(["pinoria.avatar.directory.view","pinoria.self.loadout.view","pinoria.world.avatar.view","pinoria.world.avatar.set_live"]);
  expect(prepare).not.toHaveBeenCalled();
 });
 it("rejects compatibility principal and Production before domain data",async()=>{
  const {env,prepare,authorize}=setup();
  expect((await executeBoAccessAsPrincipal(env,read,principal)).status).toBe(403);
  expect((await executeBoAccessPasswordSession({...env,APP_ENV:"production"},read,"synthetic-session")).status).toBe(403);
  expect(prepare).not.toHaveBeenCalled();expect(authorize).not.toHaveBeenCalled();
 });
 it("rejects wrong method and overposted scope without data",async()=>{
  const {env,prepare,authorize}=setup();
  expect((await executeBoAccessPasswordSession(env,{...read,method:"POST"},"synthetic-session")).status).toBe(405);
  expect((await executeBoAccessPasswordSession(env,{...read,resource:{centerId,pathId:id(5)}},"synthetic-session")).status).toBe(400);
  expect(prepare).not.toHaveBeenCalled();expect(authorize).not.toHaveBeenCalled();
 });
});
