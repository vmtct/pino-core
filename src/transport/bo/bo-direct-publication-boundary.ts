/** PAP-2472 / PNR-APP-HUB: isolated BO direct-publication boundary.
 * Caller must supply the authenticated BO dispatcher context;
 * the existing domain services enforce current record and Center authority.
 */
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {BoDirectPublicationService} from "../../modules/piner-post/application/bo-direct-publication-service";
import type {BoEditorialProjectionService} from "../../modules/piner-post/application/bo-editorial-projection-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";

function reject(status:400|403|405|409):never{
 const [code,category]=status===400?[ErrorCode.InvalidInput,"validation"] as const:
  status===403?[ErrorCode.AccessPermissionDenied,"forbidden"] as const:
  status===405?[ErrorCode.MethodNotAllowed,"validation"] as const:[ErrorCode.Conflict,"conflict"] as const;
 throw new DomainError({code,category,httpStatus:status,message:"BO direct publication boundary rejected"});
}
type Command=Parameters<BoDirectPublicationService["execute"]>[2];
function parseCommand(postId:string,centerId:string,request:BoAccessRequest):Command{
 const body=request.body;
 if(!body||typeof body!=="object"||Array.isArray(body)||Object.getPrototypeOf(body)!==Object.prototype)reject(400);
 const fields=body as Record<string,unknown>;
 if(Object.keys(fields).length!==2||!Object.hasOwn(fields,"expectedVersion")||!Object.hasOwn(fields,"attachmentIds"))reject(400);
 const {expectedVersion,attachmentIds}=fields,key=request.idempotencyKey;
 if(typeof expectedVersion!=="number"||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||expectedVersion>Number.MAX_SAFE_INTEGER-2||
    !Array.isArray(attachmentIds)||attachmentIds.length<1||attachmentIds.length>5||
    !attachmentIds.every((id:unknown)=>typeof id==="string"&&isCanonicalId(id))||new Set(attachmentIds).size!==attachmentIds.length||
    typeof key!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(key))reject(400);
 return Object.freeze({postId,centerId,expectedVersion,attachmentIds:Object.freeze([...attachmentIds] as string[]),idempotencyKey:key});
}
export class BoDirectPublicationBoundary{
 constructor(private readonly commands:Pick<BoDirectPublicationService,"execute">,
  private readonly projections:Pick<BoEditorialProjectionService,"read">){}
 async dispatch(ctx:RequestContext,principal:AccessPrincipal,request:BoAccessRequest){
  const actor=ctx.actor;
  if((ctx.environment!=="staging"&&ctx.environment!=="development")||actor?.actorType!=="user"||
     actor.actorId!==principal.userId||actor.subject!==principal.externalSubject||actor.support||principal.externalProvider==="support")reject(403);
  const match=/^\/?learning\/piner-posts\/([0-9a-f-]{36})\/(publish|editorial-state)\?centerId=([0-9a-f-]{36})$/.exec(request.path);
  if(!match)reject(400);
  const [,postId,operation,centerId]=match;
  if(!postId||!centerId||!isCanonicalId(postId)||!isCanonicalId(centerId))reject(400);
  if(request.resource&&(request.resource.centerId!==centerId||request.resource.pathId!==undefined||request.resource.runningClassId!==undefined))reject(403);
  if(operation==="editorial-state"){
   if(request.method!=="GET")reject(405);
   if(request.body!==undefined&&request.body!==null||request.idempotencyKey!==undefined)reject(400);
   const state=await this.projections.read(ctx,principal,centerId,postId);
   // This is current editorial state, never a claim about member visibility.
   return {status:200,body:{data:{status:state.status,editorialVersion:state.editorialVersion,submittedVersion:state.submittedVersion,returnReason:state.returnReason}}};
  }
  if(request.method!=="POST")reject(405);
  const command=parseCommand(postId,centerId,request);
  const receipt=await this.commands.execute(ctx,principal,command);
  if(receipt.action!=="DIRECT_PUBLISH"||receipt.postId!==postId||receipt.centerId!==centerId||
     receipt.submittedVersion!==command.expectedVersion+1||receipt.committedVersion!==command.expectedVersion+2||typeof receipt.replayed!=="boolean")reject(409);
  return {status:200,body:{data:{action:receipt.action,postId:receipt.postId,centerId:receipt.centerId,
   submittedVersion:receipt.submittedVersion,committedVersion:receipt.committedVersion,replayed:receipt.replayed}}};
 }
}
