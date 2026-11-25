import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

it("PAP-2373 native identity creation atomically records one empty role, audit and actor-bound replay", async () => {
  const db = env.DB;
  const boot = await ensureFounderBootstrap(db, createRequestContext("development"), "pap2373-create@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  const service = new AccessService(db);
  const founder: AccessPrincipal = {userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap2373-founder",email:boot.normalizedEmail};
  const userId = createCanonicalId<"access_user">();
  const stamp = new Date().toISOString();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId,stamp,stamp).run();
  const ordinary: AccessPrincipal = {userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap2373-ordinary",email:"pap2373-ordinary@pino.invalid"};
  const ctx = (actor:AccessPrincipal, environment="staging"):RequestContext => ({...createRequestContext(environment),actor:{actorType:"user",actorId:actor.userId,subject:actor.externalSubject}});
  const input = {roleKey:"pap2373-empty",displayName:"Empty test role",description:null,permissionKeys:[]};
  const call = (body:unknown,key="create-once") => service.createNativeHoCustomRole(ctx(founder),founder,body,key);
  await expect(service.createNativeHoCustomRole(ctx(ordinary),ordinary,input,"ordinary")).rejects.toMatchObject({httpStatus:403});
  await expect(service.createNativeHoCustomRole(ctx(ordinary),founder,input,"wrong-actor")).rejects.toMatchObject({httpStatus:403});
  await expect(service.createNativeHoCustomRole(ctx(founder,"production"),founder,input,"production")).rejects.toMatchObject({httpStatus:403});
  await expect(service.createNativeHoCustomRole(createRequestContext("staging"),founder,input,"no-actor")).rejects.toMatchObject({httpStatus:403});
  for(const body of [{...input,permissionKeys:["access.role.create"]},{...input,roleType:"system"},{...input,roleKey:"founder"},{...input,roleKey:"Bad Key"},{...input,description:"x".repeat(501)}]){
    await expect(call(body,"invalid")).rejects.toBeDefined();
  }
  await expect(call(input," ")).rejects.toMatchObject({httpStatus:400});
  const ids = await Promise.all([call(input),call(input)]);
  expect(ids[0]).toBe(ids[1]);
  const id=ids[0];
  expect(await call(input)).toBe(id);
  await expect(call({...input,displayName:"Changed"})).rejects.toMatchObject({httpStatus:409});
  await expect(call(input,"different-key")).rejects.toMatchObject({httpStatus:409});
  expect(await service.getRole(founder,id,{})).toMatchObject({id,roleKey:input.roleKey,displayName:input.displayName,description:null,roleType:"custom",status:"active",permissionCount:0,assignmentCount:0,permissionKeys:[]});
  const receipts = await db.prepare("SELECT subject_id,result_json FROM command_receipts WHERE command_scope='access.ho-role.create'").all<{subject_id:string;result_json:string}>();
  expect(receipts.results).toEqual([{subject_id:id,result_json:JSON.stringify({id})}]);
  const audits = await db.prepare("SELECT actor_id FROM audit_events WHERE subject_id=? AND action='ACCESS_ROLE_CREATED'").bind(id).all<{actor_id:string}>();
  expect(audits.results).toEqual([{actor_id:founder.userId}]);
});
