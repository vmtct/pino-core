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
 expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/worlds/learners"},manager)).status).toBe(200);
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
