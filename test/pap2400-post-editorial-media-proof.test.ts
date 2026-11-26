import {describe,it,expect,vi} from "vitest";
import {EditorialMediaProof} from "../src/modules/piner-post/application/post-editorial-media-proof";
import type {EditorialScope} from "../src/modules/piner-post/application/post-editorial-contract";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const scope:EditorialScope={postId:id(1),personId:id(2),centerId:id(3),studentId:id(4),programKey:"AFTERSCHOOL"};
const media=[{attachmentId:id(5),attachmentVersion:2,mediaAssetId:id(6)}] as const;
const input={scope,submittedVersion:5,media};
const row={attachment_id:id(5),attachment_version:2,media_asset_id:id(6),bucket:"private-bucket",object_key:"piner/posts/"+id(5),
 mime_type:"image/png",byte_size:40,checksum_sha256:"a".repeat(64),storage_etag:"etag",storage_version:"ver"};
function harness(after={...row}){
 const all=vi.fn().mockResolvedValueOnce({results:[row]}).mockResolvedValueOnce({results:[after]});
 const bind=vi.fn(()=>({all})),prepare=vi.fn(()=>({bind}));
 const readPinned=vi.fn(()=>Promise.resolve(new ArrayBuffer(40)));
 const authorize=vi.fn(()=>Promise.resolve(undefined));
 const proof=new EditorialMediaProof({prepare} as unknown as D1Database,{readPinned},"private-bucket");
 return {proof,authorize,readPinned,bind,prepare};
}
describe("PAP-2400 unmounted editorial media integrity proof",()=>{
 it("reauthorizes and compares the same pinned submitted media without returning bytes",async()=>{
  const h=harness();const pins=await h.proof.verify(input,h.authorize);expect(pins).toEqual([row]);expect(Object.isFrozen(pins)).toBe(true);expect(Object.isFrozen(pins[0])).toBe(true);
  expect(h.authorize).toHaveBeenCalledTimes(2);
  expect(h.bind).toHaveBeenNthCalledWith(1,scope.postId,scope.centerId,scope.personId,scope.studentId,scope.programKey,5);
  expect(h.bind).toHaveBeenNthCalledWith(2,scope.postId,scope.centerId,scope.personId,scope.studentId,scope.programKey,5);
  expect(h.readPinned).toHaveBeenCalledWith(id(5),{mimeType:"image/png",byteSize:40,checksumSha256:"a".repeat(64)},{etag:"etag",version:"ver"});
 });
 it("denied authorization never reads storage or database",async()=>{
  const h=harness();h.authorize.mockRejectedValueOnce(new Error("denied"));
  await expect(h.proof.verify(input,h.authorize)).rejects.toThrow("denied");
  expect(h.prepare).not.toHaveBeenCalled();expect(h.readPinned).not.toHaveBeenCalled();
 });
 it("rejects revoked authorization after pin read",async()=>{
  const h=harness();h.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("revoked"));
  await expect(h.proof.verify(input,h.authorize)).rejects.toThrow("revoked");
 });
 it("rejects changed pin or asset after storage read",async()=>{
  for(const after of [{...row,storage_version:"different"},{...row,checksum_sha256:"b".repeat(64)},{...row,media_asset_id:id(99)}]){
   const h=harness(after);await expect(h.proof.verify(input,h.authorize)).rejects.toThrow("Editorial media proof conflict");
  }
 });
 it("rejects foreign/duplicate references before storage",async()=>{
  for(const bad of [[{...media[0],attachmentId:id(99)}],[media[0],media[0]]]){
   const h=harness();await expect(h.proof.verify({...input,media:bad},h.authorize)).rejects.toThrow("Editorial media proof conflict");
   expect(h.readPinned).not.toHaveBeenCalled();
  }
 });
 it("propagates failed pinned byte verification",async()=>{
  const h=harness();h.readPinned.mockRejectedValueOnce(new Error("pin mismatch"));
  await expect(h.proof.verify(input,h.authorize)).rejects.toThrow("pin mismatch");
 });
});
