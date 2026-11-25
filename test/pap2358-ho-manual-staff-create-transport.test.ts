// PAP-2358 · WFM-STAFF. Synthetic transport authority boundary.
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { dispatchHoManualStaffCreate } from "../src/transport/bo/ho-manual-staff-create-transport";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
const id=<K extends string>(n:number)=>parseCanonicalId<K>("018f0000-0000-7000-8000-"+String(n).padStart(12,"0"));
const founder:AccessPrincipal={userId:id<"access_user">(1),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"founder@example.invalid"};
const body={name:"Synthetic Staff",phone:"0912345678",email:"synthetic@example.invalid",centerId:id<"center">(2)};
const request={method:"POST",path:"ho/workforce/manual-staff/create",body,idempotencyKey:"synthetic-key"};
const ctx=createRequestContext("staging");
function fixture(){
 const result={staffMemberId:id<"staff_member">(3),personId:id<"person">(4),membershipId:id<"staff_center_membership">(5),centerId:body.centerId,accessState:"NOT_PROVISIONED" as const};
 const access={authorizeSurface:vi.fn().mockResolvedValue(undefined),authorizeFounderHo:vi.fn().mockResolvedValue(undefined)};
 const service={execute:vi.fn().mockResolvedValue(result)};
 return {result,access,service};
}
describe("PAP-2358 private HO Staff command admission",()=>{
 it("routes exact POST with actual Founder and BO admission",async()=>{
  const x=fixture();expect(await dispatchHoManualStaffCreate(ctx,x.access,founder,request,true,x.service)).toEqual({status:201,body:{data:x.result}});
  expect(x.access.authorizeSurface).toHaveBeenCalledWith(founder,"BO",{});
  expect(x.access.authorizeFounderHo).toHaveBeenCalledWith(founder);
  expect(x.service.execute).toHaveBeenCalledWith(ctx,founder,body,request.idempotencyKey);
 });
 it("does not claim neighboring routes",async()=>{
  const x=fixture();expect(await dispatchHoManualStaffCreate(ctx,x.access,founder,{...request,path:"ho/workforce/manual-staff"},true,x.service)).toBeNull();
  expect(x.service.execute).not.toHaveBeenCalled();
 });
 it("hides route outside actual Staging password session provenance",async()=>{
  const x=fixture();
  for(const [context,principal,session] of [[ctx,founder,false],[ctx,{...founder,externalProvider:"support" as const},true],[createRequestContext("production"),founder,true]] as const)
   await expect(dispatchHoManualStaffCreate(context,x.access,principal,request,session,x.service)).rejects.toMatchObject({httpStatus:404});
  expect(x.service.execute).not.toHaveBeenCalled();
 });
 it("denies non-Founder or BO admission failures without side effects",async()=>{
  const x=fixture();x.access.authorizeFounderHo.mockRejectedValueOnce(new Error("denied"));
  await expect(dispatchHoManualStaffCreate(ctx,x.access,founder,request,true,x.service)).rejects.toThrow("denied");
  x.access.authorizeSurface.mockRejectedValueOnce(new Error("BO denied"));
  await expect(dispatchHoManualStaffCreate(ctx,x.access,founder,request,true,x.service)).rejects.toThrow("BO denied");
  expect(x.service.execute).not.toHaveBeenCalled();
 });
 it("rejects method, resource override and missing key",async()=>{
  const x=fixture();
  for(const [r,status] of [[{...request,method:"GET"},405],[{...request,resource:{centerId:body.centerId}},400],[{...request,idempotencyKey:" "},400],[{method:request.method,path:request.path,body:request.body},400]] as const)
   await expect(dispatchHoManualStaffCreate(ctx,x.access,founder,r,true,x.service)).rejects.toMatchObject({httpStatus:status});
  expect(x.service.execute).not.toHaveBeenCalled();
 });
});
