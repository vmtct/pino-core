import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { prepareNewStaffPasswordCredential, prepareStaffPasswordMaterial, StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { IapApplicationAdmission, IAP_STAGING_ORIGIN as origin } from "../src/modules/access-control/application/iap-application-admission";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB, context=createRequestContext("development");
const pepper="local-synthetic-iap-contract-pepper-not-a-real-secret";
const email="iap-founder@pino.invalid",password="local-synthetic-founder-password";
describe("PAP-2826 Core IAP application admission against isolated D1",()=>{
  it("reuses canonical identity and role; rejects BO entitlement; status does not touch session and logout revokes",async()=>{
    const boot=await ensureFounderLocalPasswordBootstrap(db,context,email,password,pepper);
    await ensurePermissionRegistry(db,context);
    const core=new StaffPasswordService(db,pepper), access=new AccessService(db);
    const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
    const app=new IapApplicationAdmission("staging",core,access,key);
    const login=await app.login(origin,{email:boot.normalizedEmail,password});
    expect(login.userId).toBe(boot.founderUserId);
    const row=()=>db.prepare("SELECT version,last_used_at,revoked_at FROM access_staff_sessions WHERE user_id=? ORDER BY issued_at DESC LIMIT 1").bind(boot.founderUserId).first<{version:number,last_used_at:string,revoked_at:string|null}>();
    const before=await row();expect(before?.version).toBe(1);
    await expect(app.status(origin,login.session)).resolves.toMatchObject({userId:boot.founderUserId,email:boot.normalizedEmail});
    expect(await row()).toEqual(before);
    const managerEmail="iap-manager@pino.invalid",managerPassword="local-synthetic-manager-password",managerId=createCanonicalId<"access_user">();
    const at=new Date().toISOString();
    await db.batch([db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(managerId,at,at),
      prepareNewStaffPasswordCredential(db,managerId,await prepareStaffPasswordMaterial(managerEmail,managerPassword,pepper),at)]);
    const founderPrincipal=(await core.login(context,{loginIdentifier:boot.normalizedEmail,password})).principal;
    const role=await access.createRole(context,founderPrincipal,{roleKey:"iap-test-bo-manager",displayName:"IAP synthetic BO manager",permissionKeys:["team.bo.access"]});
    await access.assignRole(context,founderPrincipal,{userId:managerId,roleId:role,scopeType:"GLOBAL",scopeId:null});
    const managerLogin=await core.login(context,{loginIdentifier:managerEmail,password:managerPassword});
    await expect(access.authorizeSurface(managerLogin.principal,"BO",{})).resolves.toBeUndefined();
    await expect(app.login(origin,{email:managerEmail,password:managerPassword})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
    const active=await db.prepare("SELECT COUNT(*) count FROM access_staff_sessions WHERE user_id=? AND revoked_at IS NULL").bind(managerId).first<{count:number}>();
    expect(active?.count).toBe(1);
    await expect(app.status(origin,managerLogin.token)).rejects.toMatchObject({code:"ACCESS_STAFF_PASSWORD_SESSION_INVALID"});
    await expect(app.logout(origin,login.session)).resolves.toEqual({revoked:true});
    await expect(app.status(origin,login.session)).rejects.toMatchObject({code:"ACCESS_STAFF_PASSWORD_SESSION_INVALID"});
    await expect(core.status(managerLogin.token)).resolves.toMatchObject({principal:{userId:managerId}});
    await expect(core.revoke(managerLogin.token)).resolves.toBeUndefined();
    const count=await db.prepare("SELECT COUNT(*) count FROM audit_events WHERE action='ACCESS_STAFF_PASSWORD_LOGIN_SUCCEEDED' AND subject_id=?").bind(boot.founderUserId).first<{count:number}>();
    expect(count?.count).toBeGreaterThanOrEqual(2);
  });
});
