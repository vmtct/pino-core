// PAP-2189, PAP-2026 — isolated Workers test database only; not a live provisioner.
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { AccessRepository } from "../src/modules/access-control/infrastructure/d1/access-repository";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import { buildWishQaProvisionPlan, buildWishQaCleanupPlan, WISH_QA_CENTER, WISH_QA_ROLES } from "../ops/pap2189-wish-qa-role-plan";
const db = env.DB;
const ctx = () => createRequestContext("development");
const center = parseCanonicalId<"center">(WISH_QA_CENTER);
const foreign = createCanonicalId<"center">();
const assignmentRows = async () => (await db.prepare("SELECT * FROM access_role_assignments ORDER BY id").all()).results;
it("PAP-2189 preserves original assignments through canonical local role grant, scope, expiry and cleanup", async () => {
  const boot = await ensureFounderBootstrap(db, ctx(), "pap2189-unit@pino.invalid");
  await ensurePermissionRegistry(db,ctx());
  const service = new AccessService(db);
  const repo = new AccessRepository(db);
  const actor = await service.validatePrincipal({userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${boot.founderUserId}`,email:boot.normalizedEmail});
  const users: AccessPrincipal[] = [];
  for (const kind of ["manager","staff"] as const) {
    const userId=createCanonicalId<"access_user">(), stamp=new Date().toISOString();
    await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId,stamp,stamp).run();
    users.push({userId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:`pap2189-${kind}@pino.invalid`});
  }
  const originalRole=await service.createRole(ctx(),actor,{roleKey:"pap2189-unit-original",displayName:"Existing fixture",permissionKeys:["student.profile.view"]});
  const oldIds=await Promise.all(users.map(u=>service.assignRole(ctx(),actor,{userId:u.userId,roleId:originalRole,scopeType:"CENTER",scopeId:foreign})));
  const original=await assignmentRows();
  const start=new Date(Date.now()-1000).toISOString(), end=new Date(Date.now()+600000).toISOString();
  const plan=buildWishQaProvisionPlan({environment:"staging",centerId:center,actorUserId:actor.userId,targets:users.map((u,i)=>({kind:WISH_QA_ROLES[i]!.kind,userId:u.userId,existingAssignmentIds:[oldIds[i]!]})),existingRoles:[],materializedKeys:WISH_QA_ROLES.flatMap(r=>[...r.permissionKeys]),now:start,effectiveUntil:end});
  await expect(service.createRole(ctx(),users[0]!,plan[0]!.create)).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
  const receipts=[];
  for(const p of plan) {
    const roleId=await service.createRole(ctx(),actor,p.create);
    const assignmentId=await service.assignRole(ctx(),actor,{...p.assignment,userId:parseCanonicalId<"access_user">(p.assignment.userId),scopeId:center,roleId});
    receipts.push({kind:p.kind,roleId,assignmentId});
  }
  const [manager,staff]=users;
  for(const k of WISH_QA_ROLES[0].permissionKeys) await expect(service.authorize(manager!,k,{centerId:center})).resolves.toBeUndefined();
  for(const k of WISH_QA_ROLES[1].permissionKeys) await expect(service.authorize(staff!,k,{centerId:center})).resolves.toBeUndefined();
  await expect(service.authorize(manager!,"pinoria.wish_event.invalidate",{centerId:foreign})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
  await expect(service.authorize(staff!,"pinoria.wish_event.invalidate",{centerId:center})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
  await expect(service.authorize(staff!,"pinoria.wish.draw",{centerId:foreign})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
  for(const u of users) {
    const expired=await repo.listEffectiveGrants(u.userId,end);
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({permissionKey:"student.profile.view"});
  }
  const roles=[];
  for(const r of receipts) {
    const role=await db.prepare("SELECT id,role_key roleKey,role_type roleType,status FROM access_roles WHERE id=?").bind(r.roleId).first<{id:string;roleKey:string;roleType:string;status:string}>();
    const keys=await db.prepare("SELECT p.permission_key key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=?").bind(r.roleId).all<{key:string}>();
    if (!role) throw Error("ROLE_NOT_FOUND");
    roles.push({...role,permissionKeys:keys.results.map(x=>x.key)});
  }
  const assignments=(await db.prepare("SELECT id,user_id userId,role_id roleId,scope_type scopeType,scope_id scopeId,status,effective_from effectiveFrom,effective_until effectiveUntil FROM access_role_assignments").all<{id:string;userId:string;roleId:string;scopeType:string;scopeId:string|null;status:string;effectiveFrom:string;effectiveUntil:string|null}>()).results;
  const cleanup=buildWishQaCleanupPlan(plan,receipts,roles,assignments);
  for(const c of cleanup) {
    await service.removeRoleAssignment(ctx(),actor,parseCanonicalId<"access_role_assignment">(c.removeAssignmentId));
    await service.archiveRole(ctx(),actor,parseCanonicalId<"access_role">(c.archiveRoleId));
  }
  expect((await assignmentRows()).filter(x=>original.some(o=>o.id===x.id))).toEqual(original);
  for(const u of users) expect(await repo.listEffectiveGrants(u.userId,new Date().toISOString())).toHaveLength(1);
  const eventTargets=receipts.flatMap(r=>[r.assignmentId,r.roleId]);
  const events=(await db.prepare("SELECT action,subject_id subjectId,actor_id actorId,outcome,environment FROM audit_events WHERE subject_id IN (?,?,?,?) ORDER BY action").bind(...eventTargets).all<{action:string;subjectId:string;actorId:string;outcome:string;environment:string}>()).results;
  expect(events.every(e=>e.actorId===actor.userId && e.outcome==="succeeded" && e.environment==="development")).toBe(true);
  for(const r of receipts) {
    expect(events.filter(e=>e.subjectId===r.roleId).map(e=>e.action).sort()).toEqual(["ACCESS_ROLE_ARCHIVED","ACCESS_ROLE_CREATED"]);
    expect(events.filter(e=>e.subjectId===r.assignmentId).map(e=>e.action).sort()).toEqual(["ACCESS_ROLE_ASSIGNED","ACCESS_ROLE_REMOVED"]);
  }
  expect(events.map(x=>x.action).sort()).toEqual(["ACCESS_ROLE_ARCHIVED","ACCESS_ROLE_ARCHIVED","ACCESS_ROLE_ASSIGNED","ACCESS_ROLE_ASSIGNED","ACCESS_ROLE_CREATED","ACCESS_ROLE_CREATED","ACCESS_ROLE_REMOVED","ACCESS_ROLE_REMOVED"]);
});
