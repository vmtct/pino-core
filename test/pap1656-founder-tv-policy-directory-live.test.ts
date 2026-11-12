/** PAP-1656 / PNR-TV — real D1 + real Founder gate (no Manager HO login). */
import {createExecutionContext,env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {FounderControlPlane} from "../src/index";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {PinoriaTvProjectionPolicyService} from "../src/modules/pinoria/application/pinoria-tv-projection-policy-service";
import {PinoriaTvLogicalVisibilityService} from "../src/modules/pinoria/application/pinoria-tv-logical-visibility-service";
import {safeDefaultTvProjectionPolicy} from "../src/modules/pinoria/domain/pinoria-tv-projection-policy";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchFounderTvPolicyDirectoryRead} from "../src/transport/founder/founder-tv-policy-directory-read";

const centerId=createCanonicalId<"center">();
const subject="pap1656-rpc-founder";
const verified={
 provider:"cloudflare_access" as const,subject,
 email:"pap1656-rpc-founder@example.invalid",
 issuer:"https://pino.cloudflareaccess.com",
 audience:["team"],expiresAt:2_000_000_000,
};
let access:AccessService,founder:AccessPrincipal,nonFounder:AccessPrincipal;
beforeAll(async()=>{
 const ctx=createRequestContext("development"), db=env.DB;
 const boot=await ensureFounderBootstrap(db,ctx,verified.email);
 await ensurePermissionRegistry(db,ctx);
 access=new AccessService(db);
 founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",
  externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 const now=new Date().toISOString();
 await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'PAP1656 Real Core Center','Asia/Ho_Chi_Minh','active',?,?)")
  .bind(centerId,"pap1656-"+centerId,now,now).run();
 await db.prepare("INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)")
  .bind(createCanonicalId(),founder.userId,subject,founder.email,now,now).run();
 const userId=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)")
  .bind(userId,now,now).run();
 const roleId=await access.createRole(ctx,founder,{roleKey:"pap1656-viewer-"+userId.slice(-8),
  displayName:"PAP1656 Non-Founder read",permissionKeys:["team.bo.access","pinoria.tv.config.view"]});
 await access.assignRole(ctx,founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
 nonFounder={userId,staffMemberId:null,externalProvider:"local_password",
  externalSubject:"local-password:"+userId,email:"pap1656-nonfounder@example.invalid"};
});
type Policy={id:string;centerId:string|null;resolution:string;inherited:string|null;active:number|null;latest:number|null;displaysCount:null;createdAt:null;createdByUser:null;updatedAt:null;updatedByUser:null};
type Response={data:{policies:Policy[];total:number}};
const plane=()=>new FounderControlPlane(createExecutionContext(),env);
const list=async()=>plane().execute({method:"GET",path:"pinoria/tv-policies/directory",body:{limit:50,offset:0}},verified);
describe("PAP-1656 / PNR-TV actual Core SELECT-only private read + ACL",()=>{
 it("serves only real Center slots, with no invented config/audit/Display",async()=>{
  const response=await list();
  expect(response.status).toBe(200);
  const data=response.body as Response;
  const center=data.data.policies.find(p=>p.centerId===centerId);
  expect(center).toMatchObject({id:"tvp1-center-"+centerId,resolution:"UNCONFIGURED",
   inherited:null,active:null,latest:null,displaysCount:null,createdAt:null,
   createdByUser:null,updatedAt:null,updatedByUser:null});
  expect(data.data.policies.some(p=>p.id==="tvp1-default")).toBe(true);
  expect(data.data.policies.length).toBeGreaterThanOrEqual(2);
 });
 it("published DEFAULT inheritance stays distinct from draft head and published Center override",async()=>{
  const service=new PinoriaTvProjectionPolicyService(env.DB), ctx=createRequestContext("development");
  const defaultScope={kind:"DEFAULT" as const},centerScope={kind:"CENTER" as const,centerId};
  const first=await service.draft(defaultScope,0,safeDefaultTvProjectionPolicy(),founder.userId,ctx);
  await service.publish(defaultScope,1,first.id,ctx);
  expect((await service.head(defaultScope))?.revision).toBe(2); // CAS is not head version
  let response=await list();let rows=(response.body as Response).data.policies;
  expect(rows.find(p=>p.id==="tvp1-default")).toMatchObject({resolution:"PUBLISHED",active:1,latest:1});
  expect(rows.find(p=>p.centerId===centerId)).toMatchObject({resolution:"INHERITED",inherited:"DEFAULT",active:1,latest:null});
  const draft=await service.draft(centerScope,0,safeDefaultTvProjectionPolicy(),founder.userId,ctx);
  response=await list();rows=(response.body as Response).data.policies;
  expect(rows.find(p=>p.centerId===centerId)).toMatchObject({resolution:"INHERITED",inherited:"DEFAULT",active:1,latest:1});
  await service.publish(centerScope,1,draft.id,ctx);
  expect((await service.head(centerScope))?.revision).toBe(2);
  response=await list();rows=(response.body as Response).data.policies;
  expect(rows.find(p=>p.centerId===centerId)).toMatchObject({resolution:"PUBLISHED",inherited:null,active:1,latest:1});
 });
 it("PAP-1859 live D1 persist → one Founder Directory batch readback, multi-Center and DEFAULT",async()=>{
  const another=createCanonicalId<"center">(),now=new Date().toISOString();
  await env.DB.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'PAP1859 Second Center','Asia/Ho_Chi_Minh','active',?,?)")
   .bind(another,"pap1859-"+another,now,now).run();
  const service=new PinoriaTvLogicalVisibilityService(env.DB),ref="tvp1-center-"+centerId;
  const prior=await service.get(ref);
  const first=await service.save(ref,{name:"Founder Canonical P0",scope:"CENTER",
   assignedCenterIds:[centerId,another],expectedRevision:prior.revision},founder.userId);
  expect(first.revision).toBe(prior.revision+1);
  let policies=((await list()).body as Response).data.policies;
  let row=policies.find(p=>p.id===ref) as Policy & {visibility:{
   name:string;scope:string;assignedCenterIds:string[];assignedCenterNames:string[];revision:number}};
  expect(row).toMatchObject({id:ref,centerId});
  expect(row.visibility).toEqual({name:"Founder Canonical P0",scope:"CENTER",
   assignedCenterIds:[centerId,another],
   assignedCenterNames:["PAP1656 Real Core Center","PAP1859 Second Center"],revision:first.revision});
  // The immutable directory slot remains exactly one Center origin (no retarget).
  const second=await service.save(ref,{name:"Founder Canonical P0",scope:"DEFAULT",
   assignedCenterIds:[],expectedRevision:first.revision},founder.userId);
  policies=((await list()).body as Response).data.policies;
  row=policies.find(p=>p.id===ref) as typeof row;
  expect(row.centerId).toBe(centerId);
  expect(row.visibility).toEqual({name:"Founder Canonical P0",scope:"DEFAULT",
   assignedCenterIds:[],assignedCenterNames:[],revision:second.revision});
  const audit=await env.DB.prepare(
   "SELECT COUNT(*) AS n FROM pinoria_tv_logical_visibility_audit WHERE policy_ref=?"
  ).bind(ref).first<{n:number}>();
  expect(audit?.n).toBeGreaterThanOrEqual(2);
 }); it("real active non-Founder with GLOBAL config view still gets 403, no HO session fixture",async()=>{
  await expect(dispatchFounderTvPolicyDirectoryRead(env,
   {method:"GET",path:"pinoria/tv-policies/directory",body:{}},
   nonFounder,access)).rejects.toMatchObject({httpStatus:403});
 });
 it("real authenticated Founder GET causes no config revision writes; non-GET is 405",async()=>{
  const before=await env.DB.prepare("SELECT COUNT(*) AS n FROM pinoria_tv_config_versions").first<{n:number}>();
  const response=await list();expect(response.status).toBe(200);
  const after=await env.DB.prepare("SELECT COUNT(*) AS n FROM pinoria_tv_config_versions").first<{n:number}>();
  expect(after?.n).toBe(before?.n);
  const write=await plane().execute({method:"POST",path:"pinoria/tv-policies/directory",body:{}},verified);
  expect(write.status).toBe(405);
 });
});
