/** PAP-2400/PAP-2404: unmounted HO command boundary, not a route or grant.
 * Context, principal and surface must come from the authenticated server dispatcher.
 */
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {HoEditorialAuthority} from "../../modules/piner-post/application/ho-editorial-authority";
import type {EditorialCommandService} from "../../modules/piner-post/application/post-editorial-command-service";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
type Command=Parameters<EditorialCommandService["execute"]>[3];
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Editorial command payload",category:"validation",httpStatus:400});}
function parse(raw:unknown):Command{
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.getPrototypeOf(raw)!==Object.prototype)invalid();
 const v=raw as Record<string,unknown>;
 const {postId,centerId,expectedVersion,idempotencyKey,action}=v;
 if(typeof postId!=="string"||typeof centerId!=="string"||![postId,centerId].every(isCanonicalId)||
  typeof expectedVersion!=="number"||!Number.isSafeInteger(expectedVersion)||expectedVersion<2||expectedVersion>=Number.MAX_SAFE_INTEGER||
  typeof idempotencyKey!=="string"||! /^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey))invalid();
 const common={postId,centerId,expectedVersion,idempotencyKey};
 const base=["postId","centerId","expectedVersion","idempotencyKey","action"];
 const exact=(extra:string[])=>Object.keys(v).length===base.length+extra.length&&[...base,...extra].every(k=>Object.hasOwn(v,k));
 if(action==="HIDE"&&exact([]))return {...common,action};
 if(action==="RETURN"&&exact(["returnReason"])&&typeof v.returnReason==="string"&&v.returnReason.trim().length>0&&v.returnReason.trim().length<=2000)
  return {...common,action,returnReason:v.returnReason.trim()};
 if((action==="PUBLISH"||action==="REPUBLISH")&&exact(["caption","attachmentIds"])&&typeof v.caption==="string"&&v.caption.trim()&&v.caption.length<=2000&&
  Array.isArray(v.attachmentIds)&&v.attachmentIds.length>=1&&v.attachmentIds.length<=5&&v.attachmentIds.every(x=>typeof x==="string"&&isCanonicalId(x))&&new Set(v.attachmentIds).size===v.attachmentIds.length)
  return {...common,action,caption:v.caption,attachmentIds:Object.freeze([...v.attachmentIds])};
 return invalid();
}
export class HoEditorialCommandBoundary{
 constructor(private readonly authority:Pick<HoEditorialAuthority,"require">,private readonly commands:Pick<EditorialCommandService,"execute">){}
 async execute(ctx:RequestContext,principal:AccessPrincipal,surface:string,payload:unknown){
  await this.authority.require(ctx,principal,surface,"manage");
  return this.commands.execute(ctx,principal,surface,parse(payload));
 }
}