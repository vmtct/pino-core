/** PAP-1751 / Epic PAP-650 PNR-TV — Core D1 and authenticated Founder admission.
 * Metadata-only; never grants private config, Viewer, or physical TV.
 */
import {env,createExecutionContext} from "cloudflare:test";
import {beforeAll,describe,expect,it,vi} from "vitest";
import {FounderControlPlane} from "../src/index";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {PinoriaTvLogicalVisibilityService} from "../src/modules/pinoria/application/pinoria-tv-logical-visibility-service";
import {dispatchFounderTvLogicalVisibility} from "../src/transport/founder/founder-tv-logical-visibility";
import {dispatchTosTvLogicalVisibility} from "../src/transport/tos/tos-tv-logical-visibility";

const a=createCanonicalId<"center">(),b=createCanonicalId<"center">(),inactive=createCanonicalId<"center">();
const identity={provider:"cloudflare_access" as const,subject:"pap1751-founder-"+a,
 email:"pap1751-founder@example.invalid",issuer:"https://pino.cloudflareaccess.com",audience:["team"],expiresAt:2_000_000_000};
let founder:AccessPrincipal,manager:AccessPrincipal;
const plane=()=>new FounderControlPlane(createExecutionContext(),env);
const cmd=(method:string,id:string,body:Record<string,unknown>)=>plane().execute({method,path:"pinoria/tv-policies/visibility/"+id,body},identity);
const service=()=>new PinoriaTvLogicalVisibilityService(env.DB);
const ref="tvp1-center-"+a;
beforeAll(async()=>{
 const ctx=createRequestContext("development"),db=env.DB;
 const boot=await ensureFounderBootstrap(db,ctx,identity.email);
 await ensurePermissionRegistry(db,ctx);
 const now=new Date().toISOString();
 founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 for(const [id,status] of [[a,"active"],[b,"active"],[inactive,"inactive"]] as const) {
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'PAP1751 Real Center','Asia/Ho_Chi_Minh',?,?,?)")
   .bind(id,"pap1751-"+id,status,now,now).run();
 }
 await db.prepare("INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)")
  .bind(createCanonicalId(),founder.userId,identity.subject,founder.email,now,now).run();
 const userId=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)")
  .bind(userId,now,now).run();
 manager={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+userId,email:"manager@example.invalid"};
});
describe("PAP-1751 Founder logical TV visibility persistence (real D1)",()=>{
 it("starts from immutable synthetic slots without creating rows",async()=>{
  const first=await cmd("GET",ref,{selectedCenterId:a});
  expect(first.status).toBe(200);
  expect((first.body as {data:{revision:number;assignedCenterIds:string[]}}).data).toMatchObject({revision:0,assignedCenterIds:[a]});
  const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM pinoria_tv_logical_visibility").first<{n:number}>();
  expect(count?.n).toBe(0);
 });
 it("persists one stable TV identity for two Centers; hides A without removing B; preserves CAS and audit",async()=>{
  const created=await cmd("PATCH",ref,{selectedCenterId:a,name:"TV chung A và B",scope:"CENTER",assignedCenterIds:[a,b],expectedRevision:0});
  expect(created.status).toBe(200);
  expect((created.body as {data:{revision:number;createdByUserId:string;updatedByUserId:string}}).data)
   .toMatchObject({revision:1,createdByUserId:founder.userId,updatedByUserId:founder.userId});
  expect((await service().listForCenter(a)).some(x=>x.id===ref)).toBe(true);
  expect((await service().listForCenter(b)).some(x=>x.id===ref)).toBe(true);
  const stale=await cmd("PATCH",ref,{selectedCenterId:a,name:"Stale",scope:"CENTER",assignedCenterIds:[a],expectedRevision:0});
  expect(stale.status).toBe(409);
  const moved=await cmd("PATCH",ref,{selectedCenterId:a,name:"TV chỉ B",scope:"CENTER",assignedCenterIds:[b],expectedRevision:1});
  expect(moved.status).toBe(200);
  expect((moved.body as {data:{revision:number}}).data.revision).toBe(2);
  expect((await service().listForCenter(a)).some(x=>x.id===ref)).toBe(false);
  expect((await service().listForCenter(b)).some(x=>x.id===ref)).toBe(true);
  const history=await env.DB.prepare("SELECT event_kind,resulting_revision,actor_user_id,previous_json,next_json FROM pinoria_tv_logical_visibility_audit WHERE policy_ref=? ORDER BY event_id")
   .bind(ref).all<{event_kind:string;resulting_revision:number;actor_user_id:string;previous_json:string|null;next_json:string}>();
  expect(history.results.map(h=>h.event_kind)).toEqual(["CREATED","UPDATED"]);
  expect(history.results.map(h=>h.resulting_revision)).toEqual([1,2]);
  expect(history.results.every(h=>h.actor_user_id===founder.userId)).toBe(true);
  expect((JSON.parse(history.results[1]!.previous_json!) as {assignedCenterIds:string[]}).assignedCenterIds).toEqual([a,b]);
  expect((JSON.parse(history.results[1]!.next_json) as {assignedCenterIds:string[]}).assignedCenterIds).toEqual([b]);
 });
 it("hides a persisted DEFAULT when scope CENTER has zero assignments, then restores DEFAULT",async()=>{
  const first=await cmd("PATCH","tvp1-default",{selectedCenterId:a,name:"TV mặc định",scope:"CENTER",assignedCenterIds:[],expectedRevision:0});
  expect(first.status).toBe(200);
  expect((await service().listForCenter(a)).some(x=>x.id==="tvp1-default")).toBe(false);
  expect((await service().listForCenter(b)).some(x=>x.id==="tvp1-default")).toBe(false);
  const restored=await cmd("PATCH","tvp1-default",{selectedCenterId:a,name:"TV toàn hệ thống",scope:"DEFAULT",assignedCenterIds:[],expectedRevision:1});
  expect(restored.status).toBe(200);
  expect((await service().listForCenter(a)).some(x=>x.id==="tvp1-default")).toBe(true);
  expect((await service().listForCenter(b)).some(x=>x.id==="tvp1-default")).toBe(true);
 });
  it("lists a distinct House Ambient instance for each explicitly assigned Center",async()=>{
    const save=(ids:string[],revision:number)=>cmd("PATCH","tvp1-default",{
      selectedCenterId:a,name:"House Ambient",scope:"CENTER",assignedCenterIds:ids,expectedRevision:revision,
    });
    expect((await save([a,b],2)).status).toBe(200);
    expect(await service().listForCenter(a)).toContainEqual({
      id:"tvp2-house-ambient-"+a,name:"House Ambient",scope:"CENTER",
    });
    expect(await service().listForCenter(b)).toContainEqual({
      id:"tvp2-house-ambient-"+b,name:"House Ambient",scope:"CENTER",
    });
    expect((await save([b],3)).status).toBe(200);
    expect((await service().listForCenter(a)).some(row=>row.id.startsWith("tvp2-house-ambient-"))).toBe(false);
  });

 it("rejects wrong Center, duplicates, bad names, wrong scope, unsupported methods and fields",async()=>{
  for(const change of [
   {name:"bad",scope:"CENTER",assignedCenterIds:[a,a],expectedRevision:2},
   {name:"bad",scope:"DEFAULT",assignedCenterIds:[a],expectedRevision:2},
   {name:"   ",scope:"CENTER",assignedCenterIds:[a],expectedRevision:2},
   {name:"bad",scope:"CENTER",assignedCenterIds:[inactive],expectedRevision:2},
  ]){
   const r=await cmd("PATCH",ref,{selectedCenterId:a,...change});
   expect([400,404,403]).toContain(r.status);
  }
  expect((await cmd("PATCH",ref,{selectedCenterId:inactive,name:"bad",scope:"CENTER",assignedCenterIds:[b],expectedRevision:2})).status).toBe(403);
  expect((await cmd("POST",ref,{selectedCenterId:a})).status).toBe(405);
  expect((await cmd("PATCH",ref,{selectedCenterId:a,evil:"viewer"})).status).toBe(400);
 });
 it("Manager cannot access HO even with a manually passed principal; no anonymous bypass",async()=>{
  const access=new AccessService(env.DB);
  await expect(dispatchFounderTvLogicalVisibility(env,
   {method:"PATCH",path:"pinoria/tv-policies/visibility/"+ref,body:{selectedCenterId:a,name:"stolen",scope:"CENTER",assignedCenterIds:[a],expectedRevision:2}},
   manager,access)).rejects.toMatchObject({httpStatus:403});
 });
});
describe("PAP-1751 Staff TOS metadata never grants Viewer",()=>{
 const staffId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">();
 const principal={userId,staffMemberId:staffId,externalProvider:"staff_pin" as const,externalSubject:"test",email:"staff@example.invalid"};
 const proof={staffMemberId:staffId,active:true};
 it("returns only metadata for authorized Center; no private Policy, Player, published content or Display",async()=>{
  const access={authorizeSurface:vi.fn(async()=>{}),authorize:vi.fn(async()=>{})};
  const r=await dispatchTosTvLogicalVisibility(env,access,principal,{method:"GET",path:"pinoria/tv-policies/visible",body:{centerId:b}},proof);
  expect(r?.status).toBe(200);
  const policies=(r?.body as {data:{policies:Array<Record<string,unknown>>}}).data.policies;
  expect(policies.some(x=>x.id===ref)).toBe(true);
  for(const p of policies)expect(Object.keys(p).sort()).toEqual(["id","name","scope"]);
  expect(access.authorize).toHaveBeenCalledWith(principal,"pinoria.tv.visibility.list",{centerId:b});
 });
 it("rejects Staff without active proof and wrong Center entitlement",async()=>{
  const access={authorizeSurface:vi.fn(async()=>{}),authorize:vi.fn(async()=>{})};
  await expect(dispatchTosTvLogicalVisibility(env,access,principal,{method:"GET",path:"pinoria/tv-policies/visible",body:{centerId:b}},null))
   .rejects.toMatchObject({httpStatus:403});
  const denied={authorizeSurface:vi.fn(()=>Promise.reject(new Error("SURFACE_CENTER_DENIED"))),authorize:vi.fn(async()=>{})};
  await expect(dispatchTosTvLogicalVisibility(env,denied,principal,{method:"GET",path:"pinoria/tv-policies/visible",body:{centerId:a}},proof))
   .rejects.toThrow("SURFACE_CENTER_DENIED");
  expect(denied.authorize).not.toHaveBeenCalled();
 });
});
