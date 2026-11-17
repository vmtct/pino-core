// PAP-2065 / PLT-ACCESS. Synthetic local D1, exercising the real private BO dispatcher.
import { env } from "cloudflare:test";
import { describe,it,expect } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createCanonicalId,parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

describe("PAP-2065 fixed authenticated Staging control plane",()=>{
  it("expands only the approved four-key ceiling with atomic CAS and denies replay/other actors",async()=>{
    const db=env.DB,svc=new AccessService(db),ctx=createRequestContext("development");
    const boot=await ensureFounderBootstrap(db,ctx,"pap2065-transport@pino.invalid");
    const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-pap2065",email:boot.normalizedEmail};
    const at=new Date().toISOString(),centerId=createCanonicalId<"center">();
    const roleId=parseCanonicalId<"access_role">("01a1813f-8cb2-7d42-98e8-0a6ba576af92");
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap2065-transport','Synthetic','Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,at,at).run();
    await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'pino-center-manager-staging','Synthetic Manager','custom','active',?,?)").bind(roleId,at,at).run();
    for(const key of ["team.bo.access","student.profile.edit","student.intake.create_center","identity.afterschool_pin.reset","custom_attribute.manage","staff.registration.view","staff.registration.review"]) {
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
    const revision2={policy:"PAP-2065-OPERATIONAL-V2-PLT-ATTR-2090",expectedRevision:1};
    const newKeys=["custom_attribute.manage","staff.registration.view"];
    expect((await call(founder,"expand",{policy:"PAP-2065-OPERATIONAL-V2",expectedRevision:1})).status).toBe(400);
    const state=async()=>db.prepare("SELECT status,revision FROM access_founder_manager_bindings WHERE founder_user_id=?").bind(founder.userId).first();
    for(const key of newKeys) await expect(svc.authorize(founder,key,{centerId})).rejects.toMatchObject({httpStatus:403});
    expect((await call(other,"expand",revision2)).status).toBe(403);
    expect((await call({...founder,externalProvider:"support"},"expand",revision2)).status).toBe(403);
    expect((await call(founder,"expand",revision2,"production")).status).toBe(403);
    expect((await call(founder,"expand",{...revision2,permissionKeys:["staff.registration.review"]})).status).toBe(400);
    expect((await call(founder,"expand",{...revision2,expectedRevision:0})).status).toBe(400);
    // Separate future policy implementation is tested on synthetic D1 via the
    // existing service. The live transport remains deferred even with all keys.
    const revisionCtx:RequestContext={...createRequestContext("staging"),actor:{actorType:"user",actorId:founder.userId,subject:founder.externalSubject}};
    const expand=()=>svc.expandFounderManagerOperationalPolicy(revisionCtx,founder,1);
    expect((await call(founder,"expand",revision2)).status).toBe(403);
    expect(await state()).toEqual({status:"active",revision:1});
    const missing=newKeys[0]!;
    await db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id IN (SELECT id FROM access_permissions WHERE permission_key=?)").bind(roleId,missing).run();
    await expect(expand()).rejects.toMatchObject({httpStatus:409});
    expect(await state()).toEqual({status:"active",revision:1});
    await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(roleId,at,missing).run();
    await db.prepare("CREATE TRIGGER pap2065_audit_failure BEFORE INSERT ON audit_events WHEN NEW.action='ACCESS_FOUNDER_MANAGER_BINDING_EXPANDED' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END").run();
    try {
      await expect(expand()).rejects.toThrow();
      expect(await state()).toEqual({status:"active",revision:1});
      expect((await db.prepare("SELECT COUNT(*) n FROM access_founder_manager_binding_permissions WHERE founder_user_id=? AND binding_revision=2").bind(founder.userId).first<{n:number}>())?.n).toBe(0);
    } finally {await db.prepare("DROP TRIGGER pap2065_audit_failure").run();}
    expect(await expand()).toEqual({status:"active",revision:2});
    await expect(expand()).rejects.toMatchObject({httpStatus:409});
    for(const key of [...newKeys,"student.profile.edit","student.intake.create_center"]) {
      await expect(svc.authorize(founder,key,{centerId})).resolves.toBeUndefined();
      await expect(svc.authorize(founder,key,{centerId:createCanonicalId<"center">()})).rejects.toMatchObject({httpStatus:403});
    }
    for(const key of ["staff.registration.review","identity.afterschool_pin.reset"]) await expect(svc.authorize(founder,key,{centerId})).rejects.toMatchObject({httpStatus:403});
    const receipt=await db.prepare("SELECT actor_id,subject_id FROM audit_events WHERE action='ACCESS_FOUNDER_MANAGER_BINDING_EXPANDED'").all();
    expect(receipt.results).toEqual([{actor_id:founder.userId,subject_id:founder.userId}]);
    expect((await db.prepare("SELECT COUNT(*) n FROM access_founder_manager_binding_permissions WHERE founder_user_id=? AND binding_revision=2").bind(founder.userId).first<{n:number}>())?.n).toBe(4);
    expect((await call(founder,"revoke",{policy,expectedRevision:1})).status).toBe(409);
    expect(await call(founder,"revoke",{policy,expectedRevision:2})).toMatchObject({status:200,body:{data:{status:"revoked",revision:3}}});
    await expect(expand()).rejects.toMatchObject({httpStatus:409});
    for(const key of newKeys) await expect(svc.authorize(founder,key,{centerId})).rejects.toMatchObject({httpStatus:403});
  });
});
