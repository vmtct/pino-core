import { applyD1Migrations, env } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureStaffFoundationRole } from "../src/modules/access-control/application/staff-foundation-provisioning";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

it("PAP-2385 populated predecessor and fresh installation: canonical seed, protection and unrelated rows preserved",async()=>{
  const e=env as Cloudflare.Env & {TEST_MIGRATIONS:D1Migration[];STAFF_FOUNDATION_DRAFT:D1Migration;MIGRATION_REHEARSAL_DB:D1Database};
  const ctx=createRequestContext("development"),db=e.DB,at=new Date().toISOString();
  const boot=await ensureFounderBootstrap(db,ctx,"pap2385-rehearsal@pino.invalid");
  const access=new AccessService(db),founder=await access.validatePrincipal({userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail});
  const custom=await access.createRole(ctx,founder,{roleKey:"pap2385-existing",displayName:"Existing",permissionKeys:["student.profile.view"]});
  const user=createCanonicalId<"access_user">(),center=createCanonicalId<"center">();
  await db.batch([
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(user,at,at),
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap2385-rehearsal','QA','Asia/Ho_Chi_Minh','active',?,?)").bind(center,at,at)
  ]);
  await access.assignRole(ctx,founder,{userId:user,roleId:custom,scopeType:"GLOBAL",scopeId:null});
  const snapshot=async()=>({
    roles:(await db.prepare("SELECT * FROM access_roles WHERE role_key<>'staff' ORDER BY id").all()).results,
    grants:(await db.prepare("SELECT rp.* FROM access_role_permissions rp JOIN access_roles r ON r.id=rp.role_id WHERE r.role_key<>'staff' ORDER BY rp.role_id,rp.permission_id").all()).results,
    assignments:(await db.prepare("SELECT * FROM access_role_assignments ORDER BY id").all()).results,
    users:(await db.prepare("SELECT * FROM access_users ORDER BY id").all()).results
  });
  // Historical metadata is not authoritative. Simulate an older persisted snapshot
  // while keeping the canonical identity and current source definition unchanged.
  await db.prepare("UPDATE access_permissions SET surface_applicability='BOTH',allowed_scopes_json='[\"GLOBAL\"]',contextual_policy=NULL WHERE permission_key='staff.schedule.view_self'").run();
  const historical=await db.prepare("SELECT * FROM access_permissions WHERE permission_key='staff.schedule.view_self'").first();
  const before=await snapshot();
  await applyD1Migrations(db,[e.STAFF_FOUNDATION_DRAFT]);
  expect(await snapshot()).toEqual(before);
  const seeded=await ensureStaffFoundationRole(db,ctx);
  expect(seeded.created).toBe(true);
  expect(await ensureStaffFoundationRole(db,ctx)).toEqual({roleId:seeded.roleId,created:false});
  expect(await snapshot()).toEqual(before);
  expect(await db.prepare("SELECT * FROM access_permissions WHERE permission_key='staff.schedule.view_self'").first()).toEqual(historical);
  const id=seeded.roleId;
  await expect(db.prepare("UPDATE access_roles SET status='archived' WHERE id=?").bind(id).run()).rejects.toThrow("STAFF_FOUNDATION_IMMUTABLE");
  await expect(db.prepare("DELETE FROM access_roles WHERE id=?").bind(id).run()).rejects.toThrow("STAFF_FOUNDATION_IMMUTABLE");
  await expect(db.prepare("INSERT OR REPLACE INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'replacement','Replacement','custom','active',?,?)").bind(id,at,at).run()).rejects.toThrow("STAFF_FOUNDATION_RESERVED");
  await expect(db.prepare("DELETE FROM access_role_permissions WHERE role_id=?").bind(id).run()).rejects.toThrow("STAFF_FOUNDATION_GRANTS");
  await expect(db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key='student.profile.view'").bind(id,at).run()).rejects.toThrow("STAFF_FOUNDATION_GRANTS");
  const direct=createCanonicalId<"access_role_assignment">();
  await expect(db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'GLOBAL',NULL,?,'active',?)").bind(direct,user,id,at,at).run()).rejects.toThrow("STAFF_FOUNDATION_CENTER_SCOPE");
  const assigned=await access.assignRole(ctx,founder,{userId:user,roleId:id,scopeType:"CENTER",scopeId:center});
  await access.removeRoleAssignment(ctx,founder,assigned);
  await expect(db.prepare("UPDATE access_role_assignments SET status='active' WHERE id=?").bind(assigned).run()).rejects.toThrow("STAFF_FOUNDATION_CENTER_SCOPE");
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
  const fresh=e.MIGRATION_REHEARSAL_DB;
  await applyD1Migrations(fresh,e.TEST_MIGRATIONS);
  await applyD1Migrations(fresh,[e.STAFF_FOUNDATION_DRAFT]);
  await expect(ensureStaffFoundationRole(fresh,ctx)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  await ensureFounderBootstrap(fresh,ctx,"pap2385-fresh@pino.invalid");
  expect((await ensureStaffFoundationRole(fresh,ctx)).created).toBe(true);
  expect((await fresh.prepare("SELECT count(*) n FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id WHERE r.role_key='staff'").first<{n:number}>())?.n).toBe(0);
  expect((await fresh.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120000);
