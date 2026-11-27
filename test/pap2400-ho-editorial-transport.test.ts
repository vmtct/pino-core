import {describe,it,expect,vi} from "vitest";
import {dispatchHoEditorial} from "../src/transport/ho/post-editorial-transport";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {BoAccessRequest} from "../src/transport/bo/bo-transport";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";

const userId=parseCanonicalId<"access_user">("018f0000-0000-7000-8000-000000000001");
const center="018f0000-0000-7000-8000-000000000002",post="018f0000-0000-7000-8000-000000000003";
const ctx:RequestContext={requestId:parseCanonicalId<"request">("018f0000-0000-7000-8000-000000000004"),environment:"staging",actor:{actorType:"user",actorId:userId,subject:"synthetic"}};
const principal:AccessPrincipal={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
const root="ho/learning/piner-posts/editorial",queue=root+"?centerId="+center+"&status=PENDING_APPROVAL";
const server={surface:"HO",passwordSession:true};
function fixture(){
 const first=vi.fn<()=>Promise<{admitted:number}>>().mockResolvedValue({admitted:1});
 const all=vi.fn<()=>Promise<{results:never[]}>>().mockResolvedValue({results:[]});
 const bind=vi.fn<(...args:unknown[])=>{first:typeof first;all:typeof all}>().mockReturnValue({first,all});
 const prepare=vi.fn<(sql:string)=>{bind:typeof bind}>().mockReturnValue({bind});
 const env={DB:{prepare} as unknown as D1Database};
 const authorizeFounderHo=vi.fn<AccessService["authorizeFounderHo"]>().mockResolvedValue(undefined);
 const authorize=vi.fn<AccessService["authorize"]>().mockResolvedValue(undefined);
 const access={authorizeFounderHo,authorize};
 const run=(req:BoAccessRequest,s=server,c=ctx,p=principal)=>dispatchHoEditorial(env,c,access,p,req,s);
 return {run,prepare,first,all,authorizeFounderHo,authorize};
}
describe("PAP-2400 private Editorial dispatcher candidate",()=>{
 it("does not recognize BO paths or unrelated modules",async()=>{
  const h=fixture();expect(await h.run({method:"GET",path:"learning/piner-posts/editorial"})).toBeNull();
  expect(await h.run({method:"GET",path:"ho/learning/piner-posts"})).toBeNull();
  expect(h.prepare).not.toHaveBeenCalled();
 });
 it("rejects non-HO, absent password-session, production and support provenance before DB",async()=>{
  const h=fixture();
  for(const s of [{surface:"BO",passwordSession:true},{surface:"TOS",passwordSession:true},{surface:"HO",passwordSession:false}]){
   await expect(h.run({method:"GET",path:queue},s)).rejects.toMatchObject({httpStatus:404});
  }
  await expect(h.run({method:"GET",path:queue},server,{...ctx,environment:"production"})).rejects.toMatchObject({httpStatus:404});
  await expect(h.run({method:"GET",path:queue},server,ctx,{...principal,externalProvider:"support"})).rejects.toMatchObject({httpStatus:404});
  expect(h.prepare).not.toHaveBeenCalled();
 });
 it("requires current admission before any queue query",async()=>{
  const h=fixture();h.first.mockResolvedValue({admitted:0});
  await expect(h.run({method:"GET",path:queue})).rejects.toMatchObject({httpStatus:403});
  expect(h.all).not.toHaveBeenCalled();
 });
 it("reads exact bounded queue and immutable history without requiring storage",async()=>{
  const h=fixture();
  expect(await h.run({method:"GET",path:queue})).toEqual({status:200,body:{data:{rows:[],hasMore:false}}});
  expect(await h.run({method:"GET",path:root+"/"+post+"/history?centerId="+center})).toEqual({status:200,body:{data:{rows:[],hasMore:false}}});
  await expect(h.run({method:"GET",path:root+"/"+post+"?centerId="+center})).rejects.toMatchObject({httpStatus:404});
 });
 it("rejects ambiguous queries, body, resource, unknown scope and invalid methods",async()=>{
  const h=fixture();
  for(const request of [
   {method:"GET",path:queue+"&centerId="+center},
   {method:"GET",path:queue+"&limit=51"},
   {method:"GET",path:queue+"&surface=HO"},
   {method:"GET",path:queue,body:{}},
   {method:"GET",path:queue,resource:{centerId:center}},
  ])await expect(h.run(request)).rejects.toMatchObject({httpStatus:400});
  await expect(h.run({method:"POST",path:queue})).rejects.toMatchObject({httpStatus:405});
  expect(h.all).not.toHaveBeenCalled();
 });
 it("rejects command without both keys, then rejects caller-supplied identity and duplicate idempotency before domain work",async()=>{
  const h=fixture();const req={method:"POST",path:root+"/decision",idempotencyKey:"synthetic-command-0001",body:{action:"HIDE",centerId:center,postId:post,expectedVersion:4}};
  await expect(h.run(req)).rejects.toMatchObject({httpStatus:403});
  h.first.mockResolvedValue({admitted:2});
  await expect(h.run({...req,body:{...req.body,actorId:userId}})).rejects.toMatchObject({httpStatus:400});
  await expect(h.run({...req,body:{...req.body,idempotencyKey:req.idempotencyKey}})).rejects.toMatchObject({httpStatus:400});
  expect(h.all).not.toHaveBeenCalled();
 });
});
