import {env} from "cloudflare:test";
import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {dispatchHoProductPlan,parseCatalogPatch} from "../src/transport/ho/product-plan-transport";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
const id=createCanonicalId<"access_user">(),planId=createCanonicalId<"product_plan">();
const principal:AccessPrincipal={userId:id,staffMemberId:null,email:"qa@pino.invalid",externalProvider:"local_password",externalSubject:"local-password:"+id};
const context={...createRequestContext("staging"),actor:{actorType:"user" as const,actorId:id,subject:principal.externalSubject}};
const root="ho/billing/product-plans";
const deny=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});
function access(){return {authorizeSurfaceEntry:vi.fn(async()=>{}),authorizeFounderHo:vi.fn(async()=>{}),authorize:vi.fn((...args:[AccessPrincipal,string,object])=>{void args;return Promise.resolve();})};}
describe("PAP-2364 private HO Product Plans candidate",()=>{
  it("reads only after canonical Founder and permission admission",async()=>{
    const a=access();
    const r=await dispatchHoProductPlan(env,context,a,principal,{method:"GET",path:root},true);
    expect(r?.status).toBe(200);
    expect(r?.body.data).toHaveLength(18);
    expect(a.authorizeFounderHo).toHaveBeenCalledTimes(2);
    expect(a.authorize).toHaveBeenCalledWith(principal,"billing.view",{});
    expect(await dispatchHoProductPlan(env,context,a,principal,{method:"GET",path:"billing/product-plans"},true)).toBeNull();
    await expect(dispatchHoProductPlan(env,context,a,principal,{method:"GET",path:root+"/"+planId},true)).rejects.toMatchObject({httpStatus:404});
  });
  it("rejects wrong environment, identity, session, missing and late-revoked authority",async()=>{
    const a=access(),req={method:"GET",path:root};
    await expect(dispatchHoProductPlan(env,context,a,principal,req,false)).rejects.toMatchObject({httpStatus:404});
    await expect(dispatchHoProductPlan(env,{...context,environment:"production"},a,principal,req,true)).rejects.toMatchObject({httpStatus:404});
    await expect(dispatchHoProductPlan(env,context,a,{...principal,externalProvider:"support"},req,true)).rejects.toMatchObject({httpStatus:404});
    await expect(dispatchHoProductPlan(env,createRequestContext("staging"),a,principal,req,true)).rejects.toMatchObject({httpStatus:403});
    expect(a.authorizeFounderHo).not.toHaveBeenCalled();
    a.authorizeFounderHo.mockRejectedValueOnce(deny());
    await expect(dispatchHoProductPlan(env,context,a,principal,req,true)).rejects.toMatchObject({httpStatus:403});
    a.authorize.mockRejectedValueOnce(deny());
    await expect(dispatchHoProductPlan(env,context,a,principal,req,true)).rejects.toMatchObject({httpStatus:403});
    a.authorizeFounderHo.mockResolvedValueOnce(undefined).mockRejectedValueOnce(deny());
    await expect(dispatchHoProductPlan(env,context,a,principal,req,true)).rejects.toMatchObject({httpStatus:403});
  });
  it("validates exact six-field patch without coercion or caller identity",()=>{
    expect(parseCatalogPatch({expectedVersion:2,displayName:"  QA Plan ",cadence:3,termWeeks:24,listPriceMinor:0,enabled:false,badge:"HERO"})).toEqual({expectedVersion:2,patch:{displayName:"QA Plan",cadence:3,termWeeks:24,listPriceMinor:0,enabled:false,badge:"HERO"}});
    for(const body of [null,[],{}, {expectedVersion:1},{expectedVersion:"1",cadence:2},{expectedVersion:1,cadence:1.5},{expectedVersion:1,cadence:"2"},{expectedVersion:1,termWeeks:13},{expectedVersion:1,displayName:null},{expectedVersion:1,displayName:" "},{expectedVersion:1,enabled:1},{expectedVersion:1,listPriceMinor:-1},{expectedVersion:1,badge:"OTHER"},{expectedVersion:1,cadence:2,actorUserId:id},{expectedVersion:1,currency:"USD"}])expect(()=>parseCatalogPatch(body)).toThrow(DomainError);
  });
  it("requires manage permission twice and sends only canonical CAS patch to service",async()=>{
    const a=access();
    const plan={id:planId,displayName:"QA",cadence:2,termWeeks:12 as const,listPriceMinor:1000,enabled:true,badge:"STANDARD" as const,currency:"VND",purchasedUnits:24,createdAt:"2026-01-01T00:00:00Z",updatedAt:"2026-01-01T00:00:00Z",createdByUserId:null,updatedByUserId:id,version:2};
    const svc={listProductPlans:vi.fn(()=>Promise.resolve([plan])),getProductPlan:vi.fn(()=>Promise.resolve(plan)),updateProductPlanCatalog:vi.fn(()=>Promise.resolve(plan))};
    const req={method:"PATCH",path:root+"/"+planId,body:{expectedVersion:1,cadence:2}};
    const r=await dispatchHoProductPlan(env,context,a,principal,req,true,svc);
    expect(r).toEqual({status:200,body:{data:plan}});
    expect(a.authorize.mock.calls.filter(args=>args[1]==="billing.manage")).toHaveLength(2);
    expect(svc.updateProductPlanCatalog).toHaveBeenCalledWith(context,planId,1,{cadence:2});
    a.authorizeFounderHo.mockResolvedValueOnce(undefined).mockRejectedValueOnce(deny());
    await expect(dispatchHoProductPlan(env,context,a,principal,req,true,svc)).rejects.toMatchObject({httpStatus:403});
    expect(svc.updateProductPlanCatalog).toHaveBeenCalledTimes(1);
  });
  it("restricts related read pages to admitted exact plans and strict pagination",async()=>{
    const a=access();
    const list=await dispatchHoProductPlan(env,context,a,principal,{method:"GET",path:root},true);
    expect(list?.status).toBe(200);
    const plan=await env.DB.prepare("SELECT id FROM product_plans ORDER BY id LIMIT 1").first<{id:string}>();
    const base=root+"/"+plan?.id;
    for(const relation of ["subscriptions","history"]){
      const path=base+"/"+relation;
      expect(await dispatchHoProductPlan(env,context,a,principal,{method:"GET",path:path+"?limit=1"},true)).toEqual({status:200,body:{data:{items:[],nextAfter:null}}});
      for(const q of ["?limit=0","?limit=101","?limit=1&limit=2","?after=bad","?q=x"])
        await expect(dispatchHoProductPlan(env,context,a,principal,{method:"GET",path:path+q},true)).rejects.toMatchObject({httpStatus:400});
      await expect(dispatchHoProductPlan(env,context,a,principal,{method:"PATCH",path},true)).rejects.toMatchObject({httpStatus:405});
      await expect(dispatchHoProductPlan(env,context,a,principal,{method:"GET",path:root+"/"+planId+"/"+relation},true)).rejects.toMatchObject({httpStatus:404});
    }
  });
  it("rejects unsupported paths, caller resource, query, writes and malformed fields",async()=>{
    const a=access();
    for(const path of [root+"?q=x",root+"/bad",root+"/"+planId+"/other",root+"/"+planId+"?x=1"])
      await expect(dispatchHoProductPlan(env,context,a,principal,{method:"GET",path},true)).rejects.toMatchObject({httpStatus:400});
    for(const method of ["POST","DELETE"])
      await expect(dispatchHoProductPlan(env,context,a,principal,{method,path:root+"/"+planId},true)).rejects.toMatchObject({httpStatus:405});
    await expect(dispatchHoProductPlan(env,context,a,principal,{method:"GET",path:root,resource:{centerId:id}},true)).rejects.toMatchObject({httpStatus:400});
    await expect(dispatchHoProductPlan(env,context,a,principal,{method:"PATCH",path:root+"/"+planId,body:{expectedVersion:1,cadence:"2"}},true)).rejects.toMatchObject({httpStatus:400});
  });
});
