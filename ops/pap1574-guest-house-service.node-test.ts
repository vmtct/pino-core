import {test} from "node:test";
import assert from "node:assert/strict";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {GuestHouseVisitServiceCandidate} from "../src/modules/pinoria/application/guest-house-visit-service-candidate";
const actor=createCanonicalId<"access_user">(),staff=createCanonicalId<"staff_member">(),center=createCanonicalId<"center">(),person=createCanonicalId(),guest=createCanonicalId(),visit=createCanonicalId(),audit=createCanonicalId();
const principal:AccessPrincipal={userId:actor,staffMemberId:staff,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
const context:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"synthetic"}};
const command={action:"CHECK_IN",personId:person,guestId:guest,centerId:center,idempotencyKey:"qa",expectedGuestVersion:1,expectedPersonVersion:1} as const;
const result={personId:person,guestId:guest,centerId:center,visitId:visit,action:"CHECK_IN",version:1,occurredAt:"2026-12-01T00:00:00.000Z",auditEventId:audit,replayed:false} as const;
function setup(denied=false){
 const calls:string[]=[];
 const service=new GuestHouseVisitServiceCandidate(
  {authorize:(c,p,scope,op)=>{assert.equal(c,context);assert.equal(p,principal);assert.equal(scope,center);calls.push(op);return denied?Promise.reject(new Error("denied")):Promise.resolve()}},
  {search:(c,p,scope,q,l)=>{assert.equal(c,context);assert.equal(p,principal);assert.equal(scope,center);assert.equal(q,"Guest");assert.equal(l,10);calls.push("search");return Promise.resolve([])},
   recent:(c,p,scope)=>{assert.equal(c,context);assert.equal(p,principal);assert.equal(scope,center);calls.push("recent");return Promise.resolve([])}},
  {transition:(c,p,i)=>{assert.equal(c,context);assert.equal(p,principal);assert.equal(i,command);calls.push("transition");return Promise.resolve(result)}}
 );
 return {calls,service};
}
void test("Guest service checks canonical authorization before read/search and transition",async()=>{
 const x=setup();assert.deepEqual(await x.service.search(context,principal,center,"Guest",10),[]);
 assert.deepEqual(await x.service.recent(context,principal,center),[]);
 assert.equal(await x.service.transition(context,principal,command),result);
 assert.deepEqual(x.calls,["READ","search","READ","recent","TRANSITION","transition"]);
});
void test("Guest service denial never reaches persistence",async()=>{
 const x=setup(true);
 await assert.rejects(x.service.search(context,principal,center,"Guest",10),/denied/);
 await assert.rejects(x.service.recent(context,principal,center),/denied/);
 await assert.rejects(x.service.transition(context,principal,command),/denied/);
 assert.deepEqual(x.calls,["READ","READ","TRANSITION"]);
});
