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
 it("accepts governed PNG/WEBM uploads only with World manage permission",async()=>{
   const manager=await principal("world-media-manager",["team.bo.access","pinoria.world.manage"]);
   const allowed=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-core-1",body:{fileName:"base.png",mimeType:"image/png",bytes:new Uint8Array([1,2,3]).buffer}},manager);
   expect(allowed.status).toBe(201);expect((allowed.body as {data:{objectKey:string;mediaType:string}}).data).toMatchObject({mediaType:"PNG"});expect((allowed.body as {data:{objectKey:string}}).data.objectKey).toMatch(/^pinoria\/world\/uploads\/.+\.png$/);
   const reader=await principal("world-media-reader",["team.bo.access","pinoria.world.view"]);expect(await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-core-2",body:{fileName:"base.png",mimeType:"image/png",bytes:new Uint8Array([1]).buffer}},reader)).toMatchObject({status:403});
 });
 it("separates definition manage from destructive delete and instance authority",async()=>{
   const manager=await principal("world-manager",["team.bo.access","pinoria.world.view","pinoria.world.manage"]);const created=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds",body:{key:`transport-${Date.now()}`,displayName:"Transport World",descriptionText:"",worldType:"CORE",thumbnailAssetKey:null,metadata:{}}},manager);expect(created.status).toBe(201);const world=(created.body as {data:{id:string;version:number}}).data;
   expect(await executeBoAccessAsPrincipal(env,{method:"DELETE",path:`pinoria/worlds/${world.id}`,body:{expectedVersion:world.version,force:false}},manager)).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
   const destroyer=await principal("world-destroyer",["team.bo.access","pinoria.world.delete"]);expect((await executeBoAccessAsPrincipal(env,{method:"DELETE",path:`pinoria/worlds/${world.id}`,body:{expectedVersion:world.version,force:false}},destroyer)).status).toBe(200);
   const instanceOnly=await principal("world-instance-only",["team.bo.access","pinoria.world.instance.view"]);expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds/learners"},instanceOnly)).status).toBe(200);expect(await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds"},instanceOnly)).toMatchObject({status:403});
 });
});
async function principal(label:string,permissionKeys:string[]):Promise<AccessPrincipal>{const userId=createCanonicalId<"access_user">(),at=new Date().toISOString();await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at).run();const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${label}-${userId.slice(-6)}`,displayName:label,permissionKeys});await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:label,email:`${label}@pino.invalid`};}
