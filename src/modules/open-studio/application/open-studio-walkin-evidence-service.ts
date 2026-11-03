/** PAP-1313: private evidence of PH-presented PINO e-pass message, not proof of sender identity.
 * Only authenticated, Center-scoped staff can invoke the service through a TOS transport.
 */
import {createCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {OpenStudioWalkinPassService} from "./open-studio-walkin-pass-service";

const MAX_BYTES=8*1024*1024;
type Mime="image/jpeg"|"image/png"|"image/webp";
function fail(message:string,status:400|403|409|503):never {
 const code=status===503?ErrorCode.DatabaseUnavailable:status===403?ErrorCode.AccessPermissionDenied:status===409?ErrorCode.Conflict:ErrorCode.InvalidInput;
 const category=status===503?"infrastructure":status===403?"forbidden":status===409?"conflict":"validation";
 throw new DomainError({code,message,httpStatus:status,category});
}
function sniff(bytes:Uint8Array):Mime|null {
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return "image/jpeg";
 if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))return "image/png";
 if(bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"
  &&String.fromCharCode(...bytes.slice(8,12))==="WEBP")return "image/webp";
 return null;
}
function decode(base64:unknown,mimeType:unknown):{bytes:Uint8Array;mimeType:Mime} {
 if(typeof base64!=="string"||base64.length===0||base64.length>Math.ceil(MAX_BYTES/3)*4+4
 ||base64.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))fail("Invalid e-pass image encoding",400);
 let plain:string;
 try{plain=atob(base64)}catch{return fail("Invalid e-pass image encoding",400)}
 if(plain.length===0||plain.length>MAX_BYTES)fail("e-pass image must be <=8 MB",400);
 const bytes=Uint8Array.from(plain,c=>c.charCodeAt(0));
 const actual=sniff(bytes);
 if(!actual||actual!==mimeType)fail("Unsupported or mismatched e-pass image",400);
 return {bytes,mimeType:actual};
}
export class OpenStudioWalkinEvidenceService {
 constructor(private readonly db:D1Database,private readonly bucket:R2Bucket|undefined){}
 async store(input:{
  code:string;centerId:string;actorId:string;staffMemberId:string;
  capturedWithConsent:boolean;mimeType:unknown;base64:unknown;
 },now=new Date().toISOString()){
  if(input.capturedWithConsent!==true)fail("PH consent for e-pass evidence capture is required",400);
  if(!this.bucket)fail("Private e-pass evidence storage is unavailable",503);
  const {pass}=await new OpenStudioWalkinPassService(this.db).lookup({code:input.code,centerId:input.centerId},now);
  if(pass.status!=="ASSIGNED"||!pass.parent_user_id||!pass.path_code)fail("Assigned Pass required",409);
  const {bytes,mimeType}=decode(input.base64,input.mimeType);
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes as Uint8Array<ArrayBuffer>)),v=>v.toString(16).padStart(2,"0")).join("");
  const receiptId=createCanonicalId<"walkin_evidence">();
  const objectKey="open-studio/e-pass/"+input.centerId+"/"+pass.id+"/"+receiptId;
  await this.bucket.put(objectKey,bytes,{
   httpMetadata:{contentType:mimeType,cacheControl:"private, no-store"},
   customMetadata:{sha256:digest}
  });
  try{
   const result=await this.db.prepare(
    "INSERT INTO open_studio_walkin_e_pass_evidence(id,pass_id,center_id,actor_user_id,staff_member_id,object_key,mime_type,byte_size,sha256,captured_with_consent,status,created_at,consumed_at) "+
    "SELECT ?,id,center_id,?,?,?,?,?,?,?,?,?,NULL FROM open_studio_walkin_passes WHERE id=? AND center_id=? AND status='ASSIGNED'"
   ).bind(receiptId,input.actorId,input.staffMemberId,objectKey,mimeType,bytes.byteLength,digest,1,"STORED",now,pass.id,input.centerId).run();
   if(result.meta.changes!==1)fail("Pass changed during e-pass image upload",409);
  }catch(error){
   await this.bucket.delete(objectKey).catch(()=>{});
   throw error;
  }
  return{receiptId,passId:pass.id,centerId:input.centerId,status:"STORED" as const,mimeType,byteSize:bytes.byteLength,createdAt:now};
 }
}
