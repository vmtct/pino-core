import {describe,it,expect,vi} from "vitest";
import {MemberPortfolioPublicationReader} from "../src/modules/piner-post/application/member-portfolio-publication-reader";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const scope={programKey:"AFTERSCHOOL" as const,studentId:id(1),personId:id(2)};
const row={post_id:id(4),subject_person_id:id(2),student_id:id(1) as string|null,center_id:id(3),program_key:"AFTERSCHOOL",submitted_version:7,editorial_version:8,caption:"Synthetic",occurred_at:"2026-11-26T12:00:00.000Z",media_order_json:JSON.stringify([id(5)]),position:1,source_position:2,attachment_id:id(5),attachment_version:2,media_asset_id:id(6),source_attachment_id:id(5),source_attachment_version:2,source_asset_id:id(6)};
function harness(before=[row],after=[row]){
 const all=vi.fn().mockResolvedValueOnce({results:before}).mockResolvedValueOnce({results:after});
 const bind=vi.fn(()=>({all})),prepare=vi.fn<(sql:string)=>{bind:typeof bind}>(()=>({bind}));
 const reader=new MemberPortfolioPublicationReader({prepare} as unknown as D1Database);
 return {reader,bind,prepare};
}
describe("PAP-2388 unmounted publication query",()=>{
 it("scopes both queries and projects only reader-safe fields",async()=>{const h=harness();const auth=vi.fn(()=>Promise.resolve(scope));expect(await h.reader.read(id(4),auth)).toEqual({postId:id(4),editorialVersion:8,caption:row.caption,occurredAt:row.occurred_at,media:[{attachmentId:id(5),position:1}]});expect(auth).toHaveBeenCalledTimes(2);expect(h.bind).toHaveBeenNthCalledWith(1,id(4),id(2),id(1),"AFTERSCHOOL");expect(h.bind).toHaveBeenNthCalledWith(2,id(4),id(2),id(1),"AFTERSCHOOL");expect(h.prepare.mock.calls[0]?.[0]).toContain("piner_post_current_publication");});
 it("reads historical Center without a selected Center entitlement",async()=>{const historical={...row,center_id:id(99)};const h=harness([historical],[historical]);expect((await h.reader.read(id(4),()=>Promise.resolve(scope)))?.postId).toBe(id(4));expect(h.prepare.mock.calls[0]?.[0]).not.toContain("p.center_id=?");});
 it("denies invalid ID or absent scope before query",async()=>{const h=harness();expect(await h.reader.read("bad",()=>Promise.resolve(scope))).toBeNull();expect(await h.reader.read(id(4),()=>Promise.resolve(null))).toBeNull();expect(h.prepare).not.toHaveBeenCalled();});
 it("stops on revoked or switched scope before second query",async()=>{for(const next of [null,{...scope,personId:id(9)}]){const h=harness();const auth=vi.fn().mockResolvedValueOnce(scope).mockResolvedValueOnce(next);expect(await h.reader.read(id(4),auth)).toBeNull();expect(h.prepare).toHaveBeenCalledTimes(1);}});
 it("denies Hide, revision change, wrong post or source mismatch",async()=>{for(const after of [[],[{...row,editorial_version:9}],[{...row,post_id:id(9)}],[{...row,source_asset_id:id(9)}]]){const h=harness([row],after);expect(await h.reader.read(id(4),()=>Promise.resolve(scope))).toBeNull();}});
 it("rejects incomplete ordered snapshot",async()=>{const h=harness([{...row,media_order_json:JSON.stringify([id(5),id(7)])}]);expect(await h.reader.read(id(4),()=>Promise.resolve(scope))).toBeNull();expect(h.prepare).toHaveBeenCalledTimes(1);});
 it("requires exact MyTime self post and null Student",async()=>{const r={...row,student_id:null,program_key:"MYTIME"};const h=harness([r],[r]);const self={programKey:"MYTIME" as const,personId:id(2),centerId:id(3),postId:id(4)};expect((await h.reader.read(id(4),()=>Promise.resolve(self)))?.postId).toBe(id(4));expect(h.bind).toHaveBeenCalledWith(id(4),id(2),null,"MYTIME");});
});