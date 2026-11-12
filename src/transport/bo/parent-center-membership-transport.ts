// PAP-1768 — Parent Center multi-select S3 transport (Epic PAP-1384 SCH-PARENTS-GUARDIANS).
// No role assignment or Staging registry reconcile is performed by this module.
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {ParentCenterMembershipCommandService} from "../../modules/identity/application/parent-center-membership-command-service";
import {ParentCenterMembershipReadService} from "../../modules/identity/application/parent-center-membership-read-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";
import type {BoDispatchResult} from "./learner-delivery-control-plane";

const permission="identity.parent.center_membership.edit";
type CenterId=CanonicalId<"center">;
function inputError(message:string):never{
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function denied():never{
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,
    message:"Parent Center change is outside the actor's effective BO Center access",
    category:"forbidden",httpStatus:403});
}
/**
 * PAP-1768 — Parent Center multi-select F2 read, Epic PAP-1384.
 * A selected Center alone is not an entitlement to enumerate all Centers.
 * Intersect live BO+feature Center grants, never browser-supplied Center IDs.
 * The read exposes NO new write permission, raw contact or Student identity.
 */
function readCanonicalId<T extends "center"|"parent_user">(raw:string):CanonicalId<T>{
  try{return parseCanonicalId<T>(raw);}
  catch{inputError("Malformed Parent or Center ID");}
}

async function authorizedParentReadCenters(
  env:Env,access:AccessService,principal:AccessPrincipal,selected:CenterId,
):Promise<CenterId[]>{
  const keys=["identity.parent_directory.view","student.profile.view","membership.subscription.view"] as const;
  await access.authorizeSurface(principal,"BO",{centerId:selected});
  for(const key of keys)await access.authorize(principal,key,{centerId:selected});
  const scopes=await Promise.all(keys.map(key=>access.getAuthorizedBoFeatureCenterScope(principal,key)));
  const finite=scopes.filter(scope=>!scope.global);
  let candidates:CenterId[];
  if(finite.length){
    const smallest=finite.reduce((best,scope)=>scope.centerIds.length<best.centerIds.length?scope:best);
    candidates=[...new Set(smallest.centerIds)].map(id=>parseCanonicalId<"center">(id));
    for(const scope of finite){
      const scopeSet=new Set(scope.centerIds);
      candidates=candidates.filter(id=>scopeSet.has(id));
    }
  }else{
    const rows=(await env.DB.prepare(
      "SELECT id FROM centers WHERE status='active' ORDER BY id LIMIT 51"
    ).all<{id:string}>()).results;
    candidates=rows.map(row=>parseCanonicalId<"center">(row.id));
  }
  if(!candidates.length||candidates.length>50){
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,
      message:"Parent Center read requires finite bounded BO Center scope",
      category:"forbidden",httpStatus:403});
  }
  if(!candidates.includes(selected))denied();
  for(const centerId of candidates){
    await access.authorizeSurface(principal,"BO",{centerId});
    for(const key of keys)await access.authorize(principal,key,{centerId});
  }
  return candidates;
}

async function readParentCenterMembershipTransport(
  env:Env,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,
  parentIdRaw:string,
):Promise<BoDispatchResult>{
  const selectedRaw=request.resource?.centerId;
  if(typeof selectedRaw!=="string")inputError("Explicit selected Center required");
  const selected=readCanonicalId<"center">(selectedRaw);
  const q=request.path.includes("?")?request.path.slice(request.path.indexOf("?")+1):"";
  const query=new URLSearchParams(q);
  const keys=[...query.keys()];
  if(keys.some(key=>key!=="centerId")||query.getAll("centerId").length>1||
     (query.has("centerId")&&query.get("centerId")!==selectedRaw)){
    inputError("Unexpected or ambiguous Parent Center read query");
  }
  const body=request.body;
  if(body!==undefined&&(!body||typeof body!=="object"||Array.isArray(body)||
    Object.keys(body).length>0))inputError("Parent Center GET must not contain request body");
  const parentId=readCanonicalId<"parent_user">(parentIdRaw);
  const allowed=await authorizedParentReadCenters(env,access,principal,selected);
  const result=await new ParentCenterMembershipReadService(env.DB).read({
    parentId,selectedCenterId:selected,authorizedCenterIds:allowed
  });
  if(!result)throw new DomainError({code:ErrorCode.NotFound,
    message:"Parent not found in selected authorized Center",category:"not_found",httpStatus:404});
  return{status:200,body:{data:result}};
}
const sha256=async(value:string)=>{
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,"0")).join("");
};

