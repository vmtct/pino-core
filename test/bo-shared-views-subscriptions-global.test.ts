import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { AccessRepository } from "../src/modules/access-control/infrastructure/d1/access-repository";
import type { EffectiveGrant } from "../src/modules/access-control/domain/types";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import { PublicBoViewsService } from "../src/modules/bo-shared-views/application/public-view-service";
import { publicViewModulePolicy, validViewConfig } from "../src/modules/bo-shared-views/domain/public-view-policy";
import { teamBoSharedViews } from "../src/transport/http/routes/team-bo-shared-views";

const userId=parseCanonicalId<"access_user">("0199dc10-0000-7000-8000-000000000001");
const roleId=parseCanonicalId<"access_role">("0199dc10-0000-7000-8000-000000000002");
const centerId=parseCanonicalId<"center">("0199dc10-0000-7000-8000-000000000003");
const principal={userId,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:"pino-test",email:"subview@test.invalid"};
const env={APP_ENV:"development",DB:{},STAFF_PASSWORD_PEPPER:"subscription-global-test-pepper-32characters"} as unknown as Env;
const context=createRequestContext("development");
const columns=["id","pathDisplayName","pathProgramId","studentDisplayName","lifecycle","weeklyCommitment","serviceStartsOn","contractualEndsOn","effectiveAvailableUnits","finalAmountMinor"];
const config={search:"",sort:null,filters:[],logic:"and",groupBy:null,hideEmptyGroups:true,
  columns:{order:[...columns],visible:[...columns],frozenThrough:"studentDisplayName"}};
const request=(method="GET",body?:unknown)=>new Request("https://core.dev.invalid/v1/team/bo/views/subscriptions",{
  method,headers:{authorization:"Bearer fixture","x-pino-team-surface":"BO","content-type":"application/json"},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),
});
function grants(scope:"GLOBAL"|"CENTER"|"MIXED",manage=false):EffectiveGrant[]{
  const make=(permissionKey:string,type:"GLOBAL"|"CENTER"):EffectiveGrant=>({
    roleId,roleKey:"fixture",roleType:"custom",scopeType:type,
    scopeId:type==="GLOBAL"?null:centerId,permissionKey,surfaceApplicability:"BO",contextualPolicy:null,
  });
  const result=[make("team.bo.access",scope==="CENTER"?"CENTER":"GLOBAL"),
    make("membership.subscription.view",scope==="CENTER"?"CENTER":"GLOBAL")];
  if(scope==="MIXED")result.push(make("membership.subscription.view","CENTER"));
  if(manage)result.push(make("bo.shared_view.manage","GLOBAL"));
  return result;
}
function setup(scope:"GLOBAL"|"CENTER"|"MIXED",manage=false){
  vi.spyOn(StaffPasswordService.prototype,"resolve").mockResolvedValue(principal);
  vi.spyOn(AccessRepository.prototype,"listEffectiveGrants").mockResolvedValue(grants(scope,manage));
  const list=vi.spyOn(PublicBoViewsService.prototype,"list").mockResolvedValue([]);
  const create=vi.spyOn(PublicBoViewsService.prototype,"create");
  return {list,create};
}
afterEach(()=>vi.restoreAllMocks());

describe("PAP-1033 Founder A / organization GLOBAL Subscription Shared Views",()=>{
  it("registers exactly the Core Subscription Table's public fields and protected Path identity",()=>{
    expect(publicViewModulePolicy("subscriptions")).toEqual({
      readPermission:"membership.subscription.view",allowedColumns:columns,
    });
    expect(validViewConfig(config,"subscriptions").columns.frozenThrough).toBe("studentDisplayName");
    expect(validViewConfig({...config,filters:[{field:"pathProgramId",operator:"equals",value:"some-path"}]},"subscriptions").filters).toHaveLength(1);
    for(const bad of [
      {...config,columns:{...config.columns,frozenThrough:"id"}},
      {...config,columns:{...config.columns,frozenThrough:"pathDisplayName"}},
      {...config,columns:{...config.columns,order:["studentDisplayName","pathDisplayName",...columns.filter(key=>key!=="studentDisplayName"&&key!=="pathDisplayName")]}},
      {...config,sort:{field:"privateBilling",direction:"asc"}},
    ]) expect(()=>validViewConfig(bad,"subscriptions")).toThrow();
  });
  it("allows a GLOBAL read on the unpartitioned namespace without manage grant",async()=>{
    const {list}=setup("GLOBAL");
    const res=await teamBoSharedViews(request(),env,context);
    expect(res?.status).toBe(200);
    expect(await res?.json()).toEqual({data:[]});
    expect(list).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledWith("subscriptions");
  });
  it("denies CENTER-only manager before any metadata D1 read",async()=>{
    const {list}=setup("CENTER");
    await expect(teamBoSharedViews(request(),env,context)).rejects.toMatchObject({httpStatus:403});
    expect(list).not.toHaveBeenCalled();
  });
  it("enforces explicit GLOBAL guard even if upstream module authorize is mistakenly relaxed",async()=>{
    const {list}=setup("CENTER");
    vi.spyOn(AccessService.prototype,"authorize").mockResolvedValue(undefined);
    await expect(teamBoSharedViews(request(),env,context)).rejects.toMatchObject({httpStatus:403});
    expect(list).not.toHaveBeenCalled();
  });
  it("recognizes a genuine GLOBAL grant even alongside CENTER grants",async()=>{
    const {list}=setup("MIXED");
    expect((await teamBoSharedViews(request(),env,context))?.status).toBe(200);
    expect(list).toHaveBeenCalledOnce();
  });
  it("does not turn GLOBAL read into mutation permission",async()=>{
    const {create}=setup("GLOBAL",false);
    await expect(teamBoSharedViews(request("POST",{name:"All",config}),env,context)).rejects.toMatchObject({httpStatus:403});
    expect(create).not.toHaveBeenCalled();
  });
  it("rejects unauthenticated requests without inspecting view data",async()=>{
    const {list}=setup("GLOBAL");
    const res=new Request("https://core.dev.invalid/v1/team/bo/views/subscriptions",{
      headers:{"x-pino-team-surface":"BO"},
    });
    await expect(teamBoSharedViews(res,env,context)).rejects.toMatchObject({httpStatus:401});
    expect(list).not.toHaveBeenCalled();
  });
});
