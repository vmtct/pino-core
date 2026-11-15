// PAP-2009 local Workerd synthetic binding rehearsal; no staging authority.
import { env } from "cloudflare:test";
import { beforeAll,describe,expect,it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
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
  // Candidate schema only. Numbered migration remains JIT under release coordination.
  await db.prepare(`CREATE TABLE access_founder_manager_bindings (
    founder_user_id TEXT PRIMARY KEY NOT NULL REFERENCES access_users(id),
    manager_role_id TEXT NOT NULL REFERENCES access_roles(id),
    manager_assignment_id TEXT UNIQUE NOT NULL REFERENCES access_role_assignments(id),
    status TEXT NOT NULL CHECK(status IN ('active','revoked')),
    revision INTEGER NOT NULL CHECK(revision>=1)
  )`).run();
  const boot=await ensureFounderBootstrap(db,ctx(),"pap2009-binding@pino.invalid");
  founder=await svc.validatePrincipal({userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:boot.normalizedEmail});
  await center(centerA);await center(centerB);
  roleId=await svc.createRole(ctx(),founder,{roleKey:"synthetic-manager",displayName:"Synthetic Manager",permissionKeys:["team.bo.access",action,"staff.profile.view_self"]});
  otherRoleId=await svc.createRole(ctx(),founder,{roleKey:"other-role",displayName:"Other role",permissionKeys:[action]});
  const at=now();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(otherUser,at,at).run();
  await db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id) VALUES(?,?,?,'GLOBAL',NULL,?,NULL,'active',?,?)").bind(assignmentId,founder.userId,roleId,at,at,founder.userId).run();
});
describe("PAP-2009 guarded D1 binding reader",()=>{
  it("does not infer admission from an existing GLOBAL assignment",async()=>{
    expect(await read()).toEqual([]);
  });
  it("reads only explicitly bound role and active Center scope",async()=>{
    await db.prepare("INSERT INTO access_founder_manager_bindings VALUES(?,?,?,'active',1)").bind(founder.userId,roleId,assignmentId).run();
    const grants=await read();
    expect(grants.map(g=>g.permissionKey)).toEqual([action,action]);
    expect(grants.map(g=>g.scopeId).sort()).toEqual([centerA,centerB].sort());
    expect(grants.every(g=>g.roleId===roleId&&g.scopeType==="CENTER")).toBe(true);
    expect(await read(otherUser)).toEqual([]);
  });
  it("rejects a binding with mismatched role identity",async()=>{
    await db.prepare("UPDATE access_founder_manager_bindings SET manager_role_id=? WHERE founder_user_id=?").bind(otherRoleId,founder.userId).run();
    try {expect(await read()).toEqual([]);} finally {
      await db.prepare("UPDATE access_founder_manager_bindings SET manager_role_id=? WHERE founder_user_id=?").bind(roleId,founder.userId).run();
    }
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
    await db.prepare("UPDATE access_founder_manager_bindings SET status='revoked',revision=revision+1 WHERE founder_user_id=?").bind(founder.userId).run();
    expect(await read()).toEqual([]);
  });
});
