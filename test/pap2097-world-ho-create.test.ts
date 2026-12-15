import {env} from "cloudflare:test";
import {beforeAll,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchHoWorldTransport} from "../src/transport/ho/pinoria-world-transport";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";
const db=env.DB,ctx=()=>createRequestContext("development");
let founder:AccessPrincipal,manager:AccessPrincipal,access:AccessService;
beforeAll(async()=>{const boot=await ensureFounderBootstrap(db,ctx(),"pap2097-founder@pino.invalid");await ensurePermissionRegistry(db,ctx());access=new AccessService(db);founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap2097-founder",email:boot.normalizedEmail};const userId=createCanonicalId<"access_user">(),at=new Date().toISOString();await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId,at,at).run();const roleId=await access.createRole(ctx(),founder,{roleKey:"pap2097-world-manager",displayName:"World QA Manager",permissionKeys:["team.bo.access","pinoria.world.view","pinoria.world.manage","pinoria.world.delete","pinoria.world.instance.view"]});await access.assignRole(ctx(),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});manager={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap2097-manager",email:"pap2097-manager@pino.invalid"};});
function call(p:AccessPrincipal,r:BoAccessRequest){return dispatchHoWorldTransport(env,{...ctx(),actor:{actorType:"user",actorId:p.userId,subject:p.externalSubject,email:p.email}},access,p,r);}
const input={key:"pap2097-real-d1",displayName:"World QA D1",worldType:"CORE",descriptionText:""};
const post={method:"POST",path:"pinoria/worlds",body:input,idempotencyKey:"pap2097-real-d1-key"};
it("full local D1: actual Founder authorization, create/replay/catalog, immutable receipt and one audit",async()=>{
 const r=await call(founder,post);expect(r?.status).toBe(201);const world=(r?.body.data as {id:string;status:string;scenes:unknown[]});expect(world.status).toBe("DRAFT");expect(world.scenes).toEqual([]);const projected=r?.body.data as {createdAt:unknown;updatedAt:unknown;createdByUser:unknown;updatedByUser:unknown};expect(typeof projected.createdAt).toBe("string");expect(typeof projected.updatedAt).toBe("string");expect(projected.createdByUser).toBeNull();expect(projected.updatedByUser).toBeNull();
 const replay=await call(founder,post);expect(replay?.body.data).toMatchObject({id:world.id,status:"DRAFT"});const catalog=await call(founder,{method:"GET",path:"pinoria/worlds"});expect((catalog?.body.data as {worlds:{id:string}[]}).worlds.find(x=>x.id===world.id)).toBeDefined();
 const receipt=await db.prepare("SELECT world_id,actor_user_id FROM pinoria_world_create_receipts WHERE world_id=?").bind(world.id).all();expect(receipt.results).toEqual([{world_id:world.id,actor_user_id:founder.userId}]);
 const audits=await db.prepare("SELECT actor_id,action FROM audit_events WHERE subject_type='pinoria_world' AND subject_id=?").bind(world.id).all();expect(audits.results).toEqual([{actor_id:founder.userId,action:"PINORIA_WORLD_CREATED"}]);
 await expect(call(founder,{...post,body:{...input,displayName:"Other"}})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});await expect(call(founder,{...post,idempotencyKey:"different"})).rejects.toBeDefined();
 const count=await db.prepare("SELECT count(*) n FROM pinoria_worlds WHERE world_key=?").bind(input.key).first<{n:number}>();expect(count?.n).toBe(1);
});
it("real ACL non-Founder with same World keys cannot enter private HO; legacy BO writes closed while reads remain",async()=>{
 for(const method of ["GET","POST"])await expect(call(manager,{...post,method})).rejects.toMatchObject({httpStatus:403});
 expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds"},manager)).status).toBe(200);
 expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds/learners"},manager)).status).toBe(403);
 for(const p of [founder,manager])for(const [method,path] of [["POST","pinoria/worlds"],["POST","pinoria/worlds/media"],["PATCH","pinoria/worlds/"+p.userId],["DELETE","pinoria/worlds/"+p.userId],["POST","pinoria/worlds/"+p.userId+"/scenes"],["PATCH","pinoria/worlds/scenes/"+p.userId],["POST","pinoria/worlds/scenes/"+p.userId+"/layers"],["DELETE","pinoria/worlds/layers/"+p.userId]] as const){
 expect((await executeBoAccessAsPrincipal(env,{method,path,body:input},p)).status).toBe(403);
 }
 expect(await call(founder,{method:"PATCH",path:"pinoria/worlds",body:input})).toBeNull();
});

