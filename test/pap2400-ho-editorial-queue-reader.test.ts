import {describe,it,expect,vi} from "vitest";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {HoEditorialQueueReader} from "../src/modules/piner-post/application/ho-editorial-queue-reader";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(8)),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"test@example.invalid"};
const ctx:RequestContext={requestId:parseCanonicalId<"request">(id(9)),environment:"staging",actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject}};
const row={post_id:id(1),center_id:id(2),person_id:id(3),student_id:id(4),program_key:"AFTERSCHOOL",submitted_version:7,submitted_at:"2026-11-26T00:00:00Z",event_version:null as number|null,event_action:null as string|null};
function fixture(before=[row],after=before){
 const all=vi.fn().mockResolvedValueOnce({results:before}).mockResolvedValueOnce({results:after}),bind=vi.fn(()=>({all})),prepare=vi.fn(()=>({bind})),require=vi.fn().mockResolvedValue(undefined);
 return {reader:new HoEditorialQueueReader({prepare} as unknown as D1Database,{require}),require,bind,prepare};
}
describe("PAP-2400 bounded HO editorial queue",()=>{
 it("binds exact Center and filter and bounded pagination",async()=>{const h=fixture([row,{...row,post_id:id(5)}]);expect(await h.reader.list(ctx,principal,"HO",id(2),"PENDING_APPROVAL",1,0)).toMatchObject({rows:[{postId:id(1),editorialVersion:7}],hasMore:true});expect(h.bind).toHaveBeenCalledWith(id(2),"PENDING_APPROVAL","PENDING_APPROVAL","PENDING_APPROVAL",2,0);expect(h.require).toHaveBeenCalledTimes(2);});
 it("distinguishes published and hidden",async()=>{for(const [status,action] of [["PUBLISHED","REPUBLISH"],["HIDDEN","HIDE"]] as const){const h=fixture([{...row,event_action:action,event_version:9}]);expect(await h.reader.list(ctx,principal,"HO",id(2),status,5,0)).toMatchObject({rows:[{status,editorialVersion:9}],hasMore:false});}});
 it("denies foreign, duplicate or wrong status rows",async()=>{for(const rows of [[{...row,center_id:id(99)}],[row,row],[{...row,event_action:"HIDE",event_version:9}]]){const h=fixture(rows);expect(await h.reader.list(ctx,principal,"HO",id(2),"PENDING_APPROVAL",5,0)).toBeNull();}});
 it("denies changed queue or revoked authority",async()=>{const h=fixture([row],[]);expect(await h.reader.list(ctx,principal,"HO",id(2),"PENDING_APPROVAL",5,0)).toBeNull();const r=fixture();r.require.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("revoked"));await expect(r.reader.list(ctx,principal,"HO",id(2),"PENDING_APPROVAL",5,0)).rejects.toThrow("revoked");});
 it("denies invalid bounds and denies unauthorized callers before lookup",async()=>{const h=fixture();expect(await h.reader.list(ctx,principal,"HO",id(2),"PENDING_APPROVAL",51,0)).toBeNull();h.require.mockRejectedValueOnce(new Error("deny"));await expect(h.reader.list(ctx,principal,"BO",id(2),"PENDING_APPROVAL",5,0)).rejects.toThrow("deny");expect(h.prepare).not.toHaveBeenCalled();});
});