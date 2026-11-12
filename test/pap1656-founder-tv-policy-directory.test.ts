import {describe,it,expect,vi} from "vitest";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import type {LogicalVisibility} from "../src/modules/pinoria/application/pinoria-tv-logical-visibility-service";
import type {TvConfigScope} from "../src/modules/pinoria/application/pinoria-tv-projection-policy-service";
import {safeDefaultTvProjectionPolicy} from "../src/modules/pinoria/domain/pinoria-tv-projection-policy";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {dispatchFounderTvPolicyDirectoryRead,type FounderTvPolicyDirectoryReader} from "../src/transport/founder/founder-tv-policy-directory-read";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";

const a=createCanonicalId<"center">(),b=createCanonicalId<"center">();
const d=createCanonicalId<"pinoria_tv_config_version">(),x=createCanonicalId<"pinoria_tv_config_version">();
const principal={userId:createCanonicalId<"access_user">(),staffMemberId:null,externalProvider:"local_password",externalSubject:"pap1656-test",email:"pap1656@example.invalid"} as AccessPrincipal;
const forbid=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Forbidden",category:"forbidden",httpStatus:403});
function h(){
 const calls:string[]=[],requested:string[][]=[];
 let persistedRows:LogicalVisibility[]=[];
 let denied:string|null=null,founder=true,unconfigured=false;
 const access={
  authorizeFounderHo:vi.fn(()=>{calls.push("founder");return founder?Promise.resolve():Promise.reject(forbid())}),
  authorize:vi.fn((_p:AccessPrincipal,_key:string,resource:{centerId?:string})=>{calls.push("auth:"+(resource.centerId??"DEFAULT"));return resource.centerId===denied?Promise.reject(forbid()):Promise.resolve()}),
 };
 const reader:FounderTvPolicyDirectoryReader={
  listActiveCenters:vi.fn(()=>{calls.push("centers");return Promise.resolve([{id:a,displayName:"Cần Thơ"},{id:b,displayName:"Long Xuyên"}])}),
  head:vi.fn((scope:TvConfigScope)=>{calls.push("head");return Promise.resolve(unconfigured?null:scope.kind==="DEFAULT"?{revision:9,active_version_id:d}:scope.centerId===a?{revision:12,active_version_id:x}:null)}),
  version:vi.fn((_s:TvConfigScope,id:string)=>Promise.resolve({revision:id===d?7:10,configuration:safeDefaultTvProjectionPolicy()})),
  versions:vi.fn((scope:TvConfigScope)=>Promise.resolve(scope.kind==="DEFAULT"?[{revision:7}]:scope.centerId===a?[{revision:10}]:[])),
  active:vi.fn((centerId:CanonicalId<"center">)=>{calls.push("active");return Promise.resolve(unconfigured?{scope:"SAFE_DEFAULT",appliedVersion:null}:centerId===a?{scope:"CENTER:"+a,appliedVersion:x}:{scope:"DEFAULT",appliedVersion:d})}),
  persistedVisibility:vi.fn((refs:readonly string[])=>{
   calls.push("visibility");requested.push([...refs]);return Promise.resolve(persistedRows);
  }),
 };
 const run=(body:unknown=undefined,method="GET",path="pinoria/tv-policies/directory")=>
  dispatchFounderTvPolicyDirectoryRead({APP_ENV:"staging"} as never,{method,path,body},principal,access,{reader});
 return {run,calls,requested,setPersisted:(rows:LogicalVisibility[])=>{persistedRows=rows},
  reader,access,deny:(id:string)=>{denied=id},denyFounder:()=>{founder=false},unconfigure:()=>{unconfigured=true}};
}
describe("PAP-1656 / PNR-TV private Founder Policy Directory",()=>{
 it("projects approved 14 fields from scope and published revisions, no invented audit/Display",async()=>{
  const k=h(),response=await k.run({});
  expect(response?.status).toBe(200);
  const data=(response?.body as {data:{policies:Array<Record<string,unknown>>;total:number;nextOffset:number|null}}).data;
  expect(data.total).toBe(3);expect(data.nextOffset).toBeNull();
  expect(data.policies.map(p=>p.id)).toEqual(["tvp1-default","tvp1-center-"+a,"tvp1-center-"+b]);
  expect(data.policies.map(p=>p.resolution)).toEqual(["PUBLISHED","PUBLISHED","INHERITED"]);
  expect(data.policies.map(p=>p.active)).toEqual([7,10,7]);
  expect(data.policies.map(p=>p.latest)).toEqual([7,10,null]);
  for(const p of data.policies){expect(p.displaysCount).toBeNull();expect(p.createdAt).toBeNull();expect(p.createdByUser).toBeNull();expect(p.updatedAt).toBeNull();expect(p.updatedByUser).toBeNull();expect(p.typeName).toBe("Ambient Welcome");expect(p.aspectRatio).toBe("16:9")}
  expect(data.policies[2]?.inherited).toBe("DEFAULT");
  expect(k.calls.slice(0,5)).toEqual(["founder","auth:DEFAULT","centers","auth:"+a,"auth:"+b]);
 });
 it("PAP-1859 overlays editable persisted Name/Scope/multi-Center in one verified batch",async()=>{
  const k=h();
  const second={
   id:"tvp1-center-"+a,originCenterId:a,name:"Founder edited TV",
   scope:"CENTER" as const,assignedCenterIds:[a,b],revision:4,
   createdAt:null,createdByUserId:null,updatedAt:null,updatedByUserId:null,
  };
  k.setPersisted([second]);
  const response=await k.run({});
  const data=(response?.body as {data:{policies:Array<{id:string;name:string;scope:string;center:string|null;
    visibility:{name:string;scope:string;assignedCenterIds:string[];assignedCenterNames:string[];revision:number}}>}}).data;
  const row=data.policies.find(p=>p.id==="tvp1-center-"+a)!;
  // Legacy registry metadata is immutable; nested Visibility is the read source for editable UI.
  expect(row).toMatchObject({name:"Ambient Welcome · Cần Thơ",scope:"CENTER",center:"Cần Thơ"});
  expect(row.visibility).toEqual({name:"Founder edited TV",scope:"CENTER",
   assignedCenterIds:[a,b],assignedCenterNames:["Cần Thơ","Long Xuyên"],revision:4});
  expect(data.policies[0]?.visibility).toEqual({name:"Ambient Welcome · Mặc định",
   scope:"DEFAULT",assignedCenterIds:[],assignedCenterNames:[],revision:0});
  expect(k.requested).toHaveLength(1);
  expect(k.requested).toEqual([["tvp1-default","tvp1-center-"+a,"tvp1-center-"+b]]);
  const aclOrder=k.calls.indexOf("auth:"+b);
  const bulkOrder=k.calls.indexOf("visibility");
  expect(aclOrder).toBeLessThan(bulkOrder);
 });
 it("PAP-1859 keeps immutable Center origin when editable scope becomes DEFAULT",async()=>{
  const k=h();
  k.setPersisted([{
   id:"tvp1-center-"+a,originCenterId:a,name:"All-Center TV",
   scope:"DEFAULT",assignedCenterIds:[],revision:5,
   createdAt:null,createdByUserId:null,updatedAt:null,updatedByUserId:null,
  }]);
  const response=await k.run({limit:1,offset:1});
  const row=(response?.body as {data:{policies:Array<{centerId:string|null;visibility:{
   name:string;scope:string;assignedCenterIds:string[]}}>}}).data.policies[0];
  expect(row?.centerId).toBe(a);
  expect(row?.visibility).toMatchObject({name:"All-Center TV",scope:"DEFAULT",assignedCenterIds:[]});
  expect(k.requested).toEqual([["tvp1-center-"+a]]);
 });
 it("PAP-1859 fail-closes invalid origin, foreign Center, duplicate and corrupt persisted Source",async()=>{
  const cases=[
   [{id:"tvp1-center-"+a,originCenterId:b,name:"wrong origin",scope:"CENTER",assignedCenterIds:[a],revision:2}],
   [{id:"tvp1-center-"+a,originCenterId:a,name:"foreign Center",scope:"CENTER",assignedCenterIds:[createCanonicalId<"center">()],revision:2}],
   [{id:"tvp1-center-"+a,originCenterId:a,name:"corrupt DEFAULT",scope:"DEFAULT",assignedCenterIds:[a],revision:2}],
   [{id:"tvp1-center-"+a,originCenterId:a,name:"not saved",scope:"CENTER",assignedCenterIds:[a],revision:0}],
   [{id:"tvp1-center-"+a,originCenterId:a,name:"duplicated",scope:"CENTER",assignedCenterIds:[a],revision:2},
    {id:"tvp1-center-"+a,originCenterId:a,name:"duplicated",scope:"CENTER",assignedCenterIds:[a],revision:2}],
  ];
  for(const rows of cases){
   const k=h();
   const data=rows.map(row=>({...row,createdAt:null,createdByUserId:null,updatedAt:null,updatedByUserId:null}));
   k.setPersisted(data as never);
   await expect(k.run({limit:1,offset:1})).rejects.toMatchObject({httpStatus:503});
  }
 }); it("paginates stably and authorizes every Center before projecting the selected page",async()=>{
  const k=h(),res=await k.run({offset:1,limit:1});
  const data=(res?.body as {data:{total:number;nextOffset:number;policies:Array<{id:string}>}}).data;
  expect(data.total).toBe(3);expect(data.nextOffset).toBe(2);expect(data.policies.map(p=>p.id)).toEqual(["tvp1-center-"+a]);
  expect(k.calls.filter(v=>v.startsWith("auth:"))).toHaveLength(3);expect(k.calls.filter(v=>v==="head")).toHaveLength(1);
  expect(k.requested).toEqual([["tvp1-center-"+a]]);
 });
 it("fails closed before querying configuration on a denied Center",async()=>{
  const k=h();k.deny(b);await expect(k.run()).rejects.toMatchObject({httpStatus:403});
  expect(k.calls).not.toContain("head");expect(k.calls.some(v=>v.startsWith("active:"))).toBe(false);
 });
 it("requires Founder before any data/permission calls",async()=>{
  const k=h();k.denyFounder();await expect(k.run()).rejects.toMatchObject({httpStatus:403});
  expect(k.calls).toEqual(["founder"]);
 });
 it("SAFE_DEFAULT never becomes a fake published Policy",async()=>{
  const k=h();k.unconfigure();const r=await k.run();
  const policies=(r?.body as {data:{policies:Array<{resolution:string;active:number|null}>}}).data.policies;
  expect(policies.map(p=>p.resolution)).toEqual(["UNCONFIGURED","UNCONFIGURED","UNCONFIGURED"]);
  expect(policies.every(p=>p.active===null)).toBe(true);
 });
 it("rejects writes, unsupported filters, bad pagination and non-exact path",async()=>{
  const k=h();
  for(const method of ["POST","PUT","PATCH","DELETE"])await expect(k.run({},method)).rejects.toMatchObject({httpStatus:405});
  for(const body of [null,[],{limit:0},{limit:51},{offset:-1},{offset:10001},{sort:"foo"},{centerId:a},{limit:"2"}])
   await expect(k.run(body)).rejects.toMatchObject({httpStatus:400});
  for(const path of ["/pinoria/tv-policies/directory","pinoria/tv-policies/directory/","pinoria/tv-policies/directory?foo=1"])
   expect(await k.run({},"GET",path)).toBeNull();
  expect(k.calls).not.toContain("centers");
 });
});
