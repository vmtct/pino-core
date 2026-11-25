import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureStaffFoundationRole } from "../src/modules/access-control/application/staff-foundation-provisioning";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

it("PAP-2385 reserves Staff identity and limits assignment without changing ordinary custom roles",async()=>{
  const db=env.DB,ctx=createRequestContext("development"),service=new AccessService(db);
  const bootstrap=await ensureFounderBootstrap(db,ctx,"pap2385-guards@pino.invalid");
  const founder=await service.validatePrincipal({userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+bootstrap.founderUserId,email:bootstrap.normalizedEmail});
  const nativeCtx={...createRequestContext("staging"),actor:{actorType:"user" as const,actorId:founder.userId,subject:founder.externalSubject}};
  const custom=await service.createRole(ctx,founder,{roleKey:"pap2385-ordinary",displayName:"Ordinary"});
  await expect(service.createRole(ctx,founder,{roleKey:"Staff",displayName:"Collision"})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  await expect(service.createNativeHoCustomRole(nativeCtx,founder,{roleKey:"staff",displayName:"Collision",description:null,permissionKeys:[]},"pap2385-reserved")).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  await expect(service.duplicateRole(ctx,founder,custom,{roleKey:"staff",displayName:"Collision"})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  const {roleId}=await ensureStaffFoundationRole(db,ctx);
  const userId=createCanonicalId<"access_user">(),center=createCanonicalId<"center">(),at=new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at),
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap2385-center','Staff Test Center','Asia/Ho_Chi_Minh','active',?,?)").bind(center,at,at)
  ]);
  await expect(service.assignRole(ctx,founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  await expect(service.assignRole(ctx,founder,{userId,roleId,scopeType:"PATH",scopeId:center})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  await expect(service.assignRole(ctx,founder,{userId,roleId,scopeType:"CENTER",scopeId:createCanonicalId<"center">()})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  const assignment=await service.assignRole(ctx,founder,{userId,roleId,scopeType:"CENTER",scopeId:center});
  expect(await db.prepare("SELECT scope_type,scope_id FROM access_role_assignments WHERE id=?").bind(assignment).first()).toEqual({scope_type:"CENTER",scope_id:center});
  await expect(service.assignRole(ctx,founder,{userId,roleId:custom,scopeType:"GLOBAL",scopeId:null})).resolves.toBeDefined();
  await expect(service.archiveRole(ctx,founder,roleId)).rejects.toMatchObject({code:"ACCESS_PROTECTED_FOUNDER"});
  await db.prepare("DELETE FROM access_role_permissions WHERE role_id=?").bind(roleId).run();
  await expect(service.assignRole(ctx,founder,{userId,roleId,scopeType:"CENTER",scopeId:center})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
},120000);
