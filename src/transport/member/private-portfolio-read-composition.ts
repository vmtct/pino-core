/** PAP-2388 / PAP-2391: private read composition, not a mounted route.
 * Caller must be the admitted member transport. Never call from public Core fetch.
 * No new auth, credential, grant or service-binding admission is created here.
 */
import type {ParentAuthService} from "../../modules/identity/application/parent-auth-service";
import {createMyTimePortfolioPersonScopeLoader} from "../../modules/identity/application/mytime-portfolio-person-session-scope";
import {createAfterschoolPortfolioScopeLoader} from "../../modules/piner-post/application/afterschool-portfolio-session-scope";
import type {MemberPortfolioPublicationReader,PortfolioPageCursor} from "../../modules/piner-post/application/member-portfolio-publication-reader";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";

type Auth=Pick<ParentAuthService,"validateParentSession"|"getParentSessionSummary">;
type Reader=Pick<MemberPortfolioPublicationReader,"read"|"readMedia"|"listAfterschool"|"listMyTime">;
type Storage=Parameters<MemberPortfolioPublicationReader["readMedia"]>[2];
type Selection={programKey:"AFTERSCHOOL";studentId:string}|{programKey:"MYTIME"};
type Operation={kind:"list";limit:number;cursor:PortfolioPageCursor|null}|{kind:"detail";postId:string}|{kind:"media";postId:string;attachmentId:string;editorialVersion:number};
const noStore={"cache-control":"no-store","x-content-type-options":"nosniff"};
function error(status:number,message:string){return Response.json({error:{message}},{status,headers:noStore});}
function record(value:unknown):value is Record<string,unknown>{return typeof value==="object"&&value!==null&&!Array.isArray(value);}
function keys(value:Record<string,unknown>,expected:string[]){return Object.keys(value).length===expected.length&&expected.every(k=>Object.hasOwn(value,k));}
function canonical(value:unknown):value is string{return typeof value==="string"&&isCanonicalId(value);}
function version(value:unknown):value is number{return typeof value==="number"&&Number.isSafeInteger(value)&&value>=2;}
function instant(value:unknown):value is string{return typeof value==="string"&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;}
function selection(value:unknown):Selection|null{
 if(!record(value))return null;
 if(value.programKey==="AFTERSCHOOL"&&keys(value,["programKey","studentId"])&&canonical(value.studentId))return {programKey:"AFTERSCHOOL",studentId:value.studentId};
 if(value.programKey==="MYTIME"&&keys(value,["programKey"]))return {programKey:"MYTIME"};
 return null;
}
function operation(value:unknown):Operation|null{
 if(!record(value))return null;
 if(value.kind==="detail"&&keys(value,["kind","postId"])&&canonical(value.postId))return {kind:"detail",postId:value.postId};
 if(value.kind==="media"&&keys(value,["kind","postId","attachmentId","editorialVersion"])&&canonical(value.postId)&&canonical(value.attachmentId)&&version(value.editorialVersion))
  return {kind:"media",postId:value.postId,attachmentId:value.attachmentId,editorialVersion:value.editorialVersion};
 if(value.kind!=="list"||!keys(value,["kind","limit","cursor"])||typeof value.limit!=="number"||!Number.isSafeInteger(value.limit)||value.limit<1||value.limit>10)return null;
 const c=value.cursor;
 if(c===null)return {kind:"list",limit:value.limit,cursor:null};
 if(!record(c)||!keys(c,["postId","occurredAt","editorialVersion"])||!canonical(c.postId)||!instant(c.occurredAt)||!version(c.editorialVersion))return null;
 return {kind:"list",limit:value.limit,cursor:{postId:c.postId,occurredAt:c.occurredAt,editorialVersion:c.editorialVersion}};
}
function invalidSession(cause:unknown){
 return cause instanceof DomainError&&(cause.code===ErrorCode.ParentAuthSessionInvalid||cause.code===ErrorCode.ParentAuthSessionExpired||cause.code===ErrorCode.ParentAuthSessionRevoked);
}
export function isPrivatePortfolioRead(rawSelection:unknown,rawOperation:unknown):boolean{
 return selection(rawSelection)!==null&&operation(rawOperation)!==null;
}
export function createPrivatePortfolioReadComposition(db:D1Database,auth:Auth,reader:Reader,storage:Storage,expectedBucket:string,clock:()=>Date=()=>new Date()){
 return async(request:Request,rawSelection:unknown,rawOperation:unknown):Promise<Response>=>{
  if(request.method!=="GET")return error(405,"Method not allowed");
  const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization")??"")?.[1];
  if(!token)return error(401,"Member authentication required");
  const target=selection(rawSelection),op=operation(rawOperation);
  if(!target||!op)return error(400,"Invalid portfolio read");
  try{
   const load=target.programKey==="AFTERSCHOOL"?createAfterschoolPortfolioScopeLoader(db,auth,token,{studentId:target.studentId},clock):createMyTimePortfolioPersonScopeLoader(db,auth,token,clock);
   if(op.kind==="list"){
    const data=target.programKey==="AFTERSCHOOL"
     ?await reader.listAfterschool(createAfterschoolPortfolioScopeLoader(db,auth,token,{studentId:target.studentId},clock),op.limit,op.cursor)
     :await reader.listMyTime(createMyTimePortfolioPersonScopeLoader(db,auth,token,clock),op.limit,op.cursor);
    return data===null?error(404,"Portfolio unavailable"):Response.json({data},{headers:noStore});
   }
   if(op.kind==="detail"){
    const data=await reader.read(op.postId,load);
    return data===null?error(404,"Portfolio unavailable"):Response.json({data},{headers:noStore});
   }
   const media=await reader.readMedia({postId:op.postId,attachmentId:op.attachmentId,editorialVersion:op.editorialVersion},load,storage,expectedBucket);
   return media===null?error(404,"Portfolio unavailable"):new Response(media.bytes,{headers:{...noStore,"content-type":media.mimeType}});
  }catch(cause){
   if(invalidSession(cause))return error(401,"Member authentication required");
   throw cause;
  }
 };
}