it("PAP-2139 real D1: HO metadata patch is Founder-only, versioned and audited",async()=>{
 const created=await call(founder,{...post,idempotencyKey:"pap2139-metadata",body:{...input,key:"pap2139-meta"}});
 const world=created?.body.data as {id:string;version:number};
 const path="pinoria/worlds/"+world.id;
 const request:BoAccessRequest={method:"PATCH",path,body:{expectedVersion:world.version,displayName:"World renamed",descriptionText:"A description",worldType:"SPECIAL"}};
 await expect(call(manager,request)).rejects.toMatchObject({httpStatus:403});
 expect((await executeBoAccessAsPrincipal(env,request,manager)).status).toBe(403);
 const patched=await call(founder,request);
 expect(patched?.status).toBe(200);
 expect(patched?.body.data).toMatchObject({id:world.id,version:2,key:"pap2139-meta",status:"DRAFT",displayName:"World renamed",descriptionText:"A description",worldType:"SPECIAL"});
 await expect(call(founder,request)).rejects.toMatchObject({httpStatus:409});
 await expect(call(founder,{...request,body:{expectedVersion:2,status:"ACTIVE"}})).rejects.toMatchObject({httpStatus:400});
 await expect(call(founder,{...request,body:{expectedVersion:2,displayName:" "}})).rejects.toMatchObject({httpStatus:400});
 expect(await db.prepare("SELECT version,description_text FROM pinoria_worlds WHERE id=?").bind(world.id).first()).toMatchObject({version:2,description_text:"A description"});
 expect((await db.prepare("SELECT actor_id,action FROM audit_events WHERE subject_id=? AND action='PINORIA_WORLD_UPDATED'").bind(world.id).all()).results).toEqual([{actor_id:founder.userId,action:"PINORIA_WORLD_UPDATED"}]);
});

it("PAP-2139 real R2: private HO PNG/GIF upload, replay fence and BO denial",async()=>{
 const gifHex="47494638396102000200800000ff00000000ff21ff0b4e45545343415045322e30030100000021f904000a0000002c000000000200020000020284510021f904000a0000002c00000000020002000002028c51003b";
 const bytes=Uint8Array.from(gifHex.match(/../g)!,x=>parseInt(x,16)).buffer;
 const req:BoAccessRequest={method:"POST",path:"pinoria/worlds/media",idempotencyKey:"pap2139-gif-upload",body:{bytes,mimeType:"image/gif",fileName:"motion.gif"}};
 await expect(call(manager,req)).rejects.toMatchObject({httpStatus:403});
 expect((await executeBoAccessAsPrincipal(env,req,founder)).status).toBe(403);
 const first=await call(founder,req);expect(first?.status).toBe(201);
 const result=first?.body.data as {objectKey:string;mediaType:string;byteSize:number};expect(result.mediaType).toBe("GIF");expect(result.byteSize).toBe(bytes.byteLength);
 const stored=await env.MEDIA.get(result.objectKey);expect(stored?.httpMetadata?.contentType).toBe("image/gif");expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(new Uint8Array(bytes));
 expect((await call(founder,req))?.body.data).toEqual(result);
 await expect(call(founder,{...req,body:{bytes,mimeType:"image/gif",fileName:"different.gif"}})).rejects.toMatchObject({httpStatus:409});
 await expect(call(founder,{...req,idempotencyKey:"pap2139-invalid",body:{bytes:new TextEncoder().encode("GIF89a").buffer,mimeType:"image/gif",fileName:"fake.gif"}})).rejects.toMatchObject({httpStatus:400});
 const png=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII="),x=>x.charCodeAt(0)).buffer;
 const pngRequest={...req,body:{bytes:png,mimeType:"image/png",fileName:"base.png"}};
 await expect(call(founder,pngRequest)).rejects.toMatchObject({httpStatus:409});
 const uploaded=await call(founder,{...pngRequest,idempotencyKey:"pap2139-png-upload"});expect(uploaded?.status).toBe(201);expect(uploaded?.body.data).toMatchObject({mediaType:"PNG",byteSize:png.byteLength});
 await expect(call(founder,{...req,body:{bytes,mimeType:"image/gif",fileName:"../motion.gif"}})).rejects.toMatchObject({httpStatus:400});
});

