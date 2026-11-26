// PAP-1536 · Broad projection boundary; no live service, no account or credential effects.
import {describe,expect,it,vi} from "vitest";
import {StaffCenterDirectoryReadService} from "../src/app/staff-center-directory-read-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
const id=<K extends string>(n:number)=>parseCanonicalId<K>("018f0000-0000-7000-8000-"+String(n).padStart(12,"0"));
const center=id<"center">(1);
const principal:AccessPrincipal={userId:id<"access_user">(2),staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"synthetic",email:"synthetic@example.invalid"};
function fixture(){
 const row={id:id<"staff_member">(3),display_label:"Synthetic",status:"active",department:null,role_label:null,email:"private@example.invalid"};
 const all=vi.fn().mockResolvedValue({results:[row]});
 const first=vi.fn().mockResolvedValue({present:1});
 const bind=vi.fn().mockReturnValue({all,first});
 const prepare=vi.fn().mockReturnValue({bind});
 const db={prepare} as unknown as D1Database;
 const access={validatePrincipal:vi.fn().mockResolvedValue(principal),authorizeSurface:vi.fn().mockResolvedValue(undefined),authorize:vi.fn().mockResolvedValue(undefined)};
 return {service:new StaffCenterDirectoryReadService(db,access),access,prepare,bind,all,first};
}
describe("PAP-1536 exact Center broad read boundary",()=>{
 it("checks exact Center before and after read and projects only five fields",async()=>{
  const x=fixture();expect(await x.service.list(principal,center)).toEqual([{id:id<"staff_member">(3),displayLabel:"Synthetic",status:"active",department:null,roleLabel:null}]);
  expect(x.access.authorizeSurface).toHaveBeenCalledTimes(2);
  expect(x.access.authorizeSurface).toHaveBeenCalledWith(principal,"BO",{centerId:center});
  expect(x.access.authorize).toHaveBeenCalledWith(principal,"staff.record.view",{centerId:center});
  expect(x.prepare.mock.calls[1]?.[0]).toContain("m.status='ACTIVE'");
  expect(x.prepare.mock.calls[1]?.[0]).toContain("c.id=?");
  expect(x.bind).toHaveBeenCalledWith(center);
 });
 it("denies missing Center, support actor and inactive Center",async()=>{
  const x=fixture();
  await expect(x.service.list(principal,undefined)).rejects.toMatchObject({httpStatus:400});
  await expect(x.service.list({...principal,externalProvider:"support"},center)).rejects.toMatchObject({httpStatus:403});
  x.first.mockResolvedValue(null);
  await expect(x.service.list(principal,center)).rejects.toMatchObject({httpStatus:403});
  expect(x.all).not.toHaveBeenCalled();
 });
 it("fails closed on permission revocation before returning projection",async()=>{
  const x=fixture();x.access.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("revoked"));
  await expect(x.service.list(principal,center)).rejects.toThrow("revoked");
 });
});
