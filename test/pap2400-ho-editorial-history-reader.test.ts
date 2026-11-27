import {describe,it,expect,vi} from "vitest";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {HoEditorialHistoryReader} from "../src/modules/piner-post/application/ho-editorial-history-reader";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(8)),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"test@example.invalid"};
const ctx:RequestContext={requestId:parseCanonicalId<"request">(id(9)),environment:"staging",actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject}};
const row={post_id:id(1),center_id:id(2),actor_id:id(8),action:"PUBLISH",submitted_version:7,decision_version:8,occurred_at:"2026-11-26T00:00:00Z",reason:null as string|null};
const returned={...row,action:"RETURN",submitted_version:3,decision_version:4,reason:"Please revise"};
function fixture(before=[row,returned],after=before){
 const all=vi.fn().mockResolvedValueOnce({results:before}).mockResolvedValueOnce({results:after}),bind=vi.fn(()=>({all})),prepare=vi.fn(()=>({bind})),require=vi.fn().mockResolvedValue(undefined);
 return {reader:new HoEditorialHistoryReader({prepare} as unknown as D1Database,{require}),require,bind,prepare};
}
describe("PAP-2400 HO editorial decision history",()=>{
 it("projects exact ordered immutable decisions with bounded pagination",async()=>{const h=fixture();expect(await h.reader.list(ctx,principal,"HO",id(2),id(1),1,0)).toEqual({rows:[{postId:id(1),centerId:id(2),actorId:id(8),action:"PUBLISH",submittedVersion:7,decisionVersion:8,occurredAt:row.occurred_at,returnReason:null}],hasMore:true});expect(h.bind).toHaveBeenCalledWith(id(1),id(2),id(1),id(2),2,0);expect(h.require).toHaveBeenCalledTimes(2);});
 it("preserves Return reason",async()=>{const h=fixture([returned]);expect(await h.reader.list(ctx,principal,"HO",id(2),id(1),5,0)).toMatchObject({rows:[{action:"RETURN",returnReason:"Please revise"}],hasMore:false});});
 it("rejects foreign, invalid, duplicate and unordered decisions",async()=>{for(const rows of [[{...row,center_id:id(99)}],[{...returned,decision_version:5}],[row,row],[returned,row]]){const h=fixture(rows);expect(await h.reader.list(ctx,principal,"HO",id(2),id(1),5,0)).toBeNull();}});
 it("denies changed snapshot or revoked read",async()=>{const h=fixture([row],[]);expect(await h.reader.list(ctx,principal,"HO",id(2),id(1),5,0)).toBeNull();const r=fixture();r.require.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("revoked"));await expect(r.reader.list(ctx,principal,"HO",id(2),id(1),5,0)).rejects.toThrow("revoked");});
 it("denies invalid bounds and unauthorized caller before lookup",async()=>{const h=fixture();expect(await h.reader.list(ctx,principal,"HO",id(2),id(1),51,0)).toBeNull();h.require.mockRejectedValueOnce(new Error("deny"));await expect(h.reader.list(ctx,principal,"BO",id(2),id(1),5,0)).rejects.toThrow("deny");expect(h.prepare).not.toHaveBeenCalled();});
});