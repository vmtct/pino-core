import type { RequestContext } from "../../../app/request-context";
import { AccessPolicyService } from "../../../modules/access-policy/application/access-policy-service";
import { BookingService } from "../../../modules/booking/application/booking-service";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";

export async function bookings(request:Request,env:Env,context:RequestContext):Promise<Response>{
  const token=request.headers.get("authorization")?.replace(/^Bearer /,"")??null;
  const parent=await new ParentAuthService(env.DB).authenticate(token);const url=new URL(request.url);
  if(request.method==="POST"&&url.pathname==="/v1/booking-decisions/evaluate"){
    const body=await bodyOf(request);const studentId=id(body.studentId,"student");const sessionId=id(body.sessionId,"session");await guardian(env.DB,parent.parentId,studentId);
    return Response.json({decision:await new AccessPolicyService(env.DB).evaluate(studentId,sessionId)},{headers:{"cache-control":"no-store"}});
  }
  if(request.method==="POST"&&url.pathname==="/v1/bookings"){
    const key=request.headers.get("idempotency-key");if(!key)throw invalid();const body=await bodyOf(request);const result=await new BookingService(env.DB).create(context,{parentId:parent.parentId,studentId:id(body.studentId,"student"),sessionId:id(body.sessionId,"session")},key);
    return Response.json({booking:result},{status:201,headers:{"cache-control":"no-store"}});
  }
  const match=/^\/v1\/bookings\/([^/]+)\/cancel$/.exec(url.pathname);
  if(request.method==="POST"&&match){const key=request.headers.get("idempotency-key");if(!key)throw invalid();await new BookingService(env.DB).cancel(context,{parentId:parent.parentId,bookingId:parseCanonicalId<"booking">(match[1]!)},key);return new Response(null,{status:204,headers:{"cache-control":"no-store"}});}
  throw new DomainError({code:ErrorCode.NotFound,message:"The requested resource was not found",category:"not_found",httpStatus:404});
}
async function bodyOf(request:Request):Promise<Record<string,unknown>>{const length=Number(request.headers.get("content-length"));if(!Number.isFinite(length)||length<=0||length>16_384)throw invalid();const body=await request.json().catch(()=>null);if(!body||typeof body!=="object")throw invalid();return body as Record<string,unknown>;}
function id<T extends string>(value:unknown,type:T){void type;if(typeof value!=="string")throw invalid();try{return parseCanonicalId<T>(value);}catch{throw invalid();}}
async function guardian(db:D1Database,parentId:string,studentId:string):Promise<void>{if(!(await db.prepare(`SELECT 1 FROM guardian_relationships WHERE parent_id=? AND student_id=? AND revoked_at IS NULL`).bind(parentId,studentId).first()))throw new DomainError({code:ErrorCode.Unauthorized,message:"An active Guardian Relationship is required",category:"forbidden",httpStatus:403});}
function invalid():DomainError{return new DomainError({code:ErrorCode.InvalidInput,message:"The request contains invalid data",category:"validation",httpStatus:400});}
