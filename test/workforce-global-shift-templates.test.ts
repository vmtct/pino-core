import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ensureInitialCenter} from "../src/modules/center/application/bootstrap";
import {D1CenterRepository} from "../src/modules/center/infrastructure/d1/center-repository";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {executeWorkforcePlanningAsPrincipal as execute,type WorkforcePlanningRequest} from "../src/transport/workforce/workforce-planning-transport";
import {assignStaffCenter} from "./helpers/workforce-center-fixture";

type Template={id:string;scopeType:"GLOBAL"|"CENTER";centerId:string|null;code:string;displayLabel:string;startLocalTime:string;endLocalTime:string;status:string;updatedAt:string;history:unknown[]};
let founder:AccessPrincipal,manager:AccessPrincipal,centerA:string,centerB:string;
let seq=0;
const key=()=>"global-template-"+(++seq)+"-"+createCanonicalId();
const send=(path:string,body:Record<string,unknown>={},actor=founder,method="POST",idempotencyKey=key())=>execute(env,{path,method,body,idempotencyKey},actor);
const row=(r:{body:unknown})=>(r.body as {data:Template}).data;
const create=(code:string,centerId:string|null=null,status="ACTIVE")=>send("shift-templates/ho",{scopeType:centerId===null?"GLOBAL":"CENTER",centerId,code,displayLabel:code,startLocalTime:"08:00",endLocalTime:"09:00",status});

