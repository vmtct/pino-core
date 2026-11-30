import {expect,it,vi} from "vitest";
import {dispatchNativePersonWishCandidate as dispatch} from "../src/transport/tos/person-pls-wish-candidate";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal,StaffMemberAccessProof} from "../src/modules/access-control/domain/types";
const id=(n:number)=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const context={environment:"staging",actor:{actorType:"user",actorId:id(1)}} as RequestContext;
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(1)),staffMemberId:parseCanonicalId<"staff_member">(id(2)),externalProvider:"staff_pin",externalSubject:"qa",email:"qa@example.invalid"};
const proof:StaffMemberAccessProof={active:true,staffMemberId:parseCanonicalId<"staff_member">(id(2))};
const scope={personId:id(3),centerId:id(4),sourceType:"STUDENT_VISIT",sourceId:id(5)};
const path=(op:string)=>"pinoria/person-pls-wish/"+op;
function deps(){
 const lookup=vi.fn(()=>Promise.resolve({personId:id(3)})),quote=vi.fn(()=>Promise.resolve({status:"READY"})),draw=vi.fn<(...args:Parameters<Parameters<typeof dispatch>[0]["draw"]["draw"]>)=>Promise<{eventId:string}>>(()=>Promise.resolve({eventId:id(8)})),reveal=vi.fn(()=>Promise.resolve({eventId:id(8)}));
 return {lookup,quote,draw,reveal,d:{eligibility:{lookup},quote:{quote},draw:{draw},reveal:{reveal}} as unknown as Parameters<typeof dispatch>[0]};
}
it("isolates namespace and denies unverified actor, method and production before any provider",async()=>{
 const {d,draw}=deps(),r={path:path("draw"),method:"POST",body:{}};
 expect(await dispatch(d,context,principal,proof,{...r,path:"pinoria/pls-wish/draw"})).toBeNull();
 await expect(dispatch(d,{...context,environment:"production"},principal,proof,r)).rejects.toMatchObject({httpStatus:403});
 await expect(dispatch(d,context,principal,null,r)).rejects.toMatchObject({httpStatus:403});
 await expect(dispatch(d,context,{...principal,externalProvider:"support"},proof,r)).rejects.toMatchObject({httpStatus:403});
 await expect(dispatch(d,context,{...principal,userId:parseCanonicalId<"access_user">(id(9))},proof,r)).rejects.toMatchObject({httpStatus:403});
 await expect(dispatch(d,context,principal,proof,{...r,method:"GET"})).rejects.toMatchObject({httpStatus:405});
 expect(draw).not.toHaveBeenCalled();
});
it("forwards exact Person source and immutable hashed attempt",async()=>{
 const {d,draw}=deps(),r={path:path("draw"),method:"POST",body:{...scope,policyRevisionId:id(6),bannerRevisionId:id(7),expectedCost:10,count:2},idempotencyKey:"qa-exact"};
 await dispatch(d,context,principal,proof,r);await dispatch(d,context,principal,proof,r);
 expect(draw.mock.calls[0]).toEqual(draw.mock.calls[1]);
 const captured=draw.mock.calls[0]?.[3];
 expect(captured?.requestKeyHash).toMatch(/^[0-9a-f]{64}$/);
 expect(draw).toHaveBeenCalledWith(context,principal,proof,{...r.body,requestKeyHash:captured?.requestKeyHash});
 for(const extra of [{learnerId:id(3)},{actorId:id(1)},{sourceType:"GUEST_VISIT"},{count:11},{expectedCost:0},{sourceId:"invalid"},{entropy:0}])await expect(dispatch(d,context,principal,proof,{...r,body:{...r.body,...extra}})).rejects.toMatchObject({httpStatus:400});
 await expect(dispatch(d,context,principal,proof,{...r,idempotencyKey:" qa-exact"})).rejects.toMatchObject({httpStatus:400});
 expect(draw).toHaveBeenCalledTimes(2);
});
it("separates eligibility, typed quote and reveal, maps absent without alias",async()=>{
 const {d,lookup,quote,reveal}=deps(),person={personId:scope.personId,centerId:scope.centerId};
 await dispatch(d,context,principal,proof,{path:path("eligibility"),method:"GET",body:person});
 expect(lookup).toHaveBeenCalledWith(context,principal,proof,person);
 await dispatch(d,context,principal,proof,{path:path("quote"),method:"GET",body:scope});
 expect(quote).toHaveBeenCalledWith(context,principal,proof,scope);
 const r={path:path("reveal"),method:"GET",body:{...scope,eventId:id(8)}};
 await dispatch(d,context,principal,proof,r);
 expect(reveal).toHaveBeenCalledWith(context,principal,proof,r.body);
 reveal.mockResolvedValueOnce(null as never);
 await expect(dispatch(d,context,principal,proof,r)).rejects.toMatchObject({httpStatus:404});
 await expect(dispatch(d,context,principal,proof,{path:path("quote"),method:"GET",body:person})).rejects.toMatchObject({httpStatus:400});
});
