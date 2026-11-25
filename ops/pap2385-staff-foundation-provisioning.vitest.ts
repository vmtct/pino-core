import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureStaffFoundationRole } from "../src/modules/access-control/application/staff-foundation-provisioning";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
const ctx=()=>createRequestContext("development");
const bootstrap=()=>ensureFounderBootstrap(db,ctx(),"pap2385@pino.invalid");
const count=async(table:string)=> (await db.prepare("SELECT count(*) n FROM "+table).first<{n:number}>())?.n;

describe("PAP-2385 isolated Staff foundation provisioning",()=>{
  // The worker pool shares the file's D1 fixture. Reset only this test's
  // synthetic foundation rows; the unnumbered protection candidate is not installed.
  afterEach(async()=>{
    await db.batch([
      db.prepare("DELETE FROM access_role_permissions WHERE role_id IN (SELECT id FROM access_roles WHERE role_key='staff')"),
      db.prepare("DELETE FROM access_roles WHERE role_key='staff'")
    ]);
    expect((await db.prepare("SELECT count(*) n FROM access_roles WHERE role_key='staff'").first<{n:number}>())?.n).toBe(0);
  });
  it("rejects unavailable registry, production and user-bound contexts",async()=>{
    await expect(ensureStaffFoundationRole(db,ctx())).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    await expect(ensureStaffFoundationRole(db,createRequestContext("production"))).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
    await expect(ensureStaffFoundationRole(db,{...ctx(),actor:{actorType:"public_anonymous"}})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
    expect(await count("access_roles")).toBe(0);
  });
  it("atomically creates singleton exact grants and one audit without users or assignments, replay is idempotent",async()=>{
    await bootstrap();
    const users=await count("access_users"),assignments=await count("access_role_assignments");
    const first=await ensureStaffFoundationRole(db,ctx()),second=await ensureStaffFoundationRole(db,ctx());
    expect(first.created).toBe(true);
    expect(second).toEqual({roleId:first.roleId,created:false});
    expect(await count("access_users")).toBe(users);
    expect(await count("access_role_assignments")).toBe(assignments);
    const grants=(await db.prepare("SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key").bind(first.roleId).all<{permission_key:string}>()).results;
    expect(grants.map(x=>x.permission_key)).toEqual(["staff.profile.view_self","staff.schedule.view_self"]);
    expect((await db.prepare("SELECT count(*) n FROM audit_events WHERE action='ACCESS_ROLE_CREATED' AND subject_id=?").bind(first.roleId).first<{n:number}>())?.n).toBe(1);
  });
  it("concurrent provisioning converges to a single identity and audit",async()=>{
    await bootstrap();
    const results=await Promise.all([ensureStaffFoundationRole(db,ctx()),ensureStaffFoundationRole(db,ctx())]);
    expect(new Set(results.map(x=>x.roleId)).size).toBe(1);
    expect(results.filter(x=>x.created)).toHaveLength(1);
    expect((await db.prepare("SELECT count(*) n FROM access_roles WHERE role_key='staff'").first<{n:number}>())?.n).toBe(1);
    expect((await db.prepare("SELECT count(*) n FROM audit_events WHERE action='ACCESS_ROLE_CREATED' AND subject_id=?").bind(results[0].roleId).first<{n:number}>())?.n).toBe(1);
  });
  it("rejects legacy custom collision without conversion or grant",async()=>{
    await bootstrap();
    const id=createCanonicalId<"access_role">(),at=new Date().toISOString();
    await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'staff','Staff','custom','active',?,?)").bind(id,at,at).run();
    await expect(ensureStaffFoundationRole(db,ctx())).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    expect((await db.prepare("SELECT role_type FROM access_roles WHERE id=?").bind(id).first<{role_type:string}>())?.role_type).toBe("custom");
    expect((await db.prepare("SELECT count(*) n FROM access_role_permissions WHERE role_id=?").bind(id).first<{n:number}>())?.n).toBe(0);
  });
});
