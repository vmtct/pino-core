// PAP-2192: restrictive Core lifecycle contract, isolated local Workers test only.
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

it("PAP-2192 rejects stale, assigned and unauthorized archive; creates an empty role and audits only a successful archive", async () => {
  const db = env.DB;
  const ctx = () => createRequestContext("development");
  const boot = await ensureFounderBootstrap(db, ctx(), "pap2192-contract@pino.invalid");
  await ensurePermissionRegistry(db, ctx());
  const service = new AccessService(db);
  const actor: AccessPrincipal = { userId: boot.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "pap2192-contract", email: boot.normalizedEmail };
  const userId = createCanonicalId<"access_user">();
  const stamp = new Date().toISOString();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId,stamp,stamp).run();
  const ordinary: AccessPrincipal = {userId, staffMemberId:null, externalProvider:"local_password", externalSubject:"pap2192-ordinary", email:"pap2192-ordinary@pino.invalid"};
  const roleId = await service.createRole(ctx(), actor, {roleKey:"pap2192-contract-empty",displayName:"Empty role",permissionKeys:[]});
  const getRole = () => db.prepare("SELECT status, updated_at updatedAt FROM access_roles WHERE id=?").bind(roleId).first<{status:string;updatedAt:string}>();
  const countAudit = async () => Number((await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='ACCESS_ROLE_ARCHIVED'").bind(roleId).first<{n:number}>())?.n);
  const version = (await getRole())!.updatedAt;
  expect(await service.getRole(actor,roleId,{})).toMatchObject({id:roleId,roleKey:"pap2192-contract-empty",displayName:"Empty role",description:null,roleType:"custom",status:"active",updatedAt:version,permissionCount:0,assignmentCount:0,permissionKeys:[]});
  expect(await db.prepare("SELECT role_id FROM access_role_permissions WHERE role_id=?").bind(roleId).all()).toMatchObject({results:[]});
  await expect(service.archiveUnassignedRole(ctx(),ordinary,roleId,version)).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
  await expect(service.archiveUnassignedRole(ctx(),actor,roleId,"2000-01-01T00:00:00.000Z")).rejects.toMatchObject({httpStatus:409});
  const assignmentId = await service.assignRole(ctx(),actor,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
  expect(await service.getRole(actor,roleId,{})).toMatchObject({permissionCount:0,assignmentCount:1,permissionKeys:[]});
  await expect(service.archiveUnassignedRole(ctx(),actor,roleId,version)).rejects.toMatchObject({httpStatus:409});
  expect(await countAudit()).toBe(0);
  expect((await getRole())?.status).toBe("active");
  await service.removeRoleAssignment(ctx(),actor,assignmentId);
  await service.archiveUnassignedRole(ctx(),actor,roleId,version);
  expect((await getRole())?.status).toBe("archived");
  expect(await service.getRole(actor,roleId,{})).toMatchObject({status:"archived",permissionCount:0,assignmentCount:0,permissionKeys:[]});
  expect(await countAudit()).toBe(1);
  await expect(service.archiveUnassignedRole(ctx(),actor,roleId,version)).rejects.toMatchObject({httpStatus:409});
  expect(await countAudit()).toBe(1);
  await expect(service.assignRole(ctx(),actor,{userId,roleId,scopeType:"GLOBAL",scopeId:null})).rejects.toMatchObject({httpStatus:409});
  const racingRole = await service.createRole(ctx(),actor,{roleKey:"pap2192-race",displayName:"Concurrent lifecycle",permissionKeys:[]});
  const racingVersion = (await db.prepare("SELECT updated_at version FROM access_roles WHERE id=?").bind(racingRole).first<{version:string}>())!.version;
  const operations = await Promise.allSettled([
    service.archiveUnassignedRole(ctx(),actor,racingRole,racingVersion),
    service.assignRole(ctx(),actor,{userId,roleId:racingRole,scopeType:"GLOBAL",scopeId:null}),
  ]);
  expect(operations.filter(result=>result.status==="fulfilled")).toHaveLength(1);
  const final = await db.prepare("SELECT r.status, (SELECT COUNT(*) FROM access_role_assignments a WHERE a.role_id=r.id AND a.status='active') assignments FROM access_roles r WHERE r.id=?").bind(racingRole).first<{status:string;assignments:number}>();
  expect(final).toEqual(operations[0]?.status==="fulfilled"?{status:"archived",assignments:0}:{status:"active",assignments:1});
});
