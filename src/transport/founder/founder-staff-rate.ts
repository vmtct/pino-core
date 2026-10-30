import type {FounderActorContext,RequestContext} from "../../app/request-context";
import {StaffPrivateDataService} from "../../app/staff-private-data-service";
import {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {StaffCompensationService} from "../../modules/workforce/application/staff-compensation-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import type {FounderRequest,FounderResponse} from "./founder-transport";

/** PAP-1108: FounderControlPlane already checked the active GLOBAL founder role.
 * This isolated staging-only route does not confer BO or TOS compensation-write powers.
 * Permission-key rehome and non-Founder HO operators remain outside this pilot route.
 */
export async function dispatchFounderStaffRate(
 env:Env, request:FounderRequest, actor:FounderActorContext, context:RequestContext,
):Promise<FounderResponse|null>{
 const path=request.path.replace(/^\/+|\/+$/g,"");
 const match=/^workforce\/staff\/([0-9a-f-]{36})\/compensation(?:\/([0-9a-f-]{36}))?$/.exec(path);
 if(!match)return null;
 if(env.APP_ENV!=="staging")return {status:404,body:{error:{code:"PLATFORM_NOT_FOUND"}},requestId:context.requestId};
 // PAP-1142: reject noncanonical route IDs as a typed 400 before parseCanonicalId can throw a TypeError/500.
 const staffSegment=match[1]??"";
 const rateSegment=match[2];
 if(!isCanonicalId(staffSegment)||(rateSegment!==undefined&&!isCanonicalId(rateSegment)))throw invalid();
 const userId=parseCanonicalId<"access_user">(actor.subject);
 const principal:AccessPrincipal={userId,staffMemberId:null,externalProvider:"support",externalSubject:actor.subject,email:actor.email??""};
 const staffId=parseCanonicalId<"staff_member">(staffSegment);
 const access=new AccessService(env.DB);
 const piiEnv=env as Env&{STAFF_REGISTRATION_PII_KEY?:string};
 const privateData=new StaffPrivateDataService(env.DB,access,piiEnv.STAFF_REGISTRATION_PII_KEY,env.STAFF_DOCUMENTS);
 const service=new StaffCompensationService(env.DB,privateData,access);
 const method=request.method.toUpperCase();
 const body=request.body===undefined?{}:request.body;
 if(method==="GET"&&!match[2])return {status:200,body:{data:await service.list(context,principal,staffId)},requestId:context.requestId};
 if(!body||typeof body!=="object"||Array.isArray(body))throw invalid();
 const payload=body as Record<string,unknown>;
 if(method==="POST"&&!match[2]){
  exact(payload,["effectiveFrom","amountMinor","note"]);
  if(typeof payload.effectiveFrom!=="string"||typeof payload.amountMinor!=="number")throw invalid();
  const note=requiredReason(payload.note);
  const data=await service.create(context,principal,staffId,{effectiveFrom:payload.effectiveFrom,amountMinor:payload.amountMinor,note});
  return {status:201,body:{data},requestId:context.requestId};
 }
 if(method==="PATCH"&&match[2]){
  exact(payload,["amountMinor","note","expectedVersion"]);
  if(typeof payload.amountMinor!=="number"||typeof payload.expectedVersion!=="number")throw invalid();
  const note=requiredReason(payload.note);
  const data=await service.correct(context,principal,staffId,parseCanonicalId<"staff_compensation">(match[2]),{amountMinor:payload.amountMinor,expectedVersion:payload.expectedVersion,...(note===undefined?{}:{note})});
  return {status:200,body:{data},requestId:context.requestId};
 }
 throw invalid();
}
function invalid(){return new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Staff rate request",category:"validation",httpStatus:400})}
function requiredReason(value:unknown):string{if(typeof value!=="string"||!value.trim()||value.trim().length>500)throw invalid();return value.trim()}
function exact(body:Record<string,unknown>,keys:string[]){if(Object.keys(body).some(key=>!keys.includes(key)))throw invalid()}
