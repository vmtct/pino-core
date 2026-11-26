import {describe,it,expect,vi} from "vitest";
import type {RequestContext} from "../src/app/request-context";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {HoEditorialAuthority,HO_EDITORIAL_PERMISSION} from "../src/modules/piner-post/application/ho-editorial-authority";
const userId=parseCanonicalId<"access_user">("018f0000-0000-7000-8000-000000000001");
const requestId=parseCanonicalId<"request">("018f0000-0000-7000-8000-000000000002");
const principal:AccessPrincipal={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-founder",email:"founder@example.invalid"};
const context:RequestContext={requestId,environment:"staging",actor:{actorType:"user",actorId:userId,subject:principal.externalSubject}};
function fixture(){
 const authorizeFounderHo=vi.fn<AccessService["authorizeFounderHo"]>().mockResolvedValue(undefined);
 const authorize=vi.fn<AccessService["authorize"]>().mockResolvedValue(undefined);
 return {authority:new HoEditorialAuthority({authorizeFounderHo,authorize}),authorizeFounderHo,authorize};
}
describe("PAP-2404 isolated HO Editorial authority",()=>{
 it("read requires actual Founder and dedicated read permission",async()=>{
  const h=fixture();await h.authority.require(context,principal,"HO","read");
  expect(h.authorizeFounderHo).toHaveBeenCalledWith(principal);
  expect(h.authorize).toHaveBeenCalledExactlyOnceWith(principal,HO_EDITORIAL_PERMISSION.view,{});
 });
 it("manage requires both independent permissions",async()=>{
  const h=fixture();await h.authority.require(context,principal,"HO","manage");
  expect(h.authorize).toHaveBeenNthCalledWith(1,principal,HO_EDITORIAL_PERMISSION.view,{});
  expect(h.authorize).toHaveBeenNthCalledWith(2,principal,HO_EDITORIAL_PERMISSION.manage,{});
 });
 it("denies non-HO and non-staging entry before Access calls",async()=>{
  const h=fixture();
  for(const surface of ["BO","TOS","MEMBER","ho"])await expect(h.authority.require(context,principal,surface,"manage")).rejects.toThrow("Authenticated HO Editorial authority required");
  await expect(h.authority.require({...context,environment:"production"},principal,"HO","manage")).rejects.toThrow("Authenticated HO Editorial authority required");
  expect(h.authorizeFounderHo).not.toHaveBeenCalled();expect(h.authorize).not.toHaveBeenCalled();
 });
 it("rejects mismatched actor, support and alternate credentials",async()=>{
  const h=fixture();
  for(const provider of ["staff_pin","support","cloudflare_access"] as const)
   await expect(h.authority.require(context,{...principal,externalProvider:provider},"HO","read")).rejects.toThrow("Authenticated HO Editorial authority required");
  await expect(h.authority.require({...context,actor:{actorType:"user",actorId:userId,subject:"different"}},principal,"HO","read")).rejects.toThrow("Authenticated HO Editorial authority required");
  await expect(h.authority.require({...context,actor:{actorType:"founder",subject:principal.externalSubject}},principal,"HO","read")).rejects.toThrow("Authenticated HO Editorial authority required");
  expect(h.authorizeFounderHo).not.toHaveBeenCalled();
 });
 it("does not substitute grants when live Founder admission denies",async()=>{
  const h=fixture();h.authorizeFounderHo.mockRejectedValueOnce(new Error("Founder revoked"));
  await expect(h.authority.require(context,principal,"HO","manage")).rejects.toThrow("Founder revoked");
  expect(h.authorize).not.toHaveBeenCalled();
 });
 it("requires read and manage again on each invocation",async()=>{
  const h=fixture();await h.authority.require(context,principal,"HO","manage");
  h.authorize.mockRejectedValueOnce(new Error("read revoked"));
  await expect(h.authority.require(context,principal,"HO","manage")).rejects.toThrow("read revoked");
  expect(h.authorizeFounderHo).toHaveBeenCalledTimes(2);
  expect(h.authorize).toHaveBeenCalledTimes(3);
  h.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("manage denied"));
  await expect(h.authority.require(context,principal,"HO","manage")).rejects.toThrow("manage denied");
 });
});
