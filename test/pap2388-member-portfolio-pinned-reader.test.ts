import {describe,it,expect,vi} from "vitest";
import {MemberPortfolioPublicationReader} from "../src/modules/piner-post/application/member-portfolio-publication-reader";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const scope={programKey:"AFTERSCHOOL" as const,studentId:id(1),personId:id(2),centerId:id(3)};
const request={postId:id(4),editorialVersion:8,attachmentId:id(5)};
const sha="a".repeat(64),bucket="private-bucket",key="piner/posts/"+id(5);
const row={post_id:id(4),subject_person_id:id(2),student_id:id(1),center_id:id(3),program_key:"AFTERSCHOOL",submitted_version:7,editorial_version:8,caption:"Synthetic",occurred_at:"2026-11-26T12:00:00.000Z",media_order_json:JSON.stringify([id(5)]),position:1,source_position:2,attachment_id:id(5),attachment_version:2,media_asset_id:id(6),source_attachment_id:id(5),source_attachment_version:2,source_asset_id:id(6),attachment_state:"READY",bucket,object_key:key,mime_type:"image/png",byte_size:20,checksum_sha256:sha,storage_etag:"etag",storage_version:"v1",provider:"r2",delivery_class:"PROTECTED_MEMBER",asset_status:"ready",asset_bucket:bucket,asset_object_key:key,asset_mime_type:"image/png",asset_byte_size:20,asset_checksum_sha256:sha};
function harness(before=[row],after=[row]){
 const all=vi.fn().mockResolvedValueOnce({results:before}).mockResolvedValueOnce({results:after});
 const bind=vi.fn(()=>({all})),prepare=vi.fn(()=>({bind}));
 const reader=new MemberPortfolioPublicationReader({prepare} as unknown as D1Database);
 const bytes=new ArrayBuffer(20),storage={readPinned:vi.fn().mockResolvedValue(bytes)};
 const auth=vi.fn<()=>Promise<typeof scope|null>>().mockResolvedValue(scope);
 return {reader,storage,auth,bytes,bind};
}
describe("PAP-2388 unmounted pinned reader",()=>{
 it("checks exact scope and publication before and after the existing pinned verifier",async()=>{const h=harness();expect(await h.reader.readMedia(request,h.auth,h.storage,bucket)).toEqual({bytes:h.bytes,mimeType:"image/png"});expect(h.auth).toHaveBeenCalledTimes(2);expect(h.bind).toHaveBeenNthCalledWith(1,id(4),id(2),id(3),id(1),"AFTERSCHOOL");expect(h.storage.readPinned).toHaveBeenCalledExactlyOnceWith(id(5),{mimeType:"image/png",byteSize:20,checksumSha256:sha},{etag:"etag",version:"v1"});});
 it("does not call storage on hidden, wrong revision or foreign attachment",async()=>{for(const [h,r] of [[harness([]),request],[harness(),{...request,editorialVersion:7}],[harness(),{...request,attachmentId:id(9)}]] as const){expect(await h.reader.readMedia(r,h.auth,h.storage,bucket)).toBeNull();expect(h.storage.readPinned).not.toHaveBeenCalled();}});
 it("does not return bytes after revocation or hide",async()=>{const h=harness();h.auth.mockResolvedValueOnce(scope).mockResolvedValueOnce(null);expect(await h.reader.readMedia(request,h.auth,h.storage,bucket)).toBeNull();const hidden=harness([row],[]);expect(await hidden.reader.readMedia(request,hidden.auth,hidden.storage,bucket)).toBeNull();});
 it("denies changed storage pins or member scope",async()=>{const h=harness([row],[{...row,storage_version:"v2"}]);expect(await h.reader.readMedia(request,h.auth,h.storage,bucket)).toBeNull();const s=harness();s.auth.mockResolvedValueOnce(scope).mockResolvedValueOnce({...scope,personId:id(9)});expect(await s.reader.readMedia(request,s.auth,s.storage,bucket)).toBeNull();});
 it("propagates pinned verifier failure and denies wrong byte length",async()=>{const h=harness();h.storage.readPinned.mockRejectedValue(new Error("stale pin"));await expect(h.reader.readMedia(request,h.auth,h.storage,bucket)).rejects.toThrow("stale pin");const short=harness();short.storage.readPinned.mockResolvedValue(new ArrayBuffer(19));expect(await short.reader.readMedia(request,short.auth,short.storage,bucket)).toBeNull();});
});