import {describe,it,expect,vi} from "vitest";
import {HoEditorialAdmittedAuthority} from "../src/modules/piner-post/application/ho-editorial-admitted-authority";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
const userId=parseCanonicalId<"access_user">("018f0000-0000-7000-8000-000000000001");
const principal:AccessPrincipal={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
const ctx:RequestContext={requestId:parseCanonicalId<"request">("018f0000-0000-7000-8000-000000000002"),environment:"staging",actor:{actorType:"user",actorId:userId,subject:"synthetic"}};
function fixture(){
 const first=vi.fn<()=>Promise<{admitted:number}|null>>().mockResolvedValue({admitted:2});
 const bind=vi.fn<(...args:unknown[])=>{first:typeof first}>().mockReturnValue({first});
 const prepare=vi.fn<(sql:string)=>{bind:typeof bind}>().mockReturnValue({bind});
 const db={prepare} as unknown as D1Database;
 const authorizeFounderHo=vi.fn<AccessService["authorizeFounderHo"]>().mockResolvedValue(undefined);
 const authorize=vi.fn<AccessService["authorize"]>().mockResolvedValue(undefined);
 return {first,bind,prepare,authorizeFounderHo,authorize,authority:new HoEditorialAdmittedAuthority(db,{authorizeFounderHo,authorize})};
}
describe("PAP-2404 explicit isolated Staging admission proof",()=>{
 it("requires exact source authority and both materialized keys for manage",async()=>{
  const h=fixture();await h.authority.require(ctx,principal,"HO","manage");
  expect(h.authorize).toHaveBeenCalledTimes(2);
  expect(h.bind).toHaveBeenCalledWith("piner.post.ho_view","piner.post.ho_manage",userId,expect.any(String),expect.any(String));
  expect(h.prepare.mock.calls[0]?.[0]).toContain("rp.role_id<>r.id");
 });
 it("read only requires the exact materialized view key",async()=>{
  const h=fixture();h.first.mockResolvedValue({admitted:1});
  await h.authority.require(ctx,principal,"HO","read");
  expect(h.bind).toHaveBeenCalledWith("piner.post.ho_view","piner.post.ho_view",userId,expect.any(String),expect.any(String));
 });
 it("denies source-only, partial, malformed and lost admission each time",async()=>{
  const h=fixture();await h.authority.require(ctx,principal,"HO","manage");
  for(const value of [{admitted:0},{admitted:1},{admitted:3},null]){
   h.first.mockResolvedValue(value);
   await expect(h.authority.require(ctx,principal,"HO","manage")).rejects.toThrow("not materialized exclusively");
  }
 });
 it("never consults proof for denied surface, environment or Founder",async()=>{
  const h=fixture();
  await expect(h.authority.require({...ctx,environment:"production"},principal,"HO","manage")).rejects.toThrow();
  await expect(h.authority.require(ctx,principal,"BO","read")).rejects.toThrow();
  h.authorizeFounderHo.mockRejectedValueOnce(new Error("not Founder"));
  await expect(h.authority.require(ctx,principal,"HO","manage")).rejects.toThrow("not Founder");
  expect(h.prepare).not.toHaveBeenCalled();
 });
 it("propagates failed proof without an alternate grant",async()=>{
  const h=fixture();h.first.mockRejectedValueOnce(new Error("DB unavailable"));
  await expect(h.authority.require(ctx,principal,"HO","manage")).rejects.toThrow("DB unavailable");
 });
});