describe("PAP-1235 GLOBAL templates / Founder policy B",()=>{
 beforeAll(async()=>{
  const context=createRequestContext("development");
  const b=await ensureFounderBootstrap(env.DB,context,"global-template-founder@pino.invalid");
  await ensurePermissionRegistry(env.DB,context);
  founder={userId:b.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+b.founderUserId,email:b.normalizedEmail};
  centerA=(await ensureInitialCenter(new D1CenterRepository(env.DB))).id;
  centerB=createCanonicalId();const at=new Date().toISOString();
  await env.DB.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'global-template-b','Center B','Asia/Ho_Chi_Minh','active',?,?)").bind(centerB,at,at).run();
  const userId=createCanonicalId<"access_user">();
  await env.DB.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
  manager={...founder,userId,email:"global-template-manager@pino.invalid",externalSubject:"local-password:"+userId};
  const access=new AccessService(env.DB);
  const roleId=await access.createRole(context,founder,{roleKey:"global-template-manager",displayName:"Manager",permissionKeys:["team.bo.access","workforce.plan.view"]});
  await access.assignRole(context,founder,{userId,roleId,scopeType:"CENTER",scopeId:centerA as never});
  const hoRole=await access.createRole(context,founder,{roleKey:"global-template-nonfounder-ho",displayName:"Granted non-Founder",permissionKeys:["workforce.shift_template.ho_manage"]});
  await access.assignRole(context,founder,{userId,roleId:hoRole,scopeType:"GLOBAL",scopeId:null});
 });
 it("Founder creates GLOBAL with absent Center and CENTER with exact Center",async()=>{
  const global=await create("GLOBAL-ONE");expect(global.status).toBe(201);expect(row(global)).toMatchObject({scopeType:"GLOBAL",centerId:null});
  const local=await create("CENTER-ONE",centerA);expect(local.status).toBe(201);expect(row(local)).toMatchObject({scopeType:"CENTER",centerId:centerA});
 });
 it("Center A and B each read GLOBAL union own ACTIVE only, with no cross-Center access",async()=>{
  const g=row(await create("UNION-GLOBAL")),a=row(await create("UNION-A",centerA)),b=row(await create("UNION-B",centerB));
  const inactive=row(await create("UNION-INACTIVE",null,"INACTIVE"));
  for(const [center,own,foreign] of [[centerA,a,b],[centerB,b,a]] as const){
   const r=await send("shift-templates",{centerId:center},founder,"GET");expect(r.status).toBe(200);
   const ids=(r.body as {data:Template[]}).data.map(t=>t.id);expect(ids).toContain(g.id);expect(ids).toContain(own.id);expect(ids).not.toContain(foreign.id);expect(ids).not.toContain(inactive.id);
  }
  expect((await send("shift-templates",{centerId:centerB},manager,"GET")).status).toBe(403);
 });
 it("BO Manager and BO Founder cannot mutate; non-Founder cannot mutate HO",async()=>{
  for(const actor of [founder,manager])for(const path of ["shift-templates","shift-templates/"+createCanonicalId()+"/status"])
   expect((await send(path,{centerId:centerA},actor)).status).toBe(403);
  expect((await send("shift-templates/ho",{scopeType:"GLOBAL",centerId:null,code:"DENIED"},manager)).status).toBe(403);
 });
 it("B rejects duplicate GLOBAL, GLOBAL↔CENTER collisions including INACTIVE; different Centers may share code",async()=>{
  expect((await create("CODE-GLOBAL",null,"INACTIVE")).status).toBe(201);
  expect((await create("CODE-GLOBAL",centerA)).status).toBe(409);
  expect((await create("CODE-GLOBAL")).status).toBe(409);
  expect((await create("CODE-CENTER",centerA,"INACTIVE")).status).toBe(201);
  expect((await create("CODE-CENTER",centerB)).status).toBe(201);
  expect((await create("CODE-CENTER")).status).toBe(409);
  expect((await create("CODE-CENTER",centerA)).status).toBe(409);
 });
 it("B rejects code update collisions atomically without audit/receipt",async()=>{
  const g=row(await create("UPDATE-GLOBAL")),c=row(await create("UPDATE-CENTER",centerA));
  for(const [template,code] of [[g,c.code],[c,g.code]] as const){
   const r=await send("shift-templates/ho/"+template.id+"/update",{...template,code,expectedUpdatedAt:template.updatedAt});expect(r.status).toBe(409);
   const unchanged=await env.DB.prepare("SELECT code FROM workforce_shift_templates WHERE id=?").bind(template.id).first<{code:string}>();expect(unchanged?.code).toBe(template.code);
  }
 });
 it("validates scope/Center combinations and unknown Center",async()=>{
  const form={code:"INVALID",displayLabel:"Invalid",startLocalTime:"08:00",endLocalTime:"09:00"};
  for(const fields of [{scopeType:"BAD",centerId:null},{scopeType:"GLOBAL",centerId:centerA},{scopeType:"CENTER",centerId:null}])expect((await send("shift-templates/ho",{...form,...fields})).status).toBe(400);
  expect((await send("shift-templates/ho",{...form,scopeType:"CENTER",centerId:createCanonicalId()})).status).toBe(404);
 });
 it("serializes concurrent GLOBAL/CENTER same-code creation",async()=>{
  const results=await Promise.all([create("CONCURRENT"),create("CONCURRENT",centerA)]);
  expect(results.map(r=>r.status).sort()).toEqual([201,409]);
 });
 it("idempotent GLOBAL create retries retain one UUID and audit, fingerprint mismatch denied",async()=>{
  const request:WorkforcePlanningRequest={path:"shift-templates/ho",method:"POST",idempotencyKey:key(),body:{scopeType:"GLOBAL",centerId:null,code:"RETRY-GLOBAL",displayLabel:"Retry",startLocalTime:"08:00",endLocalTime:"09:00"}};
  const first=await execute(env,request,founder),second=await execute(env,request,founder);expect(first.status).toBe(201);expect(second.body).toEqual(first.body);
  const mismatch=await execute(env,{...request,body:{...(request.body as object),code:"CHANGED"}},founder);expect(mismatch.status).toBe(409);
  const n=await env.DB.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=?").bind(row(first).id).first<{n:number}>();expect(n?.n).toBe(1);
 });
 it("GLOBAL edit/status uses CAS and real subject history",async()=>{
  const t=row(await create("CAS-GLOBAL"));
  const update={scopeType:t.scopeType,centerId:t.centerId,code:t.code,displayLabel:"Updated",startLocalTime:t.startLocalTime,endLocalTime:t.endLocalTime,expectedUpdatedAt:t.updatedAt};
  const r=await send("shift-templates/ho/"+t.id+"/update",update);expect(r.status).toBe(200);
  expect((await send("shift-templates/ho/"+t.id+"/update",{...update,displayLabel:"Stale"})).status).toBe(409);
  const status=await send("shift-templates/ho/"+t.id+"/status",{scopeType:"GLOBAL",centerId:null,status:"INACTIVE",expectedUpdatedAt:row(r).updatedAt});expect(status.status).toBe(200);
  const list=await send("shift-templates/ho",{scopeType:"GLOBAL",centerId:null},founder,"GET");
  const current=(list.body as {data:Template[]}).data.find(x=>x.id===t.id)!;expect(current.history).toHaveLength(3);
 });
 it("assigns GLOBAL in the authorized Center and protects referenced GLOBAL time bounds",async()=>{
  const t=row(await create("ASSIGNED-GLOBAL")),staffId=createCanonicalId<"staff_member">(),at=new Date().toISOString();
  await env.DB.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Global Staff','active',?,?)").bind(staffId,at,at).run();
  await assignStaffCenter(env.DB,staffId,centerA as never);
  const made=await send("assignment",{centerId:centerA,staffMemberId:staffId,workDate:"2027-01-04",shiftTemplateId:t.id});expect(made.status).toBe(201);
  const before=await env.DB.prepare("SELECT * FROM workforce_shift_assignments WHERE shift_template_id=?").bind(t.id).all();
  const changed=await send("shift-templates/ho/"+t.id+"/update",{scopeType:"GLOBAL",centerId:null,code:t.code,displayLabel:t.displayLabel,startLocalTime:"07:00",endLocalTime:t.endLocalTime,expectedUpdatedAt:t.updatedAt});expect(changed.status).toBe(409);
  expect((await env.DB.prepare("SELECT * FROM workforce_shift_assignments WHERE shift_template_id=?").bind(t.id).all()).results).toEqual(before.results);
  expect((await send("assignment",{centerId:centerB,staffMemberId:staffId,workDate:"2027-01-05",shiftTemplateId:t.id},manager)).status).toBe(403);
 });
});
