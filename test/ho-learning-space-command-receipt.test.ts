import {env} from "cloudflare:test";
import {describe,it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {LearningSpaceService} from "../src/modules/delivery/application/learning-space-service";
import {PinoriaTvSpatialConfigService} from "../src/modules/pinoria/application/pinoria-tv-spatial-config-service";
import {commandReplayEvidence} from "../src/transport/command-replay-evidence";
const db=env.DB,spaces=new LearningSpaceService(db);
async function fixture(){
 const centerId=createCanonicalId<"center">(),actorId=createCanonicalId<"access_user">(),at=new Date().toISOString();
 await db.batch([db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,centerId,"PAP2370 Receipt QA",at,at),db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actorId,at,at)]);
 const ctx={...createRequestContext("development"),actor:{actorType:"user" as const,actorId,subject:"fixture"}};
 const input={centerId,code:"room-"+centerId.slice(-8),displayName:"Receipt Room",optimalConcurrentCapacity:8};
 async function replay(path:string,body:Record<string,unknown>,key=createCanonicalId()){return {centerId,...await commandReplayEvidence({method:"POST",path,idempotencyKey:key,body})};}
 return {centerId,ctx,input,replay};
}
async function counts(id:string){return await db.prepare("SELECT (SELECT count(*) FROM command_receipts WHERE command_scope='delivery.learning_space.ho_command' AND subject_id=?) receipts,(SELECT count(*) FROM audit_events WHERE subject_type='learning_space' AND subject_id=?) audits").bind(id,id).first();}
describe("PAP-2370 atomic HO Learning Space command receipts",()=>{
 it("returns exact create/update/delete results on replay, without duplicate mutations or audits",async()=>{
  const f=await fixture(),create=await f.replay("create",f.input);
  const created=await Promise.all([spaces.create(f.ctx,f.input,create),spaces.create(f.ctx,f.input,create)]);
  const room=created[0];expect(created[1]).toEqual(room);
  const patch={...f.input,displayName:"Changed",expectedVersion:1},update=await f.replay(room.id+"/update",patch);
  const updated=await Promise.all([spaces.update(f.ctx,room.id,patch,update),spaces.update(f.ctx,room.id,patch,update)]);
  expect(updated[0]).toMatchObject({version:2,displayName:"Changed"});expect(updated[0]).toEqual(updated[1]);
  const del=await f.replay(room.id+"/delete",{expectedVersion:2});
  const removed=await Promise.all([spaces.deleteUnused(f.ctx,room.id,2,del),spaces.deleteUnused(f.ctx,room.id,2,del)]);
  expect(removed[0]).toEqual(removed[1]);expect(await spaces.get(room.id)).toBeNull();
  expect(await spaces.create(f.ctx,f.input,create)).toEqual(room);
  expect(await spaces.update(f.ctx,room.id,patch,update)).toEqual(updated[0]);
  expect(await spaces.deleteUnused(f.ctx,room.id,2,del)).toEqual(removed[0]);
  expect(await counts(room.id)).toEqual({receipts:3,audits:3});
 });
 it("rejects mismatched actor, payload, action and Center; no additional receipt or mutation",async()=>{
  const f=await fixture(),key=createCanonicalId(),r=await f.replay("create",f.input,key),room=await spaces.create(f.ctx,f.input,r);
  const changed={...f.input,displayName:"Different"};
  await expect(spaces.create(f.ctx,changed,await f.replay("create",changed,key))).rejects.toMatchObject({httpStatus:409});
  await expect(spaces.create({...f.ctx,actor:{...f.ctx.actor,actorId:createCanonicalId<"access_user">()}},f.input,r)).rejects.toMatchObject({httpStatus:409});
  await expect(spaces.deleteUnused(f.ctx,room.id,1,r)).rejects.toMatchObject({httpStatus:409});
  const other=await fixture();
  await expect(spaces.create(f.ctx,other.input,{...r,centerId:other.centerId})).rejects.toMatchObject({httpStatus:409});
  expect(await counts(room.id)).toEqual({receipts:1,audits:1});
 });
 it("keeps TV referenced codes, permits metadata changes, and makes no receipt for failed CAS",async()=>{
  const f=await fixture(),room=await spaces.create(f.ctx,f.input,await f.replay("create",f.input));
  await new PinoriaTvSpatialConfigService(db).draft({kind:"CENTER",centerId:f.centerId},0,{areas:[{learningSpaceCodes:[room.code]}]},"fixture",f.ctx);
  const rename={...f.input,code:"renamed",expectedVersion:1};
  await expect(spaces.update(f.ctx,room.id,rename,await f.replay(room.id+"/update",rename))).rejects.toMatchObject({httpStatus:409,message:"DELIVERY_LEARNING_SPACE_CODE_REFERENCED"});
  const patch={...f.input,displayName:"Allowed",expectedVersion:1};
  await expect(spaces.update(f.ctx,room.id,patch,await f.replay(room.id+"/update",patch))).resolves.toMatchObject({version:2});
  await expect(spaces.update(f.ctx,room.id,patch,await f.replay(room.id+"/update",patch))).rejects.toMatchObject({httpStatus:409});
  await expect(spaces.deleteUnused(f.ctx,room.id,2,await f.replay(room.id+"/delete",{expectedVersion:2}))).rejects.toMatchObject({httpStatus:409});
  expect(await counts(room.id)).toEqual({receipts:2,audits:2});
 });
});
