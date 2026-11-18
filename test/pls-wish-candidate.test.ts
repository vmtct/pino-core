import {expect,it,vi} from "vitest";
import {dispatchTosPlsWishCandidate} from "../src/transport/tos/pls-wish-candidate";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal,StaffMemberAccessProof} from "../src/modules/access-control/domain/types";
const id=(n:number)=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const context={environment:"staging",actor:{actorType:"user",actorId:id(1)}} as RequestContext;
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(1)),staffMemberId:parseCanonicalId<"staff_member">(id(2)),externalProvider:"cloudflare_access",externalSubject:"qa-subject",email:"qa@example.invalid"};
const proof:StaffMemberAccessProof={active:true,staffMemberId:parseCanonicalId<"staff_member">(id(2))};
const scope={centerId:id(3),learnerId:id(4)};
function deps(){
 const access={authorizeSurface:vi.fn(()=>Promise.resolve(undefined)),authorize:vi.fn(()=>Promise.resolve(undefined))};
 const quote={quote:vi.fn(()=>Promise.resolve({status:"READY"}))},draw={draw:vi.fn(()=>Promise.resolve({eventId:id(5)}))},reveal={forCommittedEvent:vi.fn(()=>Promise.resolve({eventId:id(5),policyRevisionId:id(6),highestRarity:5,mediaUrl:null}))};
 const first=vi.fn(()=>Promise.resolve({id:id(4)})),bind=vi.fn(()=>({first})),prepare=vi.fn(()=>({bind}));
 const d={access,quote,draw,reveal,db:{prepare}};
 return {d:d as unknown as Parameters<typeof dispatchTosPlsWishCandidate>[0],access,quote,draw,reveal,first,bind};
}
it("ignores legacy paths, rejects production, support, missing proof and wrong actor",async()=>{
 const {d,draw}=deps(),r={path:"pinoria/pls-wish/draw",method:"POST",body:{}};
 expect(await dispatchTosPlsWishCandidate(d,context,principal,proof,{...r,path:"pinoria/wish/draw"})).toBeNull();
 for(const [c,p,f] of [[{...context,environment:"production"},principal,proof],[context,{...principal,userId:parseCanonicalId<"access_user">(id(9))},proof],[context,principal,null],[context,{...principal,externalProvider:"support"},proof]] as const)await expect(dispatchTosPlsWishCandidate(d,c as RequestContext,p as AccessPrincipal,f,r)).rejects.toMatchObject({httpStatus:403});
 expect(draw.draw).not.toHaveBeenCalled();
});
it("decodes strict draw and quote separately, forwards verified principal and same key",async()=>{
 const {d,draw,quote}=deps();
 const r={path:"pinoria/pls-wish/draw",method:"POST",body:{...scope,policyRevisionId:id(6),bannerRevisionId:id(7),expectedCost:100,count:2},idempotencyKey:"qa-exact-key"};
 await dispatchTosPlsWishCandidate(d,context,principal,proof,r);await dispatchTosPlsWishCandidate(d,context,principal,proof,r);
 expect(draw.draw.mock.calls[0]).toEqual(draw.draw.mock.calls[1]);
 expect(await dispatchTosPlsWishCandidate(d,context,principal,proof,{path:"pinoria/pls-wish/quote",method:"GET",body:scope})).toEqual({status:200,body:{data:{status:"READY"}}});
 expect(quote.quote).toHaveBeenCalledWith(context,principal,proof,scope);
 await expect(dispatchTosPlsWishCandidate(d,context,principal,proof,{...r,body:{...r.body,rarity:5}})).rejects.toMatchObject({httpStatus:400});
});
it("reveal requires actual authorization and learner Center before committed event projection",async()=>{
 const {d,access,reveal,first,bind}=deps(),request={path:"pinoria/pls-wish/reveal",method:"GET",body:{...scope,eventId:id(5)}};
 await dispatchTosPlsWishCandidate(d,context,principal,proof,request);
 expect(access.authorize).toHaveBeenCalledWith(principal,"pinoria.wish.view",{centerId:scope.centerId});
 expect(bind).toHaveBeenCalledWith(scope.learnerId,scope.centerId);
 expect(reveal.forCommittedEvent).toHaveBeenCalledWith({...scope,eventId:id(5)});
 reveal.forCommittedEvent.mockClear();first.mockResolvedValueOnce(null as never);
 await expect(dispatchTosPlsWishCandidate(d,context,principal,proof,request)).rejects.toMatchObject({httpStatus:404});
 expect(reveal.forCommittedEvent).not.toHaveBeenCalled();
 access.authorize.mockRejectedValueOnce(Error("forbidden"));await expect(dispatchTosPlsWishCandidate(d,context,principal,proof,request)).rejects.toThrow("forbidden");
 expect(reveal.forCommittedEvent).not.toHaveBeenCalled();
});
