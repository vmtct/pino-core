import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ensureInitialCenter} from "../src/modules/center/application/bootstrap";
import {D1CenterRepository} from "../src/modules/center/infrastructure/d1/center-repository";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";

const db=env.DB;
let founder:AccessPrincipal,manager:AccessPrincipal,globalNoOperations:AccessPrincipal,outsider:AccessPrincipal;
let allowedCenter="",otherCenter="";
const principal=(id:string):AccessPrincipal=>({
  userId:id as AccessPrincipal["userId"],staffMemberId:null,
  externalProvider:"local_password",externalSubject:"local-password:"+id,email:"pap1145@pino.invalid",
});
beforeAll(async()=>{
  const ctx=createRequestContext("development");
  const bootstrap=await ensureFounderBootstrap(db,ctx,"pap1145-founder@pino.invalid");
  await ensurePermissionRegistry(db,ctx);
  founder=principal(bootstrap.founderUserId);
  allowedCenter=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  otherCenter=createCanonicalId<"center">();
  const now=new Date().toISOString();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(otherCenter,"pap1145-center-"+otherCenter.slice(-8),"PAP-1145 Other Center",now,now).run();
  const managerId=createCanonicalId<"access_user">(),globalId=createCanonicalId<"access_user">(),outsiderId=createCanonicalId<"access_user">();
  for(const userId of [managerId,globalId,outsiderId]){
    await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)")
      .bind(userId,now,now).run();
  }
  const access=new AccessService(db);
  const managerRole=await access.createRole(ctx,founder,{
    roleKey:"pap1145-center-reader-"+managerId.slice(-8),displayName:"Center Payroll Reader",
    permissionKeys:["team.bo.access","payroll.period.view"],
  });
  const globalRole=await access.createRole(ctx,founder,{
    roleKey:"pap1145-global-entry-"+globalId.slice(-8),displayName:"Global BO entry only",
    permissionKeys:["team.bo.access"],
  });
  await access.assignRole(ctx,founder,{userId:managerId,roleId:managerRole,scopeType:"CENTER",scopeId:allowedCenter as any});
  await access.assignRole(ctx,founder,{userId:globalId,roleId:globalRole,scopeType:"GLOBAL",scopeId:null});
  manager=principal(managerId);globalNoOperations=principal(globalId);outsider=principal(outsiderId);
});
describe("PAP-1145 BO centers read by effective Center-scoped ACL",()=>{
  it("lists only entitled active Centers, never all Centers from a CENTER grant",async()=>{
    const result=await executeBoAccessAsPrincipal(env,{method:"GET",path:"centers"},manager);
    expect(result.status).toBe(200);
    const centers=(result.body as {data:Array<{id:string}>}).data;
    expect(centers.map(c=>c.id)).toEqual([allowedCenter]);
    expect(centers.some(c=>c.id===otherCenter)).toBe(false);
  });
  it("preserves Founder GLOBAL full list",async()=>{
    const response=await executeBoAccessAsPrincipal(env,{method:"GET",path:"centers"},founder);
    expect(response.status).toBe(200);
    const ids=(response.body as {data:Array<{id:string}>}).data.map(c=>c.id);
    expect(ids).toContain(allowedCenter);
    expect(ids).toContain(otherCenter);
  });
  it("does not turn mere GLOBAL BO entry into GLOBAL operations-read rights",async()=>{
    const response=await executeBoAccessAsPrincipal(env,{method:"GET",path:"centers"},globalNoOperations);
    expect(response.status).toBe(403);
  });
  it("fails closed with no BO entry permission",async()=>{
    const response=await executeBoAccessAsPrincipal(env,{method:"GET",path:"centers"},outsider);
    expect(response.status).toBe(403);
  });
});
