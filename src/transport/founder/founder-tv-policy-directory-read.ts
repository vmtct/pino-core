/** PAP-1656 / PNR-TV — private Founder-only logical Policy directory.
 * SELECT-only: no Device provisioning, no Viewer grant, no config mutation.
 * The only registered v1 kind is PROJECTION_POLICY / Ambient Welcome 16:9.
 */
import {createRequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PinoriaTvProjectionPolicyService,type TvConfigScope} from "../../modules/pinoria/application/pinoria-tv-projection-policy-service";
import {validateTvProjectionPolicy} from "../../modules/pinoria/domain/pinoria-tv-projection-policy";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {FounderRequest,FounderResponse} from "./founder-transport";

type Access=Pick<AccessService,"authorizeFounderHo"|"authorize">;
type CenterRow={id:CanonicalId<"center">;displayName:string};
type Head={revision:number;active_version_id:string|null};
type Version={revision:number;configuration:unknown};
type Active={appliedVersion:string|null;scope:string};
export interface FounderTvPolicyDirectoryReader {
 listActiveCenters():Promise<CenterRow[]>;
 head(scope:TvConfigScope):Promise<Head|null>;
 version(scope:TvConfigScope,id:string):Promise<Version|null>;
 versions(scope:TvConfigScope):Promise<Array<{revision:number}>>;
 active(centerId:CanonicalId<"center">):Promise<Active>;
}
export type TvPolicyDirectoryRow={
 id:string;centerId:CanonicalId<"center">|null;
 name:string;typeName:"Ambient Welcome";scope:"DEFAULT"|"CENTER";center:string|null;
 resolution:"PUBLISHED"|"INHERITED"|"UNCONFIGURED";inherited:"DEFAULT"|null;
 active:number|null;latest:number|null;displaysCount:null;aspectRatio:"16:9";
 createdAt:null;createdByUser:null;updatedAt:null;updatedByUser:null;
};
const invalid=(message:string):never=>{throw new DomainError({
 code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400,
});};
const unavailable=(message:string):never=>{throw new DomainError({
 code:ErrorCode.DatabaseUnavailable,message,category:"infrastructure",httpStatus:503,retryable:true,
});};
function integer(value:unknown,fallback:number,min:number,max:number,name:string):number{
 if(value===undefined)return fallback;
 if(!Number.isSafeInteger(value)||typeof value!=="number"||value<min||value>max)
  return invalid("Invalid "+name+" for TV Policy directory");
 return value;
}
function queryOf(value:unknown):{limit:number;offset:number}{
 if(value===undefined)return {limit:25,offset:0};
 if(!value||typeof value!=="object"||Array.isArray(value))return invalid("Policy directory filters must be an object");
 const query=value as Record<string,unknown>;
 if(Object.keys(query).some(k=>k!=="limit"&&k!=="offset"))return invalid("Unsupported Policy directory filter");
 return {limit:integer(query.limit,25,1,50,"limit"),offset:integer(query.offset,0,0,10_000,"offset")};
}
function createReader(env:Env):FounderTvPolicyDirectoryReader{
 const service=new PinoriaTvProjectionPolicyService(env.DB);
 return {
  async listActiveCenters(){
   // PAP-1656: canonical SELECT-only Center source. Do NOT use Display provisioning.
   const rows=await env.DB.prepare(
    "SELECT id,display_name FROM centers WHERE status='active' ORDER BY display_name,id"
   ).all<{id:string;display_name:string}>();
   return rows.results.map(row=>({id:parseCanonicalId<"center">(row.id),displayName:row.display_name}));
  },
  head:scope=>service.head(scope),
  version:(scope,id)=>service.version(scope,id),
  versions:scope=>service.versions(scope),
  active:centerId=>service.active(centerId),
 };
}
async function revisionFor(reader:FounderTvPolicyDirectoryReader,scope:TvConfigScope,id:string):Promise<number>{
 const version=await reader.version(scope,id);
 if(!version||!Number.isSafeInteger(version.revision)||version.revision<0)
  return unavailable("Published TV Policy revision cannot be verified");
 return version.revision;
}
async function project(reader:FounderTvPolicyDirectoryReader,scope:TvConfigScope,centerName:string|null):Promise<TvPolicyDirectoryRow>{
 const ownHead=await reader.head(scope);
 const isDefault=scope.kind==="DEFAULT";
 const centerId=isDefault?null:scope.centerId;
 const id=isDefault?"tvp1-default":"tvp1-center-"+centerId;
 // PAP-1658: Head Revision is the latest immutable DRAFT version, not the CAS counter.
 const versions=await reader.versions(scope);
 const latestRevision=versions.length===0?null:versions[0]?.revision??null;
 if(latestRevision!==null&&(!Number.isSafeInteger(latestRevision)||latestRevision<1))
  return unavailable("TV Policy head version revision cannot be verified");
 let resolution:TvPolicyDirectoryRow["resolution"]="UNCONFIGURED";
 let inherited:TvPolicyDirectoryRow["inherited"]=null;
 let activeRevision:number|null=null;
 if(isDefault){
  if(ownHead?.active_version_id){
   const version=await reader.version(scope,ownHead.active_version_id);
   if(!version)return unavailable("Published DEFAULT TV Policy version is unavailable");
   // A draft or invalid payload must never be represented as a published Policy.
   if(validateTvProjectionPolicy(version.configuration).valid){
    if(!Number.isSafeInteger(version.revision)||version.revision<0)
     return unavailable("Published DEFAULT TV Policy revision is invalid");
    resolution="PUBLISHED";activeRevision=version.revision;
   }
  }
 }else{
  const effective=await reader.active(scope.centerId);
  if(effective.appliedVersion!==null){
   const source:TvConfigScope=effective.scope==="DEFAULT"?{kind:"DEFAULT"}:
    effective.scope==="CENTER:"+scope.centerId?scope:
    unavailable("Unexpected TV Policy effective scope");
   activeRevision=await revisionFor(reader,source,effective.appliedVersion);
   if(source.kind==="DEFAULT"){resolution="INHERITED";inherited="DEFAULT";}
   else resolution="PUBLISHED";
  }else if(effective.scope!=="SAFE_DEFAULT"){
   return unavailable("Unverified TV Policy effective state");
  }
 }
 return {
  id,centerId,name:isDefault?"Ambient Welcome · Mặc định":"Ambient Welcome · "+centerName,
  typeName:"Ambient Welcome",scope:isDefault?"DEFAULT":"CENTER",center:centerName,
  resolution,inherited,active:activeRevision,latest:latestRevision,
  displaysCount:null,aspectRatio:"16:9",
  // Logical Policy createdAt/actor and verified legal User names are NOT in this Core source.
  // Head.updated_at is not enough evidence of the Policy/audit quartet.
  createdAt:null,createdByUser:null,updatedAt:null,updatedByUser:null,
 };
}
/** PAP-1656: one private FounderControlPlane GET, no public API/Staff Viewer, no writes. */
export async function dispatchFounderTvPolicyDirectoryRead(
 env:Env,request:FounderRequest,principal:AccessPrincipal,access:Access,
 injected?:{reader:FounderTvPolicyDirectoryReader},
):Promise<FounderResponse|null>{
 if(request.path!=="pinoria/tv-policies/directory")return null;
 await access.authorizeFounderHo(principal);
 if(request.method.toUpperCase()!=="GET")throw new DomainError({
  code:ErrorCode.MethodNotAllowed,message:"TV Policy directory is read only",category:"validation",httpStatus:405,
 });
 const {limit,offset}=queryOf(request.body);
 // All-or-nothing per-resource admission: denied Center never leaks its name,
 // record, count, or gets silently omitted from the returned totals.
 await access.authorize(principal,"pinoria.tv.config.view",{});
 const reader=injected?.reader??createReader(env);
 const centers=await reader.listActiveCenters();
 for(const center of centers){
  await access.authorize(principal,"pinoria.tv.config.view",{centerId:center.id});
 }
 const items:Array<{scope:TvConfigScope;name:string|null}>=[
  {scope:{kind:"DEFAULT"},name:null},
  ...centers.map(center=>({scope:{kind:"CENTER" as const,centerId:center.id},name:center.displayName})),
 ];
 const policies=await Promise.all(items.slice(offset,offset+limit).map(i=>project(reader,i.scope,i.name)));
 return {status:200,body:{data:{policies,total:items.length,limit,offset,
  nextOffset:offset+policies.length<items.length?offset+policies.length:null}},
  requestId:createRequestContext(env.APP_ENV).requestId};
}
