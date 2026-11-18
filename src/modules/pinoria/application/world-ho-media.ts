/** PAP-2139 private HO World media, existing governed asset namespace.
 * A conditional receipt fences cross-format reuse of the same key before payload creation.
 */
import {R2MediaStorage} from "../../media/infrastructure/r2/r2-media-storage";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isWorldGif,isWorldPng} from "./world-gif-validation";
type Stored=NonNullable<Awaited<ReturnType<R2MediaStorage["head"]>>>;
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"World media idempotency key was reused with a different payload",category:"conflict",httpStatus:409});}
async function digest(bytes:ArrayBuffer){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");}
async function hash(s:string){return digest(new TextEncoder().encode(s).buffer);}
export async function uploadHoWorldMedia(bucket:R2Bucket,actor:string,body:unknown,replayKey:string|undefined){
 if(!body||typeof body!=="object"||Array.isArray(body))invalid("Expected World media input");
 const b=body as Record<string,unknown>;
 if(Object.keys(b).some(k=>!["bytes","mimeType","fileName"].includes(k)))invalid("Unsupported World media field");
 const key=replayKey?.trim(),mime=b.mimeType,fileName=b.fileName;
 if(!key||key.length>200)invalid("World media idempotency key is required");
 if(mime!=="image/png"&&mime!=="image/gif")invalid("World media must be PNG or GIF");
 const ext=mime==="image/png"?"png":"gif";
 if(typeof fileName!=="string"||fileName.length<1||fileName.length>180||(/[\\/]/.test(fileName)||Array.from(fileName).some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))||!fileName.toLowerCase().endsWith("."+ext))invalid("Invalid World media filename");
 if(!(b.bytes instanceof ArrayBuffer)||b.bytes.byteLength<1||b.bytes.byteLength>8*1024*1024)invalid("World media must be between 1 byte and 8 MB");
 const bytes=b.bytes,buf=new Uint8Array(bytes);
 if(!(ext==="png"?isWorldPng(buf):isWorldGif(buf)))invalid("World media bytes do not match "+mime);
 const keyHash=await hash(key),contentSha256=await digest(bytes),fingerprint=await hash(actor+"\n"+mime+"\n"+fileName+"\n"+contentSha256);
 const prefix="pinoria/world/uploads/"+keyHash,objectKey=prefix+"."+ext,receiptKey=prefix+".receipt",storage=new R2MediaStorage(bucket);
 const meta={source:"PNR-WORLD/V1",fileName,idempotencyKeyHash:keyHash,requestFingerprint:fingerprint,contentSha256,actorUserId:actor};
 function result(stored:Stored){
  if(stored.customMetadata.source!==meta.source||stored.customMetadata.requestFingerprint!==fingerprint||stored.customMetadata.contentSha256!==contentSha256||stored.mimeType!==mime||stored.byteSize!==bytes.byteLength)conflict();
  return {objectKey:stored.objectKey,byteSize:stored.byteSize,uploadedAt:stored.uploadedAt.toISOString(),mediaType:ext==="gif"?"GIF":"PNG"};
 }
 // Existing legacy uploads used the same governed key layout. Never overwrite or reinterpret one.
 for(const format of ["png","gif","webm"]){
  const prior=await storage.head(prefix+"."+format);
  if(prior){if(format!==ext)conflict();return result(prior);}
 }
 const receiptMeta={source:"PNR-WORLD/UPLOAD-RECEIPT/V1",requestFingerprint:fingerprint};
 const receipt=await storage.putIfAbsent({objectKey:receiptKey,body:new Uint8Array(0),mimeType:"application/octet-stream",customMetadata:receiptMeta})??await storage.head(receiptKey);
 if(!receipt)throw Error("World media receipt unavailable");
 if(receipt.customMetadata.source!==receiptMeta.source||receipt.customMetadata.requestFingerprint!==fingerprint)conflict();
 // Same-key replay after a failed payload write can safely complete the original operation.
 const stored=await storage.putIfAbsent({objectKey,body:bytes,mimeType:mime,customMetadata:meta})??await storage.head(objectKey);
 if(!stored)throw Error("World media conditional write returned no object");
 return result(stored);
}
