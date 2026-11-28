import {describe,it,expect,vi} from "vitest";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {HoEditorialDetailReader} from "../src/modules/piner-post/application/ho-editorial-detail-reader";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(9)),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"test@example.invalid"};
const ctx:RequestContext={requestId:parseCanonicalId<"request">(id(10)),environment:"staging",actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject}};
const row={post_id:id(1),center_id:id(2),person_id:id(3),student_id:id(4),program_key:"AFTERSCHOOL",submitted_version:7,submitted_at:"2026-11-26T00:00:00Z",submission_caption:"original",event_version:null as number|null,event_action:null as string|null,review_version:null as number|null,review_caption:null as string|null,review_order:null as string|null,position:1,attachment_id:id(5),attachment_version:2,media_asset_id:id(6)};
const second={...row,position:2,attachment_id:id(7),media_asset_id:id(8)};
const published=(r:typeof row)=>({...r,event_version:8,event_action:"PUBLISH",review_version:8,review_caption:"Reviewed",review_order:JSON.stringify([id(7),id(5)])});
function fixture(before=[row,second],after=before){
 const all=vi.fn().mockResolvedValueOnce({results:before}).mockResolvedValueOnce({results:after});
 const bind=vi.fn(()=>({all})),prepare=vi.fn(()=>({bind})),require=vi.fn().mockResolvedValue(undefined);
 const reader=new HoEditorialDetailReader({prepare} as unknown as D1Database,{require});
 return {read:()=>reader.read(ctx,principal,"HO",id(2),id(1)),require,bind,prepare};
}
describe("PAP-2400 HO current submitted detail",()=>{
 it("projects immutable pending submission and exact scoped parameters",async()=>{const h=fixture();expect(await h.read()).toMatchObject({status:"PENDING_APPROVAL",editorialVersion:7,caption:"original",selectedAttachmentIds:[id(5),id(7)]});expect(h.require).toHaveBeenCalledTimes(2);expect(h.bind).toHaveBeenCalledWith(id(1),id(2));});
 it("preserves review order and hidden prior selection",async()=>{const rows=[row,second].map(published);expect(await fixture(rows).read()).toMatchObject({status:"PUBLISHED",editorialVersion:8,caption:"Reviewed",selectedAttachmentIds:[id(7),id(5)]});expect(await fixture(rows.map(r=>({...r,event_version:9,event_action:"HIDE"}))).read()).toMatchObject({status:"HIDDEN",editorialVersion:9,selectedAttachmentIds:[id(7),id(5)]});});
 it("denies mismatched scope, missing detail and malformed revision/order",async()=>{for(const rows of [[],[{...row,center_id:id(99)}],[{...published(row),review_order:JSON.stringify([id(99)])}],[{...row,position:2}]])expect(await fixture(rows).read()).toBeNull();});
 it("denies changes between reads",async()=>{expect(await fixture([row,second],[row,second].map(published)).read()).toBeNull();});
 it("requires fresh authorization before read and readback",async()=>{const h=fixture();h.require.mockRejectedValueOnce(new Error("deny"));await expect(h.read()).rejects.toThrow("deny");expect(h.prepare).not.toHaveBeenCalled();const revoked=fixture();revoked.require.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("revoked"));await expect(revoked.read()).rejects.toThrow("revoked");expect(revoked.prepare).toHaveBeenCalledTimes(1);});
});