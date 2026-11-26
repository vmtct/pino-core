// PAP-2358 · WFM-STAFF. Synthetic transport authority boundary.
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { dispatchHoManualStaffDirectory } from "../src/transport/bo/ho-manual-staff-directory-transport";
import { dispatchHoManualStaffReceipt } from "../src/transport/bo/ho-manual-staff-receipt-transport";
import { dispatchHoManualStaffCreate } from "../src/transport/bo/ho-manual-staff-create-transport";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
const id=<K extends string>(n:number)=>parseCanonicalId<K>("018f0000-0000-7000-8000-"+String(n).padStart(12,"0"));
const founder:AccessPrincipal={userId:id<"access_user">(1),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"founder@example.invalid"};
const body={name:"Synthetic Staff",phone:"0912345678",email:"synthetic@example.invalid",centerId:id<"center">(2)};
const request={method:"POST",path:"ho/workforce/manual-staff/create",body,idempotencyKey:"synthetic-key"};
const ctx=createRequestContext("staging");
function fixture(){
 const result={staffMemberId:id<"staff_member">(3),personId:id<"person">(4),membershipId:id<"staff_center_membership">(5),centerId:body.centerId,initialStaffStatus:"inactive" as const,accessState:"NOT_PROVISIONED" as const};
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

describe("PAP-2358 private readback admission",()=>{
 const r={...request,path:"ho/workforce/manual-staff/create/receipt",body:{centerId:body.centerId}};
 it("delegates only exact Center and key after BO and Founder checks",async()=>{
  const x=fixture(),reader={read:vi.fn().mockResolvedValue({state:"COMMITTED",receipt:x.result})};
  expect(await dispatchHoManualStaffReceipt(ctx,x.access,founder,r,true,reader)).toEqual({status:200,body:{data:{state:"COMMITTED",receipt:x.result}}});
  expect(reader.read).toHaveBeenCalledWith(founder,body.centerId,r.idempotencyKey);
  expect(x.access.authorizeFounderHo).toHaveBeenCalledWith(founder);
  expect(await dispatchHoManualStaffReceipt(ctx,x.access,founder,request,true,reader)).toBeNull();
 });
 it("rejects wrong session, environment, method, extra body and resource before read",async()=>{
  const x=fixture(),reader={read:vi.fn()};
  await expect(dispatchHoManualStaffReceipt(ctx,x.access,founder,r,false,reader)).rejects.toMatchObject({httpStatus:404});
  await expect(dispatchHoManualStaffReceipt(createRequestContext("production"),x.access,founder,r,true,reader)).rejects.toMatchObject({httpStatus:404});
  await expect(dispatchHoManualStaffReceipt(ctx,x.access,founder,{...r,method:"GET"},true,reader)).rejects.toMatchObject({httpStatus:405});
  await expect(dispatchHoManualStaffReceipt(ctx,x.access,founder,{...r,body:{...r.body,password:"synthetic"}},true,reader)).rejects.toMatchObject({httpStatus:400});
  await expect(dispatchHoManualStaffReceipt(ctx,x.access,founder,{...r,resource:{centerId:body.centerId}},true,reader)).rejects.toMatchObject({httpStatus:400});
  x.access.authorizeFounderHo.mockRejectedValueOnce(new Error("denied"));
  await expect(dispatchHoManualStaffReceipt(ctx,x.access,founder,r,true,reader)).rejects.toThrow("denied");
  expect(reader.read).not.toHaveBeenCalled();
 });
});

describe("PAP-2358 private native directory read",()=>{
 const r={method:"GET",path:"ho/workforce/manual-staff/directory"};
 it("admits exact list and detail only after Founder BO proof",async()=>{
  const x=fixture(),reader={list:vi.fn().mockResolvedValue([]),detail:vi.fn().mockResolvedValue(null)};
  expect(await dispatchHoManualStaffDirectory(ctx,x.access,founder,r,true,reader)).toEqual({status:200,body:{data:[]}});
  expect(await dispatchHoManualStaffDirectory(ctx,x.access,founder,{...r,path:r.path+"/"+body.centerId},true,reader)).toEqual({status:200,body:{data:null}});
  expect(reader.list).toHaveBeenCalledWith(founder);
  expect(reader.detail).toHaveBeenCalledWith(founder,body.centerId);
  expect(x.access.authorizeFounderHo).toHaveBeenCalledTimes(2);
  expect(await dispatchHoManualStaffDirectory(ctx,x.access,founder,request,true,reader)).toBeNull();
 });
 it("denies wrong provenance, resource, method and noncanonical IDs before projection",async()=>{
  const x=fixture(),reader={list:vi.fn(),detail:vi.fn()};
  await expect(dispatchHoManualStaffDirectory(ctx,x.access,founder,r,false,reader)).rejects.toMatchObject({httpStatus:404});
  await expect(dispatchHoManualStaffDirectory(createRequestContext("production"),x.access,founder,r,true,reader)).rejects.toMatchObject({httpStatus:404});
  for(const [req,status] of [[{...r,method:"POST"},405],[{...r,body:{}},400],[{...r,resource:{centerId:body.centerId}},400],[{...r,idempotencyKey:"extra"},400],[{...r,path:r.path+"/STAFF-MOCK-001"},404]] as const)
   await expect(dispatchHoManualStaffDirectory(ctx,x.access,founder,req,true,reader)).rejects.toMatchObject({httpStatus:status});
  x.access.authorizeFounderHo.mockRejectedValueOnce(new Error("denied"));
  await expect(dispatchHoManualStaffDirectory(ctx,x.access,founder,r,true,reader)).rejects.toThrow("denied");
  expect(reader.list).not.toHaveBeenCalled();expect(reader.detail).not.toHaveBeenCalled();
 });
});