/** Only the authenticated BO transport constructs trusted writeCenterIds;
 * the client may provide requested direct membership IDs, never effective grants.
 */
export async function dispatchParentCenterMembershipTransport(
  env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,
  request:BoAccessRequest
):Promise<BoDispatchResult|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"").split("?")[0]!;
  const match=/^identity\/parents\/([0-9a-f-]{36})\/centers$/.exec(path);
  if(!match)return null;
  if(request.method.toUpperCase()==="GET")
    return readParentCenterMembershipTransport(env,access,principal,request,match[1]!);
  if(request.method.toUpperCase()!=="PATCH")return null;
  const parentId=parseCanonicalId<"parent_user">(match[1]!);
  const selectedRaw=request.resource?.centerId;
  if(typeof selectedRaw!=="string")inputError("Explicit selected Center is required");
  const selected=readCanonicalId<"center">(selectedRaw);
  const body=request.body;
  if(!body||typeof body!=="object"||Array.isArray(body))inputError("Parent Center patch body must be an object");
  const fields=Object.keys(body);
  if(fields.length!==2||fields.some(key=>key!=="centerIds"&&key!=="expectedVersion"))
    inputError("Only centerIds and expectedVersion are accepted");
  const expectedVersion=(body as Record<string,unknown>).expectedVersion;
  if(typeof expectedVersion!=="number"||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)
    inputError("Invalid expected Parent version");
  const rawIds:unknown=(body as Record<string,unknown>).centerIds;
  if(!Array.isArray(rawIds)||rawIds.length>50)inputError("Invalid Center selection");
  const ids:readonly unknown[]=rawIds;
  const requested:CenterId[]=ids.map((x:unknown)=>{
    if(typeof x!=="string")inputError("Invalid Center ID");
    return parseCanonicalId<"center">(x);
  });
  if(new Set(requested).size!==requested.length)inputError("Duplicate Center ID");
  const idem=request.idempotencyKey;
  if(typeof idem!=="string"||idem.trim().length<12||idem.length>256)
    inputError("Idempotency-Key of 12–256 characters is required");
  // Gate the selected current BO Center before querying a Parent.
  await access.authorizeSurface(principal,"BO",{centerId:selected});
  await access.authorize(principal,"identity.parent_directory.view",{centerId:selected});

  // Bounded source-owned read: includes currently direct memberships (even
  // those invisible/unwritable to the actor) to avoid accidental clobbering.
  const rows=(await env.DB.prepare(
    "SELECT center_id FROM parent_center_affiliations WHERE parent_user_id=? AND status='ACTIVE' ORDER BY center_id LIMIT 51"
  ).bind(parentId).all<{center_id:string}>()).results;
  if(rows.length>50)inputError("Parent Center membership exceeds safe bounds");
  const current=rows.map(row=>parseCanonicalId<"center">(row.center_id));
  const candidates=[...new Set<CenterId>([selected,...requested,...current])];
  if(candidates.length>50)inputError("Too many Centers for one membership edit");

  const writable:CenterId[]=[];
  for(const centerId of candidates){
    // A Manager's actual per-Center scope is authoritative. Founder is
    // allowed only via independent real active-Center superpower check;
    // never rely on static permissionKeys or selected Center alone.
    let allowed:boolean;
    try{
      await access.authorizeSurface(principal,"BO",{centerId});
      await access.authorize(principal,permission,{centerId});
      allowed=true;
    }catch(error){
      if(!(error instanceof DomainError)||error.httpStatus!==403)throw error;
      allowed=await access.hasFounderCenterAuthority(principal,centerId);
    }
    if(allowed)writable.push(centerId);
    else if(centerId===selected||requested.includes(centerId))denied();
  }

  // Keep resource selectedCenterId inside the fingerprint. Reusing a key for
  // another Center/Parent can never grant a cached receipt from this route.
  const normalized={method:"PATCH",path,selectedCenterId:selected,
    body:{expectedVersion,centerIds:requested}};
  const result=await new ParentCenterMembershipCommandService(env.DB).execute(context,{
    parentId,selectedCenterId:selected,expectedVersion,
    grantedWriteCenterIds:writable,
    requestedWritableDirectCenterIds:requested,
    idempotencyKeyHash:await sha256(idem.trim()),
    requestFingerprint:await sha256(JSON.stringify(normalized)),
  });
  return {status:200,body:{data:result}};
}
