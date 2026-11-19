/** PAP-2173: server-only protected Post bytes, no public URL or client-supplied key. */
import {isCanonicalId} from "../../../../platform/ids/canonical-id";
import {DomainError} from "../../../../platform/errors/domain-error";
import {ErrorCode} from "../../../../platform/errors/error-codes";
import {R2ProtectedMemberMediaStorage} from "../../../media/infrastructure/r2/r2-protected-member-media-storage";
import {POST_MEDIA_MAX_BYTES,verifyPostImage,verifyStoredPostImage,type VerifiedPostImage} from "../../application/post-image-integrity";

export type PostStoragePin={etag:string;version:string};
function conflict():never {throw new DomainError({code:ErrorCode.Conflict,message:"Post image storage integrity conflict",category:"conflict",httpStatus:409});}
function key(attachmentId:string){if(!isCanonicalId(attachmentId))conflict();return "piner/posts/"+attachmentId;}
/** Caller must authorize and load a current server reservation BEFORE calling.
 * Failed or ambiguous writes remain private; only terminal reference-aware cleanup may delete.
 */
export class R2PostAttachmentStorage {
 private readonly reader:R2ProtectedMemberMediaStorage;
 constructor(private readonly bucket:R2Bucket){this.reader=new R2ProtectedMemberMediaStorage(bucket);}
 async putReserved(attachmentId:string,expected:VerifiedPostImage,input:ArrayBuffer):Promise<PostStoragePin>{
  const objectKey=key(attachmentId);
  if(input.byteLength>POST_MEDIA_MAX_BYTES || input.byteLength!==expected.byteSize)conflict();
  const bytes=input.slice(0),verified=await verifyPostImage(bytes,expected.mimeType);
  if(verified.checksumSha256!==expected.checksumSha256)conflict();
  const stored=await this.bucket.put(objectKey,bytes,{
   onlyIf:{etagDoesNotMatch:"*"},sha256:verified.checksumSha256,
   httpMetadata:{contentType:verified.mimeType,cacheControl:"private, no-store"},
  });
  const current=await this.reader.get(objectKey);
  if(!current)conflict();
  if(stored&&(stored.etag!==current.etag||stored.version!==current.version)){
    await current.body.cancel().catch(()=>undefined);conflict();
  }
  await verifyStoredPostImage(current,expected);
  return {etag:current.etag,version:current.version};
 }
 async readPinned(attachmentId:string,expected:VerifiedPostImage,pin:PostStoragePin):Promise<ArrayBuffer>{
  const current=await this.reader.get(key(attachmentId));
  if(!current)conflict();
  if(!pin.etag||!pin.version||current.etag!==pin.etag||current.version!==pin.version){
    await current.body.cancel().catch(()=>undefined);conflict();
  }
  return verifyStoredPostImage(current,expected);
 }

 /** Internal cleanup port only; lifecycle authority must prove terminal state,
  * grace, no canonical reference, and exclusive namespace before calling.
  * A missing object is a no-op; future sweeps still reconcile late writes.
  */
 async deleteAbandoned(attachmentId:string):Promise<boolean>{
  const objectKey=key(attachmentId);
  if(!await this.bucket.head(objectKey))return false;
  await this.bucket.delete(objectKey);
  return true;
 }

}