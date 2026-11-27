/** PAP-2287 PLT-LEAD — private BO aggregate transport; no public URL or new grant. */
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { LeadHouseholdCommandService, leadReceiptKeyHash } from "../../modules/acquisition/application/lead-household-command-service";
import {submitHouseholdManualIntake,recoverHouseholdManualIntake,ManualIntakePrewriteRejection} from "../../modules/acquisition/application/lead-household-manual-intake";
import { recoverLeadReceipt } from "../../modules/acquisition/application/lead-household-recovery";
import { isHouseholdIntentAction, transitionHouseholdIntent, recoverHouseholdIntent } from "../../modules/acquisition/application/lead-household-intent-service";
import { LeadHouseholdReadService, type LeadListInput } from "../../modules/acquisition/application/lead-household-read-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { AcquisitionLeadService } from "../../modules/acquisition/application/acquisition-lead-service";
import { expectedLeadVersion } from "../../modules/acquisition/domain/lead-household";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";
import type { AcquisitionDispatchResult } from "./acquisition-transport";
function invalid():never {throw new DomainError({code:ErrorCode.AcquisitionInvalidInput,message:"Invalid household request",category:"validation",httpStatus:400});}
function deny():never {throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Lead access denied",category:"forbidden",httpStatus:403});}
function missing():never {throw new DomainError({code:ErrorCode.NotFound,message:"Lead operation not found",category:"not_found",httpStatus:404});}
function exact(body:unknown,keys:readonly string[]):Record<string,unknown>{
  if(body===undefined)return {};
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(k=>!keys.includes(k)))invalid();
  return body as Record<string,unknown>;
}
function opt<T extends string>(v:unknown,allowed:readonly T[]):T|undefined {if(v===undefined)return undefined;if(typeof v!=="string"||!allowed.includes(v as T))invalid();return v as T;}
function str(v:unknown):string {if(typeof v!=="string")invalid();return v;}
function limit(v:unknown):number|undefined {if(v===undefined)return undefined;if(typeof v!=="number"||!Number.isSafeInteger(v)||v<1||v>100)invalid();return v;}
function listBody(raw:unknown):LeadListInput{
  const b=exact(raw,["q","status","program","path","sort","limit","cursor"]);
  const result:LeadListInput={};
  if(b.q!==undefined)result.q=str(b.q);
  const status=opt(b.status,["ACTIVE","ARCHIVED"] as const);if(status!==undefined)result.status=status;
  const program=opt(b.program,["AFTERSCHOOL","MYTIME"] as const);if(program!==undefined)result.program=program;
  const path=opt(b.path,["ART","PIANO"] as const);if(path!==undefined)result.path=path;
  const sort=opt(b.sort,["UPDATED_DESC","CREATED_DESC"] as const);if(sort!==undefined)result.sort=sort;
  const n=limit(b.limit);if(n!==undefined)result.limit=n;
  if(b.cursor!==undefined)result.cursor=str(b.cursor);
  return result;
}
async function derive(pepper:string|undefined,environment:string,domain:string,principal:string):Promise<string>{
  if(typeof pepper!=="string"||new TextEncoder().encode(pepper).length<32)throw new DomainError({code:ErrorCode.AccessStaffPasswordConfigurationUnavailable,message:"Lead configuration unavailable",category:"infrastructure",httpStatus:503});
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(pepper),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const result=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(JSON.stringify(["pino.acquisition.household.v1",environment,domain,principal])));
  return Array.from(new Uint8Array(result),v=>v.toString(16).padStart(2,"0")).join("");
}
function ok(data:unknown,status=200):AcquisitionDispatchResult{return {status,body:{data}};}
export async function dispatchLeadHouseholdTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<AcquisitionDispatchResult|null>{
  const path=request.path.replace(/^\/+|\/+$/g,""),method=request.method.toUpperCase();
  if(path!=="acquisition/households"&&!path.startsWith("acquisition/households/"))return null;
  if(env.APP_ENV!=="development"&&env.APP_ENV!=="staging")missing();
  if(context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support)deny();
  if(request.resource&&Object.keys(request.resource).length)invalid();
  const scope=await access.getAuthorizedBoFeatureCenterScope(principal,"acquisition.lead.manage");
  const reader=()=>derive(env.STAFF_PASSWORD_PEPPER,env.APP_ENV,"cursor",principal.userId).then(key=>new LeadHouseholdReadService(env.DB,key,true));
  const commands=()=>derive(env.STAFF_PASSWORD_PEPPER,env.APP_ENV,"receipt",principal.userId).then(key=>new LeadHouseholdCommandService(env.DB,key));
  if(method==="POST"&&path==="acquisition/households/recovery")return ok(await recoverLeadReceipt(env.DB,context,scope,request.body));
  if(method==="GET"&&path==="acquisition/households/manual-centers"){exact(request.body,[]);return ok(await new AcquisitionLeadService(env.DB).listCenters(scope.global?null:scope.centerIds.map(id=>parseCanonicalId<"center">(id))));}
  if(method==="POST"&&path==="acquisition/households/manual-intake/recovery")return ok(await recoverHouseholdManualIntake(env.DB,context,scope,request.body));
  if(method==="POST"&&path==="acquisition/households/manual-intake"){
    const b=exact(request.body,["centerId","phone","sourceBrand","intentKind","childAge"]);
    const centerId=parseCanonicalId<"center">(str(b.centerId));
    const key=request.idempotencyKey;
    if(typeof key!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(key))invalid();
    const rejected=()=>ok({centerId,key,outcome:"NOT_COMMITTED"},422);
    try{
      await access.authorizeSurface(principal,"BO",{centerId});
      await access.authorize(principal,"acquisition.lead.manage",{centerId});
    }catch(error){if(error instanceof DomainError&&error.httpStatus===403)return rejected();throw error;}
    const secret=await derive(env.STAFF_PASSWORD_PEPPER,env.APP_ENV,"manual-intake",principal.userId);
    try{return ok(await submitHouseholdManualIntake(env.DB,context,scope,secret,key,b),201);}
    catch(error){if(error instanceof ManualIntakePrewriteRejection)return rejected();throw error;}
  }
  // Private RPC POST search keeps phone/name out of URL and does not mutate.
  if(method==="POST"&&path==="acquisition/households/search")return ok(await (await reader()).list(scope,listBody(request.body)));
  if(method==="POST"&&path==="acquisition/households"){
    const b=exact(request.body,["contact","members","primaryMemberIndex"]);
    if(b.members!==undefined&&!Array.isArray(b.members))invalid();
    if(b.primaryMemberIndex!==undefined&&b.primaryMemberIndex!==null&&(typeof b.primaryMemberIndex!=="number"||!Number.isSafeInteger(b.primaryMemberIndex)))invalid();
    const result=await (await commands()).createOrReuse(context,scope,{idempotencyKey:str(request.idempotencyKey),contact:b.contact,...(b.members===undefined?{}:{members:b.members as unknown[]}),...(b.primaryMemberIndex===undefined?{}:{primaryMemberIndex:b.primaryMemberIndex})});
    return ok(result,result.created?201:200);
  }
  const parts=path.split("/");
  const id=parts[2];
  if(!id||!isCanonicalId(id))missing();
  const action=parts.slice(3).join("/");
  if(method==="GET"&&!action){exact(request.body,[]);return ok(await (await reader()).get(scope,id));}
  if(method==="GET"&&action==="history"){
    const b=exact(request.body,["limit","cursor"]);
    const n=limit(b.limit);return ok(await (await reader()).history(scope,id,{...(n===undefined?{}:{limit:n}),...(b.cursor===undefined?{}:{cursor:str(b.cursor)})}));
  }
  if(method!=="POST")missing();
  const base=(b:Record<string,unknown>)=>({expectedVersion:b.expectedVersion,idempotencyKey:str(request.idempotencyKey)});
  if(action==="archive"){
    const b=exact(request.body,["expectedVersion","reason"]),version=expectedLeadVersion(b.expectedVersion),reason=str(b.reason).trim(),key=str(request.idempotencyKey).trim();
    if(!reason||reason.length>240||!key||key.length>256)invalid();
    const read=await reader();const lead=await read.get(scope,id);
    const idempotencyKeyHash=await leadReceiptKeyHash(env.APP_ENV,principal.userId,"ARCHIVE:"+id,key);
    const requestFingerprint=await derive(env.STAFF_PASSWORD_PEPPER,env.APP_ENV,"archive-payload",JSON.stringify([principal.userId,id,version,reason]));
    const center=lead.centerId;
    if(!scope.global&&!center)missing();
    const result=await new AcquisitionLeadService(env.DB).archiveLead(context,parseCanonicalId<"acquisition_lead">(id),{idempotencyKeyHash,requestFingerprint,expectedVersion:version,reason,...(!scope.global&&center?{authorizedCenterId:parseCanonicalId<"center">(center)}:{})});
    await read.get(scope,id);
    return ok(result);
  }
  if(parts.length===6&&parts[3]==="intents"&&parts[4]&&isCanonicalId(parts[4])&&parts[5]==="recovery")return ok(await recoverHouseholdIntent(env.DB,context,scope,id,parts[4],request.body));
  if(parts.length===6&&parts[3]==="intents"&&parts[4]&&isCanonicalId(parts[4])&&parts[5]&&isHouseholdIntentAction(parts[5])){
    const b=exact(request.body,parts[5]==="close"?["expectedVersion","reason"]:["expectedVersion"]);
    const secret=await derive(env.STAFF_PASSWORD_PEPPER,env.APP_ENV,"household-intent",principal.userId);
    return ok(await transitionHouseholdIntent(env.DB,context,scope,secret,id,parts[4],parts[5],{...base(b),...(parts[5]==="close"?{reason:b.reason}:{})}));
  }
  const service=await commands();
  if(action==="contact"){const b=exact(request.body,["expectedVersion","contact"]);return ok(await service.updateContact(context,scope,id,{...base(b),contact:b.contact}));}
  if(action==="members"){const b=exact(request.body,["expectedVersion","member"]);return ok(await service.addMember(context,scope,id,{...base(b),member:b.member}),201);}
  if(action==="primary"){const b=exact(request.body,["expectedVersion","memberId"]);if(b.memberId!==null&&typeof b.memberId!=="string")invalid();return ok(await service.setPrimaryMember(context,scope,id,{...base(b),memberId:b.memberId}));}
  if(action==="relationships"){const b=exact(request.body,["expectedVersion","relationship"]);return ok(await service.addRelationship(context,scope,id,{...base(b),relationship:b.relationship}),201);}
  const child=parts[4];
  if(!child||!isCanonicalId(child)||parts.length!==6)missing();
  if(parts[3]==="members"){
    if(parts[5]==="update"){const b=exact(request.body,["expectedVersion","member"]);return ok(await service.updateMember(context,scope,id,child,{...base(b),member:b.member}));}
    if(parts[5]==="retire"){const b=exact(request.body,["expectedVersion"]);return ok(await service.retireMember(context,scope,id,child,base(b)));}
  }
  if(parts[3]==="relationships"){
    if(parts[5]==="update"){const b=exact(request.body,["expectedVersion","relationship"]);return ok(await service.updateRelationship(context,scope,id,child,{...base(b),relationship:b.relationship}));}
    if(parts[5]==="confirm"){const b=exact(request.body,["expectedVersion"]);return ok(await service.confirmRelationship(context,scope,id,child,base(b)));}
    if(parts[5]==="retire"){const b=exact(request.body,["expectedVersion"]);return ok(await service.retireRelationship(context,scope,id,child,base(b)));}
  }
  return missing();
}
