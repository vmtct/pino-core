import {createRequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PinoriaTvSpatialConfigService,type TvConfigScope} from "../../modules/pinoria/application/pinoria-tv-spatial-config-service";
import {PinoriaTvSocialDialogueConfigService} from "../../modules/pinoria/application/pinoria-tv-social-dialogue-config-service";
import {PinoriaTvProjectionPolicyService} from "../../modules/pinoria/application/pinoria-tv-projection-policy-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {FounderRequest,FounderResponse} from "./founder-transport";

type Kind="spatial"|"dialogue"|"policy";
export interface FounderTvConfigReader {
 head(scope:TvConfigScope):Promise<unknown>;
 versions(scope:TvConfigScope):Promise<unknown>;
 version(scope:TvConfigScope,id:CanonicalId<"pinoria_tv_config_version">):Promise<unknown>;
 active(centerId:CanonicalId<"center">):Promise<unknown>;
}
type Access=Pick<AccessService,"authorizeFounderHo"|"authorize">;
const invalid=(message:string):never=>{throw new DomainError({
 code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400,
});};
function bodyOf(value:unknown):Record<string,unknown>{
 if(value===undefined)return {};
 if(!value||typeof value!=="object"||Array.isArray(value))return invalid("TV read filters must be an object");
 return value as Record<string,unknown>;
}
function canonical<K extends string>(value:unknown,label:string):CanonicalId<K>{
 if(typeof value!=="string")return invalid(label+" required");
 try{return parseCanonicalId<K>(value);}catch{return invalid(label+" invalid");}
}
function scopeOf(value:unknown):TvConfigScope{
 if(!value||typeof value!=="object"||Array.isArray(value))return invalid("TV config scope required");
 const scope=value as Record<string,unknown>;
 if(scope.kind==="DEFAULT"&&Object.keys(scope).length===1)return {kind:"DEFAULT"};
 if(scope.kind==="CENTER"&&Object.keys(scope).length===2&&Object.hasOwn(scope,"centerId"))
  return {kind:"CENTER",centerId:canonical<"center">(scope.centerId,"centerId")};
 return invalid("Invalid TV config scope");
}
function readerFor(env:Env,kind:Kind):FounderTvConfigReader{
 if(kind==="spatial")return new PinoriaTvSpatialConfigService(env.DB);
 if(kind==="dialogue")return new PinoriaTvSocialDialogueConfigService(env.DB);
 return new PinoriaTvProjectionPolicyService(env.DB);
}
/** PAP-1371: private HO reads only. Recheck live Founder identity and each resource
 * permission even below FounderControlPlane; never require or borrow BO admission.
 * Configuration, version and effective-resolution semantics stay in the owning services.
 */
export async function dispatchFounderTvConfigRead(
 env:Env,request:FounderRequest,principal:AccessPrincipal,access:Access,
 injected?:{reader:(kind:Kind)=>FounderTvConfigReader},
):Promise<FounderResponse|null>{
 const match=/^pinoria\/tv-config\/(spatial|dialogue|policy)\/(head|versions|version|active)$/.exec(request.path);
 if(!match)return null;
 await access.authorizeFounderHo(principal);
 if(request.method.toUpperCase()!=="GET")throw new DomainError({
  code:ErrorCode.MethodNotAllowed,message:"HO TV config reads are read only",category:"validation",httpStatus:405,
 });
 const kind=match[1] as Kind,action=match[2],query=bodyOf(request.body);
 const allowed=action==="active"?["centerId"]:action==="version"?["scope","versionId"]:["scope"];
 if(Object.keys(query).some(key=>!allowed.includes(key)))return invalid("Unsupported TV read filter");
 const scope:TvConfigScope=action==="active"
  ?{kind:"CENTER",centerId:canonical<"center">(query.centerId,"centerId")}:scopeOf(query.scope);
 const versionId=action==="version"?canonical<"pinoria_tv_config_version">(query.versionId,"versionId"):null;
 await access.authorize(principal,"pinoria.tv.config.view",scope.kind==="CENTER"?{centerId:scope.centerId}:{});
 const reader=injected?.reader(kind)??readerFor(env,kind);
 const data=action==="active"&&scope.kind==="CENTER"?await reader.active(scope.centerId)
  :action==="head"?await reader.head(scope)
  :action==="versions"?await reader.versions(scope)
  :await reader.version(scope,versionId!);
 return {status:200,body:{data},requestId:createRequestContext(env.APP_ENV).requestId};
}
