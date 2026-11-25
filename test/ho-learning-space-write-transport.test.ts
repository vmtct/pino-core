import {env} from "cloudflare:test";
import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchHoLearningSpaceWrite} from "../src/transport/ho/learning-space-write-transport";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
const db=env.DB,root="ho/learning-spaces";
function access(){return {authorizeSurfaceEntry:vi.fn(async()=>{}),authorizeFounderHo:vi.fn(async()=>{}),authorize:vi.fn(async()=>{}),hasFounderCenterAuthority:vi.fn(()=>Promise.resolve(true))};}
async function fixture(){
 const centerId=createCanonicalId<"center">(),userId=createCanonicalId<"access_user">(),at=new Date().toISOString();
 await db.batch([db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,centerId,"PAP2370 HO QA",at,at),db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at)]);
 const principal:AccessPrincipal={userId,staffMemberId:null,email:"fixture@pino.invalid",externalProvider:"local_password",externalSubject:"fixture"};
 const context={...createRequestContext("staging"),actor:{actorType:"user" as const,actorId:userId,subject:"fixture"}};
 const body={centerId,code:"room-"+centerId.slice(-8),displayName:"HO Room",optimalConcurrentCapacity:8,hardConcurrentCapacity:null,status:"ACTIVE"};
 return {principal,context,body};
}
describe("PAP-2370 private HO Learning Space command boundary",()=>{
 it("runs exact create/update/delete and replays through local D1",async()=>{
  const f=await fixture(),a=access();
  const create={method:"POST",path:root,body:f.body,idempotencyKey:createCanonicalId()};
  const run=(request:Parameters<typeof dispatchHoLearningSpaceWrite>[4])=>dispatchHoLearningSpaceWrite(env,f.context,a,f.principal,request,true);
  const r=await run(create);expect(r).toMatchObject({status:201,body:{data:{version:1}}});
  const id=r?.body.data.id;expect(id).toBeTruthy();
  const patch={method:"PATCH",path:root+"/"+id,body:{...f.body,displayName:"Updated",expectedVersion:1},idempotencyKey:createCanonicalId()};
  expect(await run(patch)).toMatchObject({status:200,body:{data:{version:2,displayName:"Updated"}}});
  const del={method:"DELETE",path:root+"/"+id,body:{centerId:f.body.centerId,expectedVersion:2},idempotencyKey:createCanonicalId()};
  const removed=await run(del);expect(removed).toMatchObject({status:200,body:{data:{deleted:true}}});expect(await run(del)).toEqual(removed);
  expect(await run(create)).toEqual(r);
  expect(a.authorize).toHaveBeenCalledWith(f.principal,"delivery.schedule.manage",{centerId:f.body.centerId});
 });
 it("rejects missing auth, Center authority, permission, unknown fields and invalid capacity before mutation",async()=>{
  const f=await fixture(),a=access(),req={method:"POST",path:root,body:f.body,idempotencyKey:createCanonicalId()};
  const run=(request:typeof req,session=true)=>dispatchHoLearningSpaceWrite(env,f.context,a,f.principal,request,session);
  await expect(run(req,false)).rejects.toMatchObject({httpStatus:404});
  a.authorizeFounderHo.mockRejectedValueOnce(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403}));
  await expect(run(req)).rejects.toMatchObject({httpStatus:403});
  a.hasFounderCenterAuthority.mockResolvedValueOnce(false);
  await expect(run(req)).rejects.toMatchObject({httpStatus:403});
  for(const body of [{...f.body,unknown:"x"},{...f.body,optimalConcurrentCapacity:0},{...f.body,status:"invalid"},{...f.body,code:"x".repeat(65)}])await expect(run({...req,body})).rejects.toMatchObject({httpStatus:400});
  expect(await db.prepare("SELECT count(*) n FROM learning_spaces WHERE center_id=?").bind(f.body.centerId).first()).toMatchObject({n:0});
 });
});