it("PAP-2139 real D1/R2: atomic HO scene save with GIF, order, rotation and replay",async()=>{
 const {PinoriaWorldService}=await import("../src/modules/pinoria/application/pinoria-world-service");
 const service=new PinoriaWorldService(db),context={...ctx(),actor:{actorType:"user" as const,actorId:founder.userId,subject:founder.externalSubject,email:founder.email}};
 const world=await service.createWorld(context,founder.userId,{key:"pap2139-scene-save",displayName:"Scene Save QA",worldType:"CORE"});
 const png=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII="),x=>x.charCodeAt(0)).buffer;
 const gif=Uint8Array.from("47494638396102000200800000ff00000000ff21ff0b4e45545343415045322e30030100000021f904000a0000002c000000000200020000020284510021f904000a0000002c00000000020002000002028c51003b".match(/../g)!,x=>parseInt(x,16)).buffer;
 const upload=async(bytes:ArrayBuffer,mimeType:string,fileName:string,key:string)=>((await call(founder,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:key,body:{bytes,mimeType,fileName}}))?.body.data as {objectKey:string}).objectKey;
 const base=await upload(png,"image/png","base.png","pap2139-save-base"),motion=await upload(gif,"image/gif","motion.gif","pap2139-save-motion");
 const scene=await service.createScene(context,world.id,{expectedWorldVersion:1,key:"scene",displayName:"Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:base});
 const g={positionX:10,positionY:-20,scale:1.3,rotationDegrees:35};
 const body={expectedVersion:1,expectedLayers:[{id:scene.id,version:1}],displayName:"Saved",descriptionText:"",baseAssetKey:base,layers:[{kind:"MEDIA",id:null,key:"motion",displayName:"Motion",mediaType:"GIF",assetKey:motion,posterAssetKey:null,enabled:true,...g},{kind:"CHARACTER",id:scene.id,...g}]};
 const req:BoAccessRequest={method:"PUT",path:"pinoria/worlds/scenes/"+scene.id+"/save",idempotencyKey:"pap2139-scene-save-command",body};
 await expect(call(manager,req)).rejects.toMatchObject({httpStatus:403});
 expect((await executeBoAccessAsPrincipal(env,req,founder)).status).not.toBe(200);
 const result=await call(founder,req);expect(result?.status).toBe(200);
 const saved=result?.body.data as {sceneId:string;version:number;layerIds:string[]};expect(saved.version).toBe(2);expect(saved.layerIds[1]).toBe(scene.id);
 const layers=(await db.prepare("SELECT id,media_type,z_index,metadata_json FROM pinoria_world_scene_layers WHERE scene_id=? ORDER BY z_index DESC").bind(scene.id).all<{id:string;media_type:string|null;z_index:number;metadata_json:string}>()).results;
 expect(layers.map(l=>l.id)).toEqual(saved.layerIds);expect(layers[0]?.media_type).toBe("GIF");expect(layers.map(l=>(JSON.parse(l.metadata_json) as {rotationDegrees:number}).rotationDegrees)).toEqual([35,35]);
 expect((await call(founder,req))?.body.data).toEqual(saved);
 await expect(call(founder,{...req,body:{...body,displayName:"Conflict"}})).rejects.toMatchObject({httpStatus:409});
 await expect(call(founder,{...req,idempotencyKey:"pap2139-scene-save-stale"})).rejects.toMatchObject({httpStatus:409});
 expect(await db.prepare("SELECT count(*) n FROM pinoria_world_scene_save_receipts WHERE scene_id=?").bind(scene.id).first()).toMatchObject({n:1});
 expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='PINORIA_WORLD_SCENE_SAVED'").bind(scene.id).first()).toMatchObject({n:1});
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
});

it("PAP-2139 real D1: HO Scene create with mandatory Character, receipt replay and World CAS",async()=>{
 const world=(await call(founder,{...post,idempotencyKey:"pap2139-scene-create-world",body:{...input,key:"pap2139-create-scene"}}))?.body.data as {id:string;version:number};
 const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII="),x=>x.charCodeAt(0)).buffer;
 const media=(await call(founder,{method:"POST",path:"pinoria/worlds/media",idempotencyKey:"pap2139-create-base",body:{bytes,mimeType:"image/png",fileName:"scene.png"}}))?.body.data as {objectKey:string};
 const body={expectedWorldVersion:world.version,key:"qa-scene",displayName:"Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:media.objectKey};
 const req:BoAccessRequest={method:"POST",path:"pinoria/worlds/"+world.id+"/scenes",idempotencyKey:"pap2139-create-scene-command",body};
 await expect(call(manager,req)).rejects.toMatchObject({httpStatus:403});
 expect((await executeBoAccessAsPrincipal(env,req,founder)).status).toBe(403);
 await expect(call(founder,{...req,body:{...body,status:"DISABLED"}})).rejects.toMatchObject({httpStatus:400});
 await expect(call(founder,{...req,body:{...body,baseAssetKey:"pinoria/world/uploads/"+"a".repeat(64)+".png"}})).rejects.toMatchObject({httpStatus:400});
 const created=await call(founder,req);expect(created?.status).toBe(201);
 const scene=created?.body.data as {id:string;version:number;layers:{id:string;kind:string;anchor:string}[]};
 expect(scene.version).toBe(1);expect(scene.layers).toHaveLength(1);expect(scene.layers[0]).toMatchObject({id:scene.id,kind:"CHARACTER",anchor:"BOTTOM_CENTER"});
 expect((await call(founder,req))?.body.data).toEqual(scene);
 await expect(call(founder,{...req,body:{...body,displayName:"Different"}})).rejects.toMatchObject({httpStatus:409});
 await expect(call(founder,{...req,idempotencyKey:"pap2139-create-stale",body:{...body,key:"another"}})).rejects.toMatchObject({httpStatus:409});
 expect(await db.prepare("SELECT count(*) n FROM pinoria_world_scenes WHERE world_id=?").bind(world.id).first()).toMatchObject({n:1});
 expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='PINORIA_WORLD_SCENE_CREATED'").bind(scene.id).first()).toMatchObject({n:1});
});
