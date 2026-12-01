import {test} from "node:test";
import assert from "node:assert/strict";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {GuestHouseVisitAdmissionCandidate,GUEST_HOUSE_VISIT_PERMISSIONS} from "../src/modules/pinoria/application/guest-house-visit-admission-candidate";
const user=createCanonicalId<"access_user">(),staff=createCanonicalId<"staff_member">(),center=createCanonicalId<"center">(),other=createCanonicalId<"center">();
const at="2026-12-01T00:00:00.000Z";
const principal:AccessPrincipal={userId:user,staffMemberId:staff,externalProvider:"local_password",externalSubject:"synthetic-subject",email:"synthetic@example.invalid"};
const ctx:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:user,subject:principal.externalSubject}};
function setup(options:{active?:boolean;staffActive?:boolean;stalePrincipal?:boolean;foreign?:boolean;surfaceDenied?:boolean;permissionDenied?:boolean;founder?:boolean}={}){
 const calls:string[]=[];
 const admission=new GuestHouseVisitAdmissionCandidate({
  access:{
   validatePrincipal:p=>{calls.push("principal");return options.stalePrincipal?Promise.reject(new Error("inactive principal")):Promise.resolve(p)},
   hasFounderCenterAuthority:(p,c)=>{calls.push("founder");assert.equal(p.userId,user);assert.equal(c,center);return Promise.resolve(options.founder===true)},
   authorizeSurface:(p,s,r,proof,t)=>{calls.push("surface");assert.equal(p.userId,user);assert.equal(s,"TOS");assert.equal(r.centerId,center);assert.equal(t,at);if(p.staffMemberId&&!options.founder)assert.equal(proof?.staffMemberId,staff);return options.surfaceDenied?Promise.reject(new Error("surface denied")):Promise.resolve()},
   authorize:(p,k,r,t)=>{calls.push(k);assert.equal(p.userId,user);assert.equal(r.centerId,center);assert.equal(t,at);return options.permissionDenied?Promise.reject(new Error("permission denied")):Promise.resolve()},
  },
  activeCenter:id=>{calls.push("center");return Promise.resolve(id===center&&options.active!==false)},
  staffProof:id=>{calls.push("staff");return Promise.resolve({staffMemberId:id,active:options.staffActive!==false})},
  assignments:{require:(id,c,t)=>{calls.push("assignment");assert.equal(id,staff);assert.equal(c,center);assert.equal(t,at);return options.foreign?Promise.reject(new Error("assignment denied")):Promise.resolve()}},
 },()=>new Date(at));
 return {calls,admission};
}
void test("read, transition and replay require exact current canonical feature permission",async()=>{
 for(const op of ["READ","TRANSITION","REPLAY"] as const){
  const x=setup();await x.admission.authorize(ctx,principal,center,op);
  assert.deepEqual(x.calls,["principal","center","founder","staff","assignment","surface",GUEST_HOUSE_VISIT_PERMISSIONS[op]]);
 }
});
void test("mismatched subject, actor, support and non-development fail before reading authority",async()=>{
 const x=setup();const actor=ctx.actor!;assert.equal(actor.actorType,"user");
 for(const c of [{...ctx,environment:"staging" as const},{...ctx,actor:{...actor,subject:"other"}},{...ctx,actor:{...actor,actorId:createCanonicalId<"access_user">()}},{...ctx,actor:undefined}]){
  await assert.rejects(x.admission.authorize(c as RequestContext,principal,center,"READ"));
 }
 await assert.rejects(x.admission.authorize(ctx,{...principal,externalProvider:"support"},center,"READ"));
 assert.deepEqual(x.calls,[]);
});
void test("current principal, active Center and live Staff proof are independently mandatory",async()=>{
 for(const [options,expected] of [[{stalePrincipal:true},["principal"]],[{active:false},["principal","center"]],[{staffActive:false},["principal","center","founder","staff"]]] as const){
  const x=setup(options);await assert.rejects(x.admission.authorize(ctx,principal,center,"TRANSITION"));assert.deepEqual(x.calls,expected);
 }
 const x=setup();await assert.rejects(x.admission.authorize(ctx,principal,other,"REPLAY"));assert.deepEqual(x.calls,["principal","center"]);
});
void test("missing exact assignment, TOS authority or feature permission never passes",async()=>{
 for(const op of ["TRANSITION","REPLAY"] as const){
  const a=setup({foreign:true});await assert.rejects(a.admission.authorize(ctx,principal,center,op));assert.deepEqual(a.calls,["principal","center","founder","staff","assignment"]);
  const s=setup({surfaceDenied:true});await assert.rejects(s.admission.authorize(ctx,principal,center,op));assert.equal(s.calls.at(-1),"surface");
  const p=setup({permissionDenied:true});await assert.rejects(p.admission.authorize(ctx,principal,center,op));assert.equal(p.calls.at(-1),GUEST_HOUSE_VISIT_PERMISSIONS[op]);
 }
});
void test("unlinked non-Founder is denied before surface and feature checks",async()=>{
 const x=setup({permissionDenied:true});await assert.rejects(x.admission.authorize(ctx,{...principal,staffMemberId:null},center,"REPLAY"));assert.deepEqual(x.calls,["principal","center","founder"]);
});

void test("canonical Founder selected-Center authority is explicit and does not create a Staff identity",async()=>{
 for(const op of ["READ","TRANSITION","REPLAY"] as const){
  const x=setup({founder:true});
  await x.admission.authorize(ctx,{...principal,staffMemberId:null},center,op);
  assert.deepEqual(x.calls,["principal","center","founder","surface"]);
 }
 const x=setup({founder:true,surfaceDenied:true});
 await assert.rejects(x.admission.authorize(ctx,{...principal,staffMemberId:null},center,"TRANSITION"));
 const wrong=setup({founder:true});
 await assert.rejects(wrong.admission.authorize(ctx,{...principal,staffMemberId:null},other,"READ"));
 assert.deepEqual(wrong.calls,["principal","center"]);
 const linked=setup({founder:true});
 await linked.admission.authorize(ctx,principal,center,"READ");
 assert.deepEqual(linked.calls,["principal","center","founder","surface"]);
});
