/** PAP-1751 / PNR-TV: authenticated Founder-only logical visibility metadata, no Viewer. */
import {createRequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PinoriaTvLogicalVisibilityService,canonicalCenter,policyOrigin,validateDraft,type VisibilityDraft} from "../../modules/pinoria/application/pinoria-tv-logical-visibility-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {CanonicalId} from "../../platform/ids/canonical-id";
import type {FounderRequest,FounderResponse} from "./founder-transport";

const invalid=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});};
const forbid=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Founder lacks effective Center authority",category:"forbidden",httpStatus:403});};
function bodyOf(input:unknown):Record<string,unknown> {
 if(!input||typeof input!=="object"||Array.isArray(input))return invalid("TV visibility request body must be an object");
 return input as Record<string,unknown>;
}
function keys(body:Record<string,unknown>,allowed:string[]):void {
 if(Object.keys(body).some(key=>!allowed.includes(key)))invalid("Unsupported logical TV visibility field");
}
/** Separate from private config/draft/published Viewer actions. */
export async function dispatchFounderTvLogicalVisibility(
 env:Env,request:FounderRequest,principal:AccessPrincipal,
 access:Pick<AccessService,"authorizeFounderHo"|"hasFounderCenterAuthority">,
):Promise<FounderResponse|null> {
 const match=/^pinoria\/tv-policies\/visibility\/(tvp1-default|tvp1-center-[0-9a-f-]{36})$/.exec(request.path);
 if(!match)return null;
 const method=request.method.toUpperCase();
 await access.authorizeFounderHo(principal); // Manager cannot use HO even with a grant.
 if(method!=="GET"&&method!=="PATCH")throw new DomainError({
  code:ErrorCode.MethodNotAllowed,message:"Unsupported TV visibility method",category:"validation",httpStatus:405});
 const body=bodyOf(request.body);
 keys(body,method==="GET"?["selectedCenterId"]:["selectedCenterId","name","scope","assignedCenterIds","expectedRevision"]);
 const selectedCenterId=canonicalCenter(body.selectedCenterId as string);
 const policyRef=match[1]!;
 const service=new PinoriaTvLogicalVisibilityService(env.DB);
 policyOrigin(policyRef); // Reject rekey/unsupported type, including legacy Display.
 const before=await service.get(policyRef);
 const next:VisibilityDraft|null=method==="PATCH"?validateDraft({
  name:body.name as string,scope:body.scope as VisibilityDraft["scope"],
  assignedCenterIds:body.assignedCenterIds as string[],expectedRevision:body.expectedRevision as number}):null;
 // All-or-nothing authorization on selected Center, fixed origin, previous and new visibility.
 const centers=new Set<CanonicalId<"center">>([selectedCenterId,
  ...(before.originCenterId?[before.originCenterId]:[]),...before.assignedCenterIds,
  ...(next?next.assignedCenterIds.map(canonicalCenter):[])]);
 for(const centerId of centers){
  if(!(await access.hasFounderCenterAuthority(principal,centerId)))forbid();
 }
 const data=next?await service.save(policyRef,next,principal.userId):before;
 const requestId=createRequestContext(env.APP_ENV).requestId;
 return {status:200,body:{data},requestId};
}
