// PAP-2009 local Workerd synthetic binding rehearsal; no staging authority.
import { env } from "cloudflare:test";
import { beforeAll,describe,expect,it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { revokeFounderManagerBinding } from "../src/modules/access-control/infrastructure/d1/founder-manager-binding-revoke";
import { admitInitialFounderManagerBinding } from "../src/modules/access-control/infrastructure/d1/founder-manager-binding-admission";
import { readFounderManagerCenterGrants } from "../src/modules/access-control/infrastructure/d1/founder-manager-binding-reader";
import { createCanonicalId,type CanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const db=env.DB,svc=new AccessService(db),ctx=()=>createRequestContext("development");
const centerA=createCanonicalId<"center">(),centerB=createCanonicalId<"center">(),futureCenter=createCanonicalId<"center">();
const assignmentId=createCanonicalId<"access_role_assignment">();
const otherUser=createCanonicalId<"access_user">();
const action="student.profile.edit";
let founder:AccessPrincipal;
let roleId:CanonicalId<"access_role">;
let otherRoleId:CanonicalId<"access_role">;
const now=()=>new Date().toISOString();
async function center(id:CanonicalId<"center">) {
  const at=now();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Synthetic PAP-2009','Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id,"pap2009-"+id.slice(-8),at,at).run();
}
function read(userId=founder.userId) {return readFounderManagerCenterGrants(db,userId,now());}
beforeAll(async()=>{
  // The standard local migration runner now creates the empty policy tables.
  const boot=await ensureFounderBootstrap(db,ctx(),"pap2009-binding@pino.invalid");
  founder=await svc.validatePrincipal({userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:boot.normalizedEmail});
  await center(centerA);await center(centerB);
  roleId=await svc.createRole(ctx(),founder,{roleKey:"synthetic-manager",displayName:"Synthetic Manager",permissionKeys:["team.bo.access",action,"staff.profile.view_self","identity.afterschool_pin.reset"]});
  otherRoleId=await svc.createRole(ctx(),founder,{roleKey:"other-role",displayName:"Other role",permissionKeys:[action]});
  const at=now();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(otherUser,at,at).run();
  await db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id) VALUES(?,?,?,'GLOBAL',NULL,?,NULL,'active',?,?)").bind(assignmentId,founder.userId,roleId,at,at,founder.userId).run();
});
describe("PAP-2009 guarded D1 binding reader",()=>{
  it("does not infer admission from an existing GLOBAL assignment",async()=>{
    expect(await read()).toEqual([]);
    await expect(svc.authorize(founder,action,{centerId:centerA})).rejects.toMatchObject({httpStatus:403});
    await db.prepare("DELETE FROM access_role_assignments WHERE id=?").bind(assignmentId).run();
  });
  it("reads only explicitly bound role and active Center scope",async()=>{
    const context={...ctx(),actor:{actorType:"user" as const,actorId:founder.userId,subject:founder.externalSubject}};
    const policy={founderUserId:founder.userId,managerRoleId:roleId,permissionKeys:[action],expectedRevision:0 as const};
    await expect(admitInitialFounderManagerBinding(db,{...context,environment:"production"},founder,policy)).rejects.toMatchObject({httpStatus:403});
    await expect(admitInitialFounderManagerBinding(db,context,founder,{...policy,permissionKeys:["identity.afterschool_pin.reset"]})).rejects.toMatchObject({httpStatus:400});
    await expect(admitInitialFounderManagerBinding(db,context,founder,{...policy,permissionKeys:[action,"student.intake.create_center"]})).rejects.toMatchObject({httpStatus:409});
    expect(await read()).toEqual([]);
    await db.prepare("CREATE TRIGGER pap2025_admit_audit_failure BEFORE INSERT ON audit_events WHEN NEW.action='ACCESS_FOUNDER_MANAGER_BINDING_ADMITTED' BEGIN SELECT RAISE(ABORT,'synthetic admission audit failure'); END").run();
    try {
      await expect(admitInitialFounderManagerBinding(db,context,founder,policy)).rejects.toThrow();
      expect(await read()).toEqual([]);
    } finally {await db.prepare("DROP TRIGGER pap2025_admit_audit_failure").run();}
    expect(await admitInitialFounderManagerBinding(db,context,founder,policy)).toEqual({status:"active",revision:1});
    await expect(admitInitialFounderManagerBinding(db,context,founder,policy)).rejects.toMatchObject({httpStatus:409});
    const admitted=await db.prepare("SELECT actor_id,subject_id FROM audit_events WHERE action='ACCESS_FOUNDER_MANAGER_BINDING_ADMITTED' AND subject_id=?").bind(founder.userId).all();
    expect(admitted.results).toEqual([{actor_id:founder.userId,subject_id:founder.userId}]);
    const grants=await read();
    expect(grants.map(g=>g.permissionKey)).toEqual([action,action]);
    expect(grants.map(g=>g.scopeId).sort()).toEqual([centerA,centerB].sort());
    expect(grants.every(g=>g.roleId===roleId&&g.scopeType==="CENTER")).toBe(true);
    expect(await read(otherUser)).toEqual([]);
    await expect(svc.authorize(founder,action,{centerId:centerA})).resolves.toBeUndefined();
    await expect(svc.authorize(founder,action,{centerId:centerB})).resolves.toBeUndefined();
    const unknownCenter=createCanonicalId<"center">();
    await expect(svc.authorize(founder,action,{centerId:unknownCenter})).rejects.toMatchObject({httpStatus:403});
    await expect(svc.authorize(founder,"identity.afterschool_pin.reset",{centerId:centerA})).rejects.toMatchObject({httpStatus:403});
    expect(await svc.evaluateAnyFeatureResources(founder,"BO",[action],[{centerId:centerA},{centerId:centerB},{centerId:unknownCenter},{}])).toEqual([true,true,false,false]);
    const scope=await svc.getAuthorizedCenterScope(founder,action);
    expect(scope.global).toBe(false);
    expect(scope.centerIds.sort()).toEqual([centerA,centerB].sort());
  });
  it("rejects a binding with mismatched role identity",async()=>{
    await db.prepare("UPDATE access_founder_manager_bindings SET manager_role_id=? WHERE founder_user_id=?").bind(otherRoleId,founder.userId).run();
    try {expect(await read()).toEqual([]);} finally {
      await db.prepare("UPDATE access_founder_manager_bindings SET manager_role_id=? WHERE founder_user_id=?").bind(roleId,founder.userId).run();
    }
  });
  it("denies inactive role or Center and never expands to a newly added unadmitted permission",async()=>{
    await db.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(centerB).run();
    try {
      expect((await read()).map(g=>g.scopeId)).toEqual([centerA]);
      await expect(svc.authorize(founder,action,{centerId:centerB})).rejects.toMatchObject({httpStatus:403});
    } finally {await db.prepare("UPDATE centers SET status='active' WHERE id=?").bind(centerB).run();}
    await db.prepare("UPDATE access_roles SET status='archived',archived_at=? WHERE id=?").bind(now(),roleId).run();
    try {expect(await read()).toEqual([]);}
    finally {await db.prepare("UPDATE access_roles SET status='active',archived_at=NULL WHERE id=?").bind(roleId).run();}
    await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key='student.intake.create_center'").bind(roleId,now()).run();
    try {
      expect((await read()).every(g=>g.permissionKey===action)).toBe(true);
      await expect(svc.authorize(founder,"student.intake.create_center",{centerId:centerA})).rejects.toMatchObject({httpStatus:403});
      expect((await db.prepare("SELECT COUNT(*) n FROM access_role_assignments WHERE user_id=? AND role_id=?").bind(founder.userId,roleId).first<{n:number}>())?.n).toBe(0);
    } finally {await db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id IN (SELECT id FROM access_permissions WHERE permission_key='student.intake.create_center')").bind(roleId).run();}
  });
  it("includes newly active Centers without precomputed assignments",async()=>{
    await center(futureCenter);
    expect((await read()).map(g=>g.scopeId)).toEqual(expect.arrayContaining([futureCenter]));
  });
  it("fails closed after role permission removal or binding revocation",async()=>{
    await db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id IN (SELECT id FROM access_permissions WHERE permission_key=?)").bind(roleId,action).run();
    expect(await read()).toEqual([]);
    await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(roleId,now(),action).run();
    expect(await read()).toHaveLength(3);
    const context={...ctx(),actor:{actorType:"user" as const,actorId:founder.userId,subject:founder.externalSubject}};
    const auditCount=async()=>Number((await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='ACCESS_FOUNDER_MANAGER_BINDING_REVOKED' AND subject_id=?").bind(founder.userId).first<{n:number}>())?.n ?? 0);
    const before=await auditCount();
    await expect(revokeFounderManagerBinding(db,context,founder,2)).rejects.toMatchObject({httpStatus:409});
    await expect(revokeFounderManagerBinding(db,context,{...founder,externalProvider:"support"},1)).rejects.toMatchObject({httpStatus:403});
    const other={...founder,userId:otherUser};
    await expect(revokeFounderManagerBinding(db,{...context,actor:{...context.actor,actorId:otherUser}},other,1)).rejects.toMatchObject({httpStatus:403});
    expect(await auditCount()).toBe(before);
    expect(await read()).toHaveLength(3);
    await db.prepare("CREATE TRIGGER pap2025_revoke_audit_failure BEFORE INSERT ON audit_events WHEN NEW.action='ACCESS_FOUNDER_MANAGER_BINDING_REVOKED' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END").run();
    try {
      await expect(revokeFounderManagerBinding(db,context,founder,1)).rejects.toThrow();
      expect(await read()).toHaveLength(3);
      expect(await auditCount()).toBe(before);
    } finally { await db.prepare("DROP TRIGGER pap2025_revoke_audit_failure").run(); }
    expect(await revokeFounderManagerBinding(db,context,founder,1)).toEqual({revision:2,status:"revoked"});
    expect(await read()).toEqual([]);
    expect(await auditCount()).toBe(before+1);
    await expect(svc.authorize(founder,action,{centerId:centerA})).rejects.toMatchObject({httpStatus:403});
    const receipt=await db.prepare("SELECT actor_id,subject_id FROM audit_events WHERE action='ACCESS_FOUNDER_MANAGER_BINDING_REVOKED' AND subject_id=?").bind(founder.userId).first();
    expect(receipt).toEqual({actor_id:founder.userId,subject_id:founder.userId});
    await expect(revokeFounderManagerBinding(db,context,founder,1)).rejects.toMatchObject({httpStatus:409});
    expect(await auditCount()).toBe(before+1);
  });
});
