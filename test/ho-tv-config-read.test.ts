import {createExecutionContext,env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {FounderControlPlane} from "../src/index";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {PinoriaTvSpatialConfigService} from "../src/modules/pinoria/application/pinoria-tv-spatial-config-service";
import {createCanonicalId,parseCanonicalId} from "../src/platform/ids/canonical-id";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {dispatchFounderTvConfigRead,type FounderTvConfigReader} from "../src/transport/founder/founder-tv-config-read";
import type {FounderRequest} from "../src/transport/founder/founder-transport";

const center=createCanonicalId<"center">(),otherCenter=createCanonicalId<"center">();
const version=createCanonicalId<"pinoria_tv_config_version">();
const principal:AccessPrincipal={userId:createCanonicalId<"access_user">(),staffMemberId:null,
 externalProvider:"local_password",externalSubject:"pap1371-unit",email:"pap1371-unit@example.invalid"};
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Denied",category:"forbidden",httpStatus:403});
function harness(){
 const calls:unknown[][]=[];let founder=true,permission=true;
 const access={
  authorizeFounderHo(p:AccessPrincipal){calls.push(["founder",p.userId]);return founder?Promise.resolve():Promise.reject(denied());},
  authorize(p:AccessPrincipal,key:string,scope:unknown){calls.push(["permission",p.userId,key,scope]);return permission?Promise.resolve():Promise.reject(denied());},
 };
 const injected={reader:(kind:string):FounderTvConfigReader=>{
  calls.push(["reader",kind]);
  return {head:s=>Promise.resolve({kind,scope:s,revision:2}),versions:s=>Promise.resolve([{kind,scope:s,id:version}]),
   version:(s,id)=>Promise.resolve({kind,scope:s,id}),active:id=>Promise.resolve({kind,centerId:id,scope:"CORE_RESOLVED"})};
 }};
 const run=(path:string,body:unknown,method="GET")=>dispatchFounderTvConfigRead(env,{method,path,body},principal,access,injected);
 return {run,calls,denyFounder:()=>{founder=false},denyPermission:()=>{permission=false}};
}
describe("PAP-1371 private HO TV config reads",()=>{
 it("reads all three config kinds through their existing reader with exact DEFAULT and CENTER permissions",async()=>{
  for(const kind of ["spatial","dialogue","policy"]){
   const h=harness();
   const head=await h.run("pinoria/tv-config/"+kind+"/head",{scope:{kind:"DEFAULT"}});
   expect(head?.status).toBe(200);expect(head?.body).toMatchObject({data:{kind,scope:{kind:"DEFAULT"}}});
   expect(head?.requestId).toMatch(/^[0-9a-f-]{36}$/);
   expect(h.calls.slice(0,3)).toEqual([["founder",principal.userId],["permission",principal.userId,"pinoria.tv.config.view",{}],["reader",kind]]);
   const byCenter=await h.run("pinoria/tv-config/"+kind+"/versions",{scope:{kind:"CENTER",centerId:center}});
   expect(byCenter?.body).toMatchObject({data:[{scope:{kind:"CENTER",centerId:center}}]});
   expect(h.calls).toContainEqual(["permission",principal.userId,"pinoria.tv.config.view",{centerId:center}]);
   const detail=await h.run("pinoria/tv-config/"+kind+"/version",{scope:{kind:"CENTER",centerId:center},versionId:version});
   expect(detail?.body).toMatchObject({data:{id:version}});
   const active=await h.run("pinoria/tv-config/"+kind+"/active",{centerId:center});
   expect(active?.body).toMatchObject({data:{centerId:center,scope:"CORE_RESOLVED"}});
  }
 });
 it("requires current Founder identity before resource permission or config reads",async()=>{
  const h=harness();h.denyFounder();
  await expect(h.run("pinoria/tv-config/spatial/head",{scope:{kind:"DEFAULT"}})).rejects.toMatchObject({httpStatus:403});
  expect(h.calls).toEqual([["founder",principal.userId]]);
 });
 it("does not treat Founder admission as an automatic grant for DEFAULT or a Center",async()=>{
  for(const scope of [{kind:"DEFAULT"},{kind:"CENTER",centerId:otherCenter}]){
   const h=harness();h.denyPermission();
   await expect(h.run("pinoria/tv-config/policy/head",{scope})).rejects.toMatchObject({httpStatus:403});
   expect(h.calls.some(c=>c[0]==="reader")).toBe(false);
  }
 });
 it("never admits write methods or unknown/encoded paths",async()=>{
  const h=harness();
  for(const method of ["POST","PUT","PATCH","DELETE"])
   await expect(h.run("pinoria/tv-config/spatial/head",{scope:{kind:"DEFAULT"}},method)).rejects.toMatchObject({httpStatus:405});
  for(const path of ["pinoria/tv-config/spatial/drafts","pinoria/tv-config/spatial/publish","pinoria/tv-config/spatial/revert",
   "pinoria/tv-config/other/head","pinoria/tv-config/spatial/head?scope=DEFAULT","pinoria/tv-config/spatial/%68ead","/pinoria/tv-config/spatial/head","tv/devices"])
   expect(await h.run(path,{})).toBeNull();
  expect(h.calls.some(c=>c[0]==="reader")).toBe(false);
 });
 it("rejects malformed scopes, forged extra filters and invalid version IDs before service access",async()=>{
  const cases:Array<[string,unknown]>=[
   ["head",null],["head",[]],["head",{scope:{kind:"DEFAULT",centerId:center}}],
   ["head",{scope:{kind:"CENTER",centerId:"wrong"}}],
   ["head",{scope:{kind:"CENTER",centerId:center,other:true}}],
   ["head",{scope:{kind:"DEFAULT"},centerId:center}],
   ["version",{scope:{kind:"DEFAULT"},versionId:"wrong"}],
   ["version",{scope:{kind:"DEFAULT"},versionId:version,configuration:{}}],
   ["active",{scope:{kind:"DEFAULT"},centerId:center}],
   ["active",{centerId:"wrong"}],
  ];
  for(const [action,body] of cases){
   const h=harness();
   await expect(h.run("pinoria/tv-config/spatial/"+action,body)).rejects.toMatchObject({httpStatus:400});
   expect(h.calls.some(c=>c[0]==="reader")).toBe(false);
  }
 });
});

let access:AccessService,founder:AccessPrincipal,viewer:AccessPrincipal;
beforeAll(async()=>{
 const ctx=createRequestContext("development"),db=env.DB;
 const boot=await ensureFounderBootstrap(db,ctx,"pap1371-founder@example.invalid");
 await ensurePermissionRegistry(db,ctx);access=new AccessService(db);
 founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",
  externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 const userId=createCanonicalId<"access_user">(),at=new Date().toISOString();
 await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId,at,at).run();
 const roleId=await access.createRole(ctx,founder,{roleKey:"pap1371-viewer-"+userId.slice(-8),displayName:"PAP1371 TV viewer",permissionKeys:["team.bo.access","pinoria.tv.config.view"]});
 await access.assignRole(ctx,founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
 viewer={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+userId,email:"pap1371-viewer@example.invalid"};
 for(const id of [center,otherCenter])await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'PAP1371 TV Center','Asia/Ho_Chi_Minh','active',?,?)")
  .bind(id,"pap1371-"+id,at,at).run();
});
describe("PAP-1371 actual Core admission and version scope",()=>{
 it("rejects an active non-Founder with full BO TV read permission",async()=>{
  await expect(dispatchFounderTvConfigRead(env,{method:"GET",path:"pinoria/tv-config/spatial/head",body:{scope:{kind:"DEFAULT"}}},viewer,access)).rejects.toMatchObject({httpStatus:403});
 });
 it("rejects inactive principals through the live Founder gate",async()=>{
  await env.DB.prepare("UPDATE access_users SET status='disabled' WHERE id=?").bind(viewer.userId).run();
  await expect(dispatchFounderTvConfigRead(env,{method:"GET",path:"pinoria/tv-config/policy/head",body:{scope:{kind:"DEFAULT"}}},viewer,access)).rejects.toMatchObject({httpStatus:403});
 });
 it("returns canonical service state and cannot read a version through another scope",async()=>{
  const cfg={schemaVersion:1,canvas:{width:1920,height:1080},
   graph:{horizontalLanes:[{id:"walk",x1:50,x2:1800,y:900,midLayer:"front"}],rawConnectors:[]},areas:[],emergencePins:[]};
  const service=new PinoriaTvSpatialConfigService(env.DB),scope={kind:"CENTER" as const,centerId:parseCanonicalId<"center">(center)};
  const draft=await service.draft(scope,0,cfg,founder.userId,createRequestContext("development"));
  const request=(action:string,body:unknown):FounderRequest=>({method:"GET",path:"pinoria/tv-config/spatial/"+action,body});
  const head=await dispatchFounderTvConfigRead(env,request("head",{scope}),founder,access);
  expect(head?.body).toMatchObject({data:{revision:1,active_version_id:null}});
  const own=await dispatchFounderTvConfigRead(env,request("version",{scope,versionId:draft.id}),founder,access);
  expect(own?.body).toMatchObject({data:{id:draft.id,revision:1}});
  for(const wrongScope of [{kind:"DEFAULT"},{kind:"CENTER",centerId:otherCenter}]){
   const foreign=await dispatchFounderTvConfigRead(env,request("version",{scope:wrongScope,versionId:draft.id}),founder,access);
   expect(foreign?.body).toEqual({data:null});
  }
  const active=await dispatchFounderTvConfigRead(env,request("active",{centerId:center}),founder,access);
  expect(active?.body).toEqual({data:null});
 });
});

it("PAP-1371 real Founder RPC preserves typed reads, validation and write denial",async()=>{
 const subject="pap1371-rpc-founder";
 await env.DB.prepare("INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)")
  .bind(createCanonicalId(),founder.userId,subject,founder.email,new Date().toISOString(),new Date().toISOString()).run();
 const identity={provider:"cloudflare_access" as const,subject,email:founder.email,issuer:"https://pino.cloudflareaccess.com",audience:["team"],expiresAt:2_000_000_000};
 const plane=new FounderControlPlane(createExecutionContext(),env);
 const read=await plane.execute({method:"GET",path:"pinoria/tv-config/policy/head",body:{scope:{kind:"DEFAULT"}}},identity);
 expect(read.status).toBe(200);expect(read.body).toEqual({data:null});
 for(const input of [
  {method:"GET",path:"pinoria/tv-config/spatial/active",body:{centerId:"wrong"}},
  {method:"POST",path:"pinoria/tv-config/spatial/head",body:{scope:{kind:"DEFAULT"}}},
 ]){
  const response=await plane.execute(input,identity);
  expect(response.status).toBe(input.method==="GET"?400:405);
  expect(response.body).toMatchObject({error:{requestId:response.requestId}});
 }
});