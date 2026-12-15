import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";

const db=env.DB;let access:AccessService,founder:AccessPrincipal;
beforeAll(async()=>{const boot=await ensureFounderBootstrap(db,createRequestContext("development"),"world-founder@pino.invalid");await ensurePermissionRegistry(db,createRequestContext("development"));access=new AccessService(db);founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"world-founder",email:boot.normalizedEmail};});

describe("Pinoria World BO transport ACL",()=>{
 it("requires explicit World read permission",async()=>{
   const denied=await principal("world-read-denied",["team.bo.access"]);expect(await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds"},denied)).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
   const allowed=await principal("world-read-allowed",["team.bo.access","pinoria.world.view"]);const response=await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds"},allowed);expect(response.status).toBe(200);expect((response.body as {data:{worlds:unknown[]}}).data.worlds).toBeInstanceOf(Array);
 });
 it("rejects non-local-password principals even when they hold World permissions",async()=>{
   const local=await principal("world-provider-boundary",["team.bo.access","pinoria.world.view","pinoria.world.manage"]);
   const nonLocal={...local,externalProvider:"cloudflare_access" as const,externalSubject:`cloudflare:${local.userId}`};
   expect(await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds"},nonLocal)).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
   expect(await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds",body:{key:`blocked-${Date.now()}`,displayName:"Blocked",worldType:"CORE"}},nonLocal)).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
 });
 // PAP-2097 / PAP-8: Founder F3 #34140 retires BO definition writes, including media.
 // Domain/Scene/CAS behavior remains tested by pinoria-world-v1.test.ts.
 // Transport media-positive evidence belongs to future HO FSG5, not an admitted BO writer.
 it("denies BO media and definition commands even for Founder and explicit global writers",async()=>{
   const manager=await principal("world-manager",["team.bo.access","pinoria.world.view","pinoria.world.manage","pinoria.world.delete"]);
   const id=createCanonicalId<"pinoria_world">();
   const routes=[["POST","pinoria/worlds"],["POST","pinoria/worlds/media"],["PATCH","pinoria/worlds/"+id],["DELETE","pinoria/worlds/"+id],["POST","pinoria/worlds/"+id+"/scenes"],["PATCH","pinoria/worlds/scenes/"+id],["DELETE","pinoria/worlds/scenes/"+id],["POST","pinoria/worlds/scenes/"+id+"/layers"],["PATCH","pinoria/worlds/layers/"+id],["DELETE","pinoria/worlds/layers/"+id]] as const;
   for(const actor of [founder,manager])for(const [method,path] of routes)expect(await executeBoAccessAsPrincipal(env,{method,path,body:{key:"blocked-world",displayName:"Blocked",worldType:"CORE"},idempotencyKey:"blocked-world"},actor)).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
   expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds"},manager)).status).toBe(200);
 });
 it("retires legacy GLOBAL instance-only read authority",async()=>{
   const instanceOnly=await principal("world-instance-only",["team.bo.access","pinoria.world.instance.view"]);
   expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds/learners"},instanceOnly)).status).toBe(403);
   expect(await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds"},instanceOnly)).toMatchObject({status:403});
 });
});
async function principal(label:string,permissionKeys:string[]):Promise<AccessPrincipal>{const userId=createCanonicalId<"access_user">(),at=new Date().toISOString();await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at).run();const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${label}-${userId.slice(-6)}`,displayName:label,permissionKeys});await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:label,email:`${label}@pino.invalid`};}
