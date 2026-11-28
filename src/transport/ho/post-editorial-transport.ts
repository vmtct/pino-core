/** PAP-2400/PAP-2404: unmounted private HO RPC dispatcher. The server supplies session/surface, never the payload. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {HoEditorialAdmittedAuthority} from "../../modules/piner-post/application/ho-editorial-admitted-authority";
import {HoEditorialQueueReader} from "../../modules/piner-post/application/ho-editorial-queue-reader";
import {HoEditorialDetailReader} from "../../modules/piner-post/application/ho-editorial-detail-reader";
import {HoEditorialHistoryReader} from "../../modules/piner-post/application/ho-editorial-history-reader";
import {EditorialCommandService} from "../../modules/piner-post/application/post-editorial-command-service";
import {EditorialMediaProof} from "../../modules/piner-post/application/post-editorial-media-proof";
import {R2PostAttachmentStorage} from "../../modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
import {HoEditorialCommandBoundary} from "./post-editorial-command-boundary";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "../bo/bo-transport";

const ROOT="ho/learning/piner-posts/editorial";
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Editorial request",category:"validation",httpStatus:400});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Editorial operation not found",category:"not_found",httpStatus:404});}
function unsupported():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Editorial method not allowed",category:"validation",httpStatus:405});}
function id(value:unknown){if(typeof value!=="string"||!isCanonicalId(value))invalid();return value;}
function number(value:string|null,fallback:number,min:number,max:number){
 if(value===null)return fallback;
 if(!/^(0|[1-9][0-9]*)$/.test(value))invalid();
 const n=Number(value);if(!Number.isSafeInteger(n)||n<min||n>max)invalid();return n;
}
type Access=Pick<AccessService,"authorizeFounderHo"|"authorize">;
type Environment=Pick<Env,"DB"|"MEMBER_MEDIA"|"MEMBER_MEDIA_BUCKET_IDENTITY">;
type VerifiedServerContext=Readonly<{surface:string;passwordSession:boolean}>;
export async function dispatchHoEditorial(env:Environment,ctx:RequestContext,access:Access,principal:AccessPrincipal,request:BoAccessRequest,server:VerifiedServerContext){
 const raw=request.path.replace(/^\//,""),path=raw.split("?")[0]!;
 if(path!==ROOT&&!path.startsWith(ROOT+"/"))return null;
 if(ctx.environment!=="staging"||server.surface!=="HO"||!server.passwordSession||principal.externalProvider!=="local_password")missing();
 const decision=path===ROOT+"/decision",queue=path===ROOT;
 const suffix=path.slice(ROOT.length+1).split("/");
 const detail=suffix.length===1&&isCanonicalId(suffix[0]??"");
 const history=suffix.length===2&&suffix[1]==="history"&&isCanonicalId(suffix[0]??"");
 if(!decision&&!queue&&!detail&&!history)missing();
 const authority=new HoEditorialAdmittedAuthority(env.DB,access);
 await authority.require(ctx,principal,server.surface,decision?"manage":"read");
 if(request.resource!==undefined)invalid();
 const url=new URL(raw,"https://local.invalid/");
 if(url.pathname!=="/"+path||url.hash)invalid();
 const allowed=decision?[]:queue?["centerId","status","limit","offset"]:history?["centerId","limit","offset"]:["centerId"];
 for(const key of url.searchParams.keys())if(!allowed.includes(key)||url.searchParams.getAll(key).length!==1)invalid();
 if(decision){
  if(request.method!=="POST")unsupported();
  if(!request.body||typeof request.body!=="object"||Array.isArray(request.body)||Object.getPrototypeOf(request.body)!==Object.prototype||
    Object.hasOwn(request.body,"idempotencyKey")||typeof request.idempotencyKey!=="string")invalid();
  const media={verify:(...args:Parameters<EditorialMediaProof["verify"]>)=>{
   const bucket=env.MEMBER_MEDIA,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim();
   if(!bucket||!identity)throw new DomainError({code:ErrorCode.MemberContentMediaStorageUnavailable,message:"Editorial media storage unavailable",category:"infrastructure",httpStatus:503,retryable:true});
   return new EditorialMediaProof(env.DB,new R2PostAttachmentStorage(bucket),identity).verify(...args);
  }};
  const service=new EditorialCommandService(env.DB,authority,media);
  const boundary=new HoEditorialCommandBoundary(authority,service);
  return {status:200,body:{data:await boundary.execute(ctx,principal,server.surface,{...request.body,idempotencyKey:request.idempotencyKey})}};
 }
 if(request.method!=="GET")unsupported();
 if(request.body!=null||request.idempotencyKey!==undefined)invalid();
 const centerId=id(url.searchParams.get("centerId"));
 const limit=number(url.searchParams.get("limit"),20,1,50),offset=number(url.searchParams.get("offset"),0,0,10000);
 let data;
 if(queue){
  const status=url.searchParams.get("status");
  if(status!=="PENDING_APPROVAL"&&status!=="PUBLISHED"&&status!=="HIDDEN")invalid();
  data=await new HoEditorialQueueReader(env.DB,authority).list(ctx,principal,server.surface,centerId,status,limit,offset);
 }else if(history)data=await new HoEditorialHistoryReader(env.DB,authority).list(ctx,principal,server.surface,centerId,id(suffix[0]),limit,offset);
 else data=await new HoEditorialDetailReader(env.DB,authority).read(ctx,principal,server.surface,centerId,id(suffix[0]));
 if(data===null)missing();
 return {status:200,body:{data}};
}
