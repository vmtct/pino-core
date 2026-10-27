import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { provisionPap1020StagingFixtures } from "../src/app/pap1020-staging-fixture-provisioning";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const db=env.DB;
const context=createRequestContext("staging");
const at=new Date().toISOString();
const actorId=createCanonicalId<"access_user">();
const principal:AccessPrincipal={userId:actorId,staffMemberId:null,email:"pap1020-fixture-authority@pino.invalid",externalProvider:"local_password",externalSubject:"pap1020-test"};

async function founder(){
  await ensurePermissionRegistry(db,context);
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actorId,at,at).run();
  let role=await db.prepare("SELECT id FROM access_roles WHERE role_key='founder'").first<{id:string}>();
  if(!role){
    const rid=createCanonicalId<"access_role">();
    await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'founder','Founder','system','active',?,?)").bind(rid,at,at).run();
    role={id:rid};
  }
  for(const key of ["team.bo.access","staff.record.create","access.user.manage","access.role.assign"]){
    const perm=await db.prepare("SELECT id FROM access_permissions WHERE permission_key=?").bind(key).first<{id:string}>();
    expect(perm).not.toBeNull();
    await db.prepare("INSERT OR IGNORE INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").bind(role.id,perm!.id,at).run();
  }
  await db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'GLOBAL',NULL,?,'active',?)").bind(createCanonicalId<"access_role_assignment">(),actorId,role.id,at,at).run();
  for(const key of ["can-tho","staging-delivery-syllabus"]){
    const existing=await db.prepare("SELECT id FROM centers WHERE center_key=?").bind(key).first();
    if(!existing)await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(createCanonicalId<"center">(),key,"PAP1020 "+key,at,at).run();
  }
}
describe("PAP-1020 staging-only audited Center read fixtures",()=>{
  it("rejects Production before any DB write",async()=>{
    const production={...env,APP_ENV:"production"} as Env;
    await expect(provisionPap1020StagingFixtures(production,context,principal,"not-a-valid-password")).rejects.toThrow(/not available outside Staging/);
    const row=await db.prepare("SELECT COUNT(*) AS n FROM access_roles WHERE role_key='pap1020-center-e2e-readonly'").first<{n:number}>();
    expect(row?.n).toBe(0);
  });
  it("creates exactly two Center-only roles with password credentials without input documents",async()=>{
    await founder();
    const staging={...env,APP_ENV:"staging",STAFF_PASSWORD_PEPPER:"a-fake-isolated-test-pepper-with-long-entropy-123456"} as Env;
    const result=await provisionPap1020StagingFixtures(staging,context,principal,"fixture-test-password-only");
    expect(result.status).toBe("CREATED");
    expect(result.actors).toHaveLength(2);
    const rows=await db.prepare(`SELECT c.login_identifier,a.scope_type,cent.center_key,p.permission_key
      FROM access_staff_password_credentials c
      JOIN access_role_assignments a ON a.user_id=c.user_id
      JOIN centers cent ON cent.id=a.scope_id
      JOIN access_role_permissions rp ON rp.role_id=a.role_id
      JOIN access_permissions p ON p.id=rp.permission_id
      WHERE c.login_identifier LIKE 'pap1020-manager-%@pino.invalid'
      ORDER BY c.login_identifier,p.permission_key`).all<{login_identifier:string;scope_type:string;center_key:string;permission_key:string}>();
    expect(rows.results).toHaveLength(6);
    for(const actor of result.actors)expect(rows.results.filter(r=>r.login_identifier===actor.email)).toEqual(expect.arrayContaining([
      {login_identifier:actor.email,scope_type:"CENTER",center_key:actor.centerKey,permission_key:"student.profile.view"},
      {login_identifier:actor.email,scope_type:"CENTER",center_key:actor.centerKey,permission_key:"membership.subscription.view"},
      {login_identifier:actor.email,scope_type:"CENTER",center_key:actor.centerKey,permission_key:"team.bo.access"},
    ]));
    await expect(provisionPap1020StagingFixtures(staging,context,principal,"fixture-test-password-only")).rejects.toThrow(/role already exists/);
  });
});
