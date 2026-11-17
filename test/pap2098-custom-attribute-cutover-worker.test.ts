import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
// PAP-2098 / PLT-ATTR. Synthetic isolated local Worker D1 only.
import { env } from "cloudflare:test";
import { it, expect } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { previewCutover, executeAdmittedCutoverCandidate } from "../ops/pap2098-custom-attribute-cutover-executor";
const old=["identity.parent_custom_attribute.manage","student.custom_attribute.manage"];
const shared="custom_attribute.manage";
it("actual local Worker D1: Founder-only exact digest, atomic rollback, readback and no Rev2 expansion",async()=>{
 const db=env.DB, svc=new AccessService(db);
 const boot=await ensureFounderBootstrap(db,createRequestContext("development"),"pap2098-local@pino.invalid");
 const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-pap2098",email:boot.normalizedEmail};
 const ctx=(actor:AccessPrincipal):RequestContext=>({...createRequestContext("staging"),actor:{actorType:"user",actorId:actor.userId,subject:actor.externalSubject}});
 const role=parseCanonicalId<"access_role">("01a1813f-8cb2-7d42-98e8-0a6ba576af92");
 const managerId=createCanonicalId<"access_user">(),center=createCanonicalId<"center">();
 const manager:AccessPrincipal={...founder,userId:managerId,externalSubject:"synthetic-manager"};
 const at="2020-01-01T00:00:00.000Z";
 // Restore predecessor identities in this isolated synthetic database only.
 // Bootstrap initializes current source catalog but does not create registry revision rows.
 await db.prepare("DELETE FROM access_permissions WHERE permission_key=?").bind(shared).run();
 const def=PERMISSION_REGISTRY.find(p=>p.key===shared)!;
 for(const [i,key] of old.entries()){
  await db.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
   .bind(createCanonicalId(),key,i===0?"identity":"student",def.displayLabel,def.description,"mutation","BO",'["CENTER"]',null,at,at).run();
 }
 await db.batch([
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES (?,'can-tho','Synthetic QA','Asia/Ho_Chi_Minh','active',?,?)").bind(center,at,at),
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES (?,'active',?,?)").bind(managerId,at,at),
  db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES (?,'pino-center-manager-staging','Synthetic Manager','custom','active',?,?)").bind(role,at,at),
 ]);
 for(const key of [...old,"team.bo.access","student.profile.view","membership.subscription.view","identity.parent_directory.view","student.profile.edit","student.intake.create_center","staff.registration.view"]){
   await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(role,at,key).run();
 }
 await svc.assignRole(ctx(founder),founder,{userId:managerId,roleId:role,scopeType:"CENTER",scopeId:center});
 await svc.admitFounderManagerStudentPolicy(ctx(founder),founder,0);
 const count=async(sql:string)=>(await db.prepare(sql).first<{n:number}>())?.n;
 const auditBefore=await count("SELECT COUNT(*) n FROM audit_events");
 const preview=await previewCutover(db,ctx(founder),founder);
 const call=(principal:AccessPrincipal,action:string,method:string,body?:unknown,environment:Env["APP_ENV"]="staging")=>executeBoAccessAsPrincipal({...env,APP_ENV:environment},{method,path:"access/custom-attribute-cutover/"+action,...(body===undefined?{}:{body})},principal);
 expect(await call(founder,"preview","GET")).toMatchObject({status:200,body:{data:{digest:preview.digest}}});
 expect((await call(manager,"preview","GET")).status).toBe(403);
 expect((await call({...founder,externalProvider:"support"},"preview","GET")).status).toBe(403);
 expect((await call(founder,"preview","GET",undefined,"production")).status).toBe(403);
 const exact={policy:"PAP-2098-ONE-SHOT-STAGING-CUSTOM-ATTRIBUTE" as const,digest:preview.digest};
 const admission={...exact,founderUserId:founder.userId,approvalReceipt:"PAP-2098#1",approvedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60_000).toISOString()};
 expect((await call(founder,"execute","POST",exact)).status).toBe(403);
 expect((await call(manager,"execute","POST",exact)).status).toBe(403);
 expect((await call(founder,"execute","POST",exact,"production")).status).toBe(403);
 expect((await call(founder,"execute","POST",{...exact,approvalReceipt:"PAP-2098#1"})).status).toBe(400);
 expect(await count("SELECT COUNT(*) n FROM audit_events")).toBe(auditBefore);
 expect((await previewCutover(db,ctx(founder),founder)).digest).toBe(preview.digest);
 await expect(previewCutover(db,ctx(manager),manager)).rejects.toMatchObject({httpStatus:403});
 await expect(executeAdmittedCutoverCandidate(db,ctx(founder),founder,"0".repeat(64),admission)).rejects.toThrow("ADMITTED_DIGEST_DRIFT");
 expect(await count("SELECT COUNT(*) n FROM audit_events")).toBe(auditBefore);
 await db.prepare("CREATE TRIGGER pap2098_test_audit_fail BEFORE INSERT ON audit_events WHEN NEW.action='ACCESS_ROLE_UPDATED' BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END").run();
 try{
  await expect(executeAdmittedCutoverCandidate(db,ctx(founder),founder,preview.digest,admission)).rejects.toThrow();
  expect((await previewCutover(db,ctx(founder),founder)).digest).toBe(preview.digest);
  expect(await count("SELECT COUNT(*) n FROM audit_events")).toBe(auditBefore);
 }finally{await db.prepare("DROP TRIGGER pap2098_test_audit_fail").run();}
 const sourceSha="a".repeat(40),versionTag="pap2098-cutover-"+sourceSha.slice(0,12)+"-1";
 const activeEnv={...env,APP_ENV:"staging" as const,CF_VERSION_METADATA:{id:"synthetic-version",timestamp:new Date().toISOString(),tag:versionTag},PAP2098_STAGING_CUTOVER_ADMISSION:JSON.stringify({...admission,sourceSha,versionTag})};
 const execute=(principal:AccessPrincipal,override:Partial<typeof activeEnv>={},body:unknown=exact)=>executeBoAccessAsPrincipal({...activeEnv,...override},{method:"POST",path:"access/custom-attribute-cutover/execute",body},principal);
 expect((await execute(manager)).status).toBe(403);
 expect((await execute(founder,{CF_VERSION_METADATA:{id:"synthetic-version",timestamp:new Date().toISOString(),tag:"wrong"}})).status).toBe(403);
 expect((await execute(founder,{}, {...exact,digest:"0".repeat(64)})).status).toBe(403);
 expect((await execute(founder,{PAP2098_STAGING_CUTOVER_ADMISSION:JSON.stringify({...admission,sourceSha,versionTag,approvedAt:new Date(Date.now()-120000).toISOString(),expiresAt:new Date(Date.now()-60000).toISOString()})})).status).toBe(403);
 expect(await count("SELECT COUNT(*) n FROM audit_events")).toBe(auditBefore);
 const response=await execute(founder);
 expect(response.status).toBe(200);
 const result=(response.body as {data:unknown}).data;
 expect(result).toMatchObject({outcome:"PASS",founderRevision:1,roleId:role,digest:preview.digest,approvalReceipt:admission.approvalReceipt});
 expect(await count("SELECT COUNT(*) n FROM audit_events")).toBe(Number(auditBefore)+2);
 await expect(svc.authorize(manager,shared,{centerId:center})).resolves.toBeUndefined();
 await expect(svc.authorize(manager,shared,{centerId:createCanonicalId<"center">()})).rejects.toMatchObject({httpStatus:403});
 await expect(svc.authorize(founder,shared,{centerId:center})).rejects.toMatchObject({httpStatus:403});
 await expect(executeAdmittedCutoverCandidate(db,ctx(founder),founder,preview.digest,admission)).rejects.toThrow("IDENTITY_ALREADY_PRESENT_RECONCILE");
 const deferred=await executeBoAccessAsPrincipal(activeEnv,{method:"POST",path:"access/founder-manager-policy/expand",body:{policy:"PAP-2065-OPERATIONAL-V2-PLT-ATTR-2090",expectedRevision:1}},founder);
 expect(deferred.status).toBe(403);
 expect(await count("SELECT COUNT(*) n FROM access_founder_manager_binding_permissions WHERE binding_revision=2")).toBe(0);
});
