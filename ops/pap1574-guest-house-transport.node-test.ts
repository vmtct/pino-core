import {test} from "node:test";
import assert from "node:assert/strict";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {GuestVisitCommand,GuestVisitReceipt} from "../src/modules/pinoria/infrastructure/guest-house-visit-store-candidate";
import {dispatchGuestHouseVisitCandidate as dispatch,GUEST_HOUSE_VISIT_ROUTE_PREFIX as root} from "../src/transport/tos/guest-house-visit-transport-candidate";
const user=createCanonicalId<"access_user">(),staff=createCanonicalId<"staff_member">(),centerId=createCanonicalId(),personId=createCanonicalId(),guestId=createCanonicalId(),visitId=createCanonicalId(),auditEventId=createCanonicalId();
const principal:AccessPrincipal={userId:user,staffMemberId:staff,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
const context:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:user,subject:"synthetic"}};
const scope={centerId,personId,guestId},entry={...scope,expectedPersonVersion:2,expectedGuestVersion:3},exit={...scope,expectedVisitId:visitId,expectedVersion:1,reason:"Verified adult departure",verifiedAdultExit:true};
function setup(denied=false){
 const calls:unknown[]=[];
 const service={
  search:(c:RequestContext,p:AccessPrincipal,center:string,q:string,n?:number)=>{assert.equal(c,context);assert.equal(p,principal);calls.push(["search",center,q,n]);return Promise.resolve([])},
  recent:(c:RequestContext,p:AccessPrincipal,center:string)=>{assert.equal(c,context);assert.equal(p,principal);calls.push(["recent",center]);return Promise.resolve([])},
  transition:(c:RequestContext,p:AccessPrincipal,command:GuestVisitCommand):Promise<GuestVisitReceipt>=>{
   assert.equal(c,context);assert.equal(p,principal);calls.push(command);
   if(denied)return Promise.reject(new Error("denied"));
   return Promise.resolve({...scope,visitId,auditEventId,action:command.action,version:command.action==="CHECK_IN"?1:2,occurredAt:"2026-12-01T00:00:00.000Z",replayed:false});
  }
 };
 const run=(method:string,path:string,body:unknown,idempotencyKey?:string)=>dispatch(service,context,principal,{method,path:root+"/"+path,body,...(idempotencyKey===undefined?{}:{idempotencyKey})});
 return {calls,service,run};
}
void test("exact Guest read and write contract delegates to canonical service",async()=>{
 const x=setup();
 assert.deepEqual(await x.run("GET","search",{centerId,query:" Guest ",limit:"12"}),{status:200,body:{data:[]}});
 assert.deepEqual(await x.run("GET","recent",{centerId}),{status:200,body:{data:[]}});
 const a=await x.run("POST","check-in",entry,"entry-1");assert.equal(a?.status,201);
 const b=await x.run("POST","check-out",exit,"exit-1");assert.equal(b?.status,200);
 assert.deepEqual(x.calls,[["search",centerId,"Guest",12],["recent",centerId],
  {...entry,action:"CHECK_IN",idempotencyKey:"entry-1"},
  {...scope,expectedVisitId:visitId,expectedVersion:1,reason:exit.reason,action:"CHECK_OUT",idempotencyKey:"exit-1"}]);
});
void test("malformed identity, versions, injected actor/time and unknown fields fail before service",async()=>{
 const x=setup();
 for(const b of [{...entry,actorId:user},{...entry,checkedInAt:"2026-12-01T00:00:00.000Z"},{...entry,role:"founder"},{...entry,personId:"wrong"},{...entry,expectedGuestVersion:0},{...entry,expectedPersonVersion:"2"},{...entry,idempotencyKey:"body-key"}])
  await assert.rejects(x.run("POST","check-in",b,"valid"));
 for(const b of [{...exit,verifiedAdultExit:false},{...exit,expectedVersion:2},{...exit,expectedVisitId:"wrong"},{...exit,reason:" "},{...exit,studentProfileId:personId}])
  await assert.rejects(x.run("POST","check-out",b,"valid"));
 await assert.rejects(x.run("POST","check-in",entry));
 await assert.rejects(x.run("POST","check-in",entry,"bad key"));
 await assert.rejects(x.run("GET","search",{centerId,query:"x",limit:51}));
 await assert.rejects(x.run("GET","recent",{centerId,personId}));
 await assert.rejects(x.run("GET","check-in",entry));
 await assert.rejects(x.run("POST","unknown",entry,"valid"));
 assert.deepEqual(x.calls,[]);
});
void test("unrelated Student routes fall through and unauthorized caller cannot use Guest transport",async()=>{
 const x=setup();
 assert.equal(await dispatch(x.service,context,principal,{method:"POST",path:"pinoria/house/check-in",body:entry,idempotencyKey:"x"}),null);
 assert.equal(await dispatch(x.service,context,principal,{method:"GET",path:root+"-other/search",body:{centerId,query:"x"}}),null);
 for(const ctx of [{...context,environment:"staging" as const},{...context,actor:undefined},{...context,actor:{actorType:"user" as const,actorId:createCanonicalId<"access_user">(),subject:"synthetic"}}])
  await assert.rejects(dispatch(x.service,ctx as RequestContext,principal,{method:"POST",path:root+"/check-in",body:entry,idempotencyKey:"x"}));
 await assert.rejects(dispatch(x.service,context,{...principal,externalProvider:"support"},{method:"GET",path:root+"/recent",body:{centerId}}));
 assert.deepEqual(x.calls,[]);
});
void test("service denial propagates without a fabricated successful receipt",async()=>{
 const x=setup(true);await assert.rejects(x.run("POST","check-in",entry,"entry-1"),/denied/);assert.equal(x.calls.length,1);
});
