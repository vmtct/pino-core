import assert from "node:assert/strict";
import {test} from "node:test";
import {parseAvatarWorldCommand,dispatchAvatarWorldScoped,projectAvatarWorldCapabilities} from "../src/transport/bo/world-avatar-scoped-transport.ts";
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
test("PAP-2153 exact parser rejects overposting, wrong IDs, stale shape and destructive operation",()=>{
 const grant={kind:"grant",worldId:id(2),label:" QA ",expectedVersion:1};
 assert.deepEqual(parseAvatarWorldCommand(grant),{...grant,label:"QA"});
 for(const bad of [{...grant,studentProfileId:id(3)},{...grant,centerId:id(4)},{...grant,expectedVersion:0},{...grant,worldId:"bad"},{kind:"revoke",instanceId:id(5),expectedVersion:1},{kind:"scene",instanceId:id(5),sceneId:id(6),expectedVersion:1,accessible:"true"}])assert.throws(()=>parseAvatarWorldCommand(bad),e=>e.httpStatus===400);
});
test("PAP-2153 unmounted admission fails closed, requires exact actor, selected Center, independent view/mutation keys before any DB",async()=>{
 const principal={externalProvider:"local_password",userId:id(1)},ctx={actor:{actorType:"user",actorId:id(1)}},scope={centerId:id(2)};
 let dbReads=0;const env={DB:{prepare(){dbReads++;throw Error("DB_NOT_EXPECTED")}}};
 const events=[],access={async validatePrincipal(){events.push("principal")},async authorizeSurface(p,s,r){assert.equal(s,"BO");assert.deepEqual(r,scope);events.push("BO")},async authorize(p,k,r){assert.deepEqual(r,scope);events.push(k)}};
 const request={path:"pinoria/avatars/"+id(3)+"/world/commands",method:"POST",resource:scope,body:{kind:"live",instanceId:id(4),expectedVersion:1},idempotencyKey:"qa"};
 const policy=async(p,k,r)=>{assert.deepEqual(r,scope);events.push(k);if(k==="pinoria.world.avatar.set_live")throw Error("DENIED_MUTATION")};
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,ctx,access,principal,request),e=>e.httpStatus===403);
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,ctx,access,{...principal,externalProvider:"staff_pin"},request,policy),e=>e.httpStatus===403);
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,{actor:{actorType:"user",actorId:id(8)}},access,principal,request,policy),e=>e.httpStatus===403);
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,ctx,access,principal,{...request,resource:{...scope,pathId:id(9)}},policy),e=>e.httpStatus===400);
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,ctx,access,principal,request,policy),/DENIED_MUTATION/);
 assert.deepEqual(events,["principal","BO","pinoria.avatar.directory.view","pinoria.self.loadout.view","pinoria.world.avatar.view","pinoria.world.avatar.set_live"]);
 assert.equal(dbReads,0);
 assert.equal(await dispatchAvatarWorldScoped(env,ctx,access,principal,{...request,path:"pinoria/worlds/instances"},policy),null);
});
test("PAP-2153 presentation capabilities are separate selected-Center decisions; errors are not grants",async()=>{
 const {DomainError}=await import("../src/platform/errors/domain-error.ts");
 const {ErrorCode}=await import("../src/platform/errors/error-codes.ts");
 const principal={externalProvider:"local_password",userId:id(1)},scope={centerId:id(2)},events=[];
 const deny=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});
 const policy=async(p,k,r)=>{assert.equal(p,principal);assert.equal(r,scope);events.push(k);if(k!=="pinoria.world.avatar.configure")throw deny()};
 assert.deepEqual(await projectAvatarWorldCapabilities(principal,scope,policy),{grant:false,configure:true,setLive:false});
 assert.deepEqual(events,["pinoria.world.avatar.grant","pinoria.world.avatar.configure","pinoria.world.avatar.set_live"]);
 assert.deepEqual(await projectAvatarWorldCapabilities(principal,scope,async()=>{throw deny()}),{grant:false,configure:false,setLive:false});
 await assert.rejects(()=>projectAvatarWorldCapabilities(principal,scope,async()=>{throw Error("authority unavailable")}),/authority unavailable/);
});
