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
 it("accepts governed PNG/WEBM uploads only with World manage permission",async()=>{
   const manager=await principal("world-media-manager",["team.bo.access","pinoria.world.manage"]);
   const allowed=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-core-1",body:{fileName:"base.png",mimeType:"image/png",bytes:validPng()}},manager);
   expect(allowed.status).toBe(201);expect((allowed.body as {data:{objectKey:string;mediaType:string}}).data).toMatchObject({mediaType:"PNG"});expect((allowed.body as {data:{objectKey:string}}).data.objectKey).toMatch(/^pinoria\/world\/uploads\/.+\.png$/);
   const replay=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-core-1",body:{fileName:"base.png",mimeType:"image/png",bytes:validPng()}},manager);expect(replay).toMatchObject({status:201,body:{data:{objectKey:(allowed.body as {data:{objectKey:string}}).data.objectKey}}});
   expect(await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-core-1",body:{fileName:"changed.png",mimeType:"image/png",bytes:validPng()}},manager)).toMatchObject({status:409,body:{error:{code:"PLATFORM_CONFLICT"}}});
   const webm=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-core-webm",body:{fileName:"idle.webm",mimeType:"video/webm",bytes:validWebm()}},manager);expect(webm.status).toBe(201);expect((webm.body as {data:{mediaType:string}}).data.mediaType).toBe("WEBM");
   expect(await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-fake-png",body:{fileName:"fake.png",mimeType:"image/png",bytes:new Uint8Array([1,2,3]).buffer}},manager)).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});
   expect(await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-fake-webm",body:{fileName:"fake.webm",mimeType:"video/webm",bytes:new Uint8Array([0x1a,0x45,0xdf,0xa3,1,2,3,4,5,6,7,8]).buffer}},manager)).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});
   const reader=await principal("world-media-reader",["team.bo.access","pinoria.world.view"]);expect(await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"world-media-core-2",body:{fileName:"base.png",mimeType:"image/png",bytes:new Uint8Array([1]).buffer}},reader)).toMatchObject({status:403});
 });
 it("rejects Scene base references that are not validated World PNG uploads",async()=>{
   const manager=await principal("world-scene-base-manager",["team.bo.access","pinoria.world.view","pinoria.world.manage"]);
   const created=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds",body:{key:`base-world-${Date.now()}`,displayName:"Base World",descriptionText:"",worldType:"CORE",thumbnailAssetKey:null,metadata:{}}},manager);const world=(created.body as {data:{id:string;version:number}}).data;
   const missing=`pinoria/world/uploads/${"a".repeat(64)}.png`;
   expect(await executeBoAccessAsPrincipal(env,{method:"POST",path:`pinoria/worlds/${world.id}/scenes`,body:{expectedWorldVersion:world.version,key:"bad-base",displayName:"Bad Base",canvasWidth:1920,canvasHeight:1080,baseAssetKey:missing,metadata:{}}},manager)).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});
 });
 it("allows progressive definition creation and sparse World/Scene PATCH without weakening base media validation",async()=>{
   const manager=await principal("world-progressive-manager",["team.bo.access","pinoria.world.view","pinoria.world.manage"]);
   const created=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds",body:{key:`progressive-transport-${Date.now()}`,worldType:"CORE"}},manager);
   expect(created.status).toBe(201);const world=(created.body as {data:{id:string;displayName:string;version:number}}).data;expect(world.displayName).toBe("");
   const worldPatch=await executeBoAccessAsPrincipal(env,{method:"PATCH",path:`pinoria/worlds/${world.id}`,body:{expectedVersion:world.version,descriptionText:"Later metadata"}},manager);
   expect(worldPatch).toMatchObject({status:200,body:{data:{displayName:"",descriptionText:"Later metadata",worldType:"CORE"}}});
   const worldV2=(worldPatch.body as {data:{version:number}}).data;
   const upload=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:`world-progressive-base-${Date.now()}`,body:{fileName:"base.png",mimeType:"image/png",bytes:validPng()}},manager);
   const baseAssetKey=(upload.body as {data:{objectKey:string}}).data.objectKey;
   const sceneCreated=await executeBoAccessAsPrincipal(env,{method:"POST",path:`pinoria/worlds/${world.id}/scenes`,body:{expectedWorldVersion:worldV2.version,key:"progressive-scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey}},manager);
   expect(sceneCreated.status).toBe(201);const scene=(sceneCreated.body as {data:{id:string;displayName:string;version:number;baseAssetKey:string;canvasWidth:number}}).data;expect(scene).toMatchObject({displayName:"",baseAssetKey,canvasWidth:1920});
   const scenePatch=await executeBoAccessAsPrincipal(env,{method:"PATCH",path:`pinoria/worlds/scenes/${scene.id}`,body:{expectedVersion:scene.version,descriptionText:"Enriched later"}},manager);
   expect(scenePatch).toMatchObject({status:200,body:{data:{displayName:"",descriptionText:"Enriched later",baseAssetKey,canvasWidth:1920,canvasHeight:1080,status:"ACTIVE"}}});
 });
 it("separates definition manage from destructive delete and instance authority",async()=>{
   const manager=await principal("world-manager",["team.bo.access","pinoria.world.view","pinoria.world.manage"]);const created=await executeBoAccessAsPrincipal(env,{method:"POST",path:"pinoria/worlds",body:{key:`transport-${Date.now()}`,displayName:"Transport World",descriptionText:"",worldType:"CORE",thumbnailAssetKey:null,metadata:{}}},manager);expect(created.status).toBe(201);const world=(created.body as {data:{id:string;version:number}}).data;
   expect(await executeBoAccessAsPrincipal(env,{method:"DELETE",path:`pinoria/worlds/${world.id}`,body:{expectedVersion:world.version,force:false}},manager)).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
   const destroyer=await principal("world-destroyer",["team.bo.access","pinoria.world.delete"]);expect((await executeBoAccessAsPrincipal(env,{method:"DELETE",path:`pinoria/worlds/${world.id}`,body:{expectedVersion:world.version,force:false}},destroyer)).status).toBe(200);
   const instanceOnly=await principal("world-instance-only",["team.bo.access","pinoria.world.instance.view"]);expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds/learners"},instanceOnly)).status).toBe(200);expect(await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds"},instanceOnly)).toMatchObject({status:403});
 });
});
async function principal(label:string,permissionKeys:string[]):Promise<AccessPrincipal>{const userId=createCanonicalId<"access_user">(),at=new Date().toISOString();await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at).run();const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${label}-${userId.slice(-6)}`,displayName:label,permissionKeys});await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:label,email:`${label}@pino.invalid`};}

function validPng():ArrayBuffer{return Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),char=>char.charCodeAt(0)).buffer;}
function validWebm():ArrayBuffer{return new Uint8Array([0x1a,0x45,0xdf,0xa3,0x87,0x42,0x82,0x84,0x77,0x65,0x62,0x6d]).buffer;}
