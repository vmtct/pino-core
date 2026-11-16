// PAP-2025 / PLT-ACCESS. Synthetic local D1, exercising the real private BO dispatcher.
import { env } from "cloudflare:test";
import { describe,it,expect } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createCanonicalId,parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

describe("PAP-2025 fixed authenticated Staging control plane",()=>{
  it("admits only the exact reviewed policy, persists audit and denies replay/other actors",async()=>{
    const db=env.DB,svc=new AccessService(db),ctx=createRequestContext("development");
    const boot=await ensureFounderBootstrap(db,ctx,"pap2025-transport@pino.invalid");
    const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-pap2025",email:boot.normalizedEmail};
    const at=new Date().toISOString(),centerId=createCanonicalId<"center">();
    const roleId=parseCanonicalId<"access_role">("01a1813f-8cb2-7d42-98e8-0a6ba576af92");
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap2025-transport','Synthetic','Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,at,at).run();
    await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'pino-center-manager-staging','Synthetic Manager','custom','active',?,?)").bind(roleId,at,at).run();
    for(const key of ["team.bo.access","student.profile.edit","student.intake.create_center","identity.afterschool_pin.reset"]) {
      await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(roleId,at,key).run();
    }
    const otherUser=createCanonicalId<"access_user">();
    await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(otherUser,at,at).run();
    await svc.assignRole(ctx,founder,{userId:otherUser,roleId,scopeType:"CENTER",scopeId:centerId});
    const other:AccessPrincipal={...founder,userId:otherUser,externalSubject:"synthetic-other"};
    const policy="PAP-2025-STUDENT-OPERATIONAL-V1";
    const call=(principal:AccessPrincipal,action:string,body:unknown,environment:Env["APP_ENV"]="staging")=>executeBoAccessAsPrincipal({...env,APP_ENV:environment},{method:"POST",path:"access/founder-manager-policy/"+action,body},principal);
    const request={policy,expectedRevision:0};
    expect((await call(other,"admit",request)).status).toBe(403);
    expect((await call({...founder,externalProvider:"support"},"admit",request)).status).toBe(403);
    expect((await call(founder,"admit",request,"production")).status).toBe(403);
    expect((await call(founder,"admit",{...request,roleId})).status).toBe(400);
    expect((await call(founder,"admit",{...request,policy:"other"})).status).toBe(400);
    expect((await call(founder,"admit",{...request,expectedRevision:1})).status).toBe(400);
    expect((await db.prepare("SELECT COUNT(*) n FROM access_founder_manager_bindings").first<{n:number}>())?.n).toBe(0);
    expect(await call(founder,"admit",request)).toMatchObject({status:201,body:{data:{status:"active",revision:1}}});
    expect((await call(founder,"admit",request)).status).toBe(409);
    expect((await db.prepare("SELECT COUNT(*) n FROM access_role_assignments WHERE user_id=? AND role_id=?").bind(founder.userId,roleId).first<{n:number}>())?.n).toBe(0);
    await expect(svc.authorize(founder,"student.profile.edit",{centerId})).resolves.toBeUndefined();
    await expect(svc.authorize(founder,"student.intake.create_center",{centerId})).resolves.toBeUndefined();
    await expect(svc.authorize(founder,"identity.afterschool_pin.reset",{centerId})).rejects.toMatchObject({httpStatus:403});
    await expect(svc.authorize(other,"student.profile.edit",{centerId:createCanonicalId<"center">()})).rejects.toMatchObject({httpStatus:403});
    expect((await call(other,"revoke",{policy,expectedRevision:1})).status).toBe(403);
    expect(await call(founder,"revoke",{policy,expectedRevision:1})).toMatchObject({status:200,body:{data:{status:"revoked",revision:2}}});
    await expect(svc.authorize(founder,"student.profile.edit",{centerId})).rejects.toMatchObject({httpStatus:403});
    expect((await db.prepare("SELECT action,actor_id,subject_id FROM audit_events WHERE action IN ('ACCESS_FOUNDER_MANAGER_BINDING_ADMITTED','ACCESS_FOUNDER_MANAGER_BINDING_REVOKED') ORDER BY action").all()).results).toEqual([
      {action:"ACCESS_FOUNDER_MANAGER_BINDING_ADMITTED",actor_id:founder.userId,subject_id:founder.userId},
      {action:"ACCESS_FOUNDER_MANAGER_BINDING_REVOKED",actor_id:founder.userId,subject_id:founder.userId},
    ]);
  });
});
