import {admitsHoM11Compatibility} from "./m11-production-compatibility";
/** PAP-2370: strict private HO commands. Mount only on authenticated HO binding. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {LearningSpaceService,type LearningSpaceInput} from "../../modules/delivery/application/learning-space-service";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {commandReplayEvidence} from "../command-replay-evidence";
import type {BoAccessRequest} from "../bo/bo-transport";
const ROOT="ho/learning-spaces",PERMISSION="delivery.schedule.manage";
type Access=Pick<AccessService,"authorizeSurfaceEntry"|"authorizeFounderHo"|"authorize"|"hasFounderCenterAuthority">;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid HO Learning Space command",category:"validation",httpStatus:400});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Learning Space not found",category:"not_found",httpStatus:404});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Founder Center authority required",category:"forbidden",httpStatus:403});}
function integer(value:unknown):number{if(typeof value!=="number"||!Number.isSafeInteger(value)||value<1)invalid();return value;}
function text(value:unknown,max:number):string{if(typeof value!=="string"||!value.trim()||value.trim().length>max||[...value].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))invalid();return value.trim();}
function parseFields(body:Record<string,unknown>,centerId:LearningSpaceInput["centerId"]):LearningSpaceInput{
 const code=text(body.code,64).toLowerCase(),displayName=text(body.displayName,200),optimalConcurrentCapacity=integer(body.optimalConcurrentCapacity);
 if(!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(code))invalid();
 const hardConcurrentCapacity=body.hardConcurrentCapacity===null?null:integer(body.hardConcurrentCapacity);
 if(hardConcurrentCapacity!==null&&hardConcurrentCapacity<optimalConcurrentCapacity)invalid();
 const status=body.status;
 if(status!=="ACTIVE"&&status!=="INACTIVE"&&status!=="ARCHIVED")invalid();
 return {centerId,code,displayName,optimalConcurrentCapacity,hardConcurrentCapacity,status};
}
export async function dispatchHoLearningSpaceWrite(env:Pick<Env,"DB">,context:RequestContext,access:Access,principal:AccessPrincipal,request:BoAccessRequest,passwordSession:boolean){
 const path=request.path.replace(/^\/+/, "");
 if(path!==ROOT&&!path.startsWith(ROOT+"/"))return null;
 if(request.method==="GET")return null;
 if(!admitsHoM11Compatibility(context,principal,passwordSession,env))missing();
 await access.authorizeSurfaceEntry(principal,"BO");
 await access.authorizeFounderHo(principal);
 await access.authorize(principal,PERMISSION,{});
 if(context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId)denied();
 const create=path===ROOT&&request.method==="POST",id=path.startsWith(ROOT+"/")?path.slice(ROOT.length+1):null;
 const update=id!==null&&isCanonicalId(id)&&request.method==="PATCH",remove=id!==null&&isCanonicalId(id)&&request.method==="DELETE";
 if(!create&&!update&&!remove)throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Learning Space command not allowed",category:"validation",httpStatus:405});
 if(request.resource!==undefined||!request.body||typeof request.body!=="object"||Array.isArray(request.body)||typeof request.idempotencyKey!=="string"||request.idempotencyKey.length<8||request.idempotencyKey.length>160||request.idempotencyKey.trim()!==request.idempotencyKey)invalid();
 const body=request.body as Record<string,unknown>;
 const fields=["centerId","code","displayName","optimalConcurrentCapacity","hardConcurrentCapacity","status"];
 const allowed=create?fields:update?[...fields,"expectedVersion"]:["centerId","expectedVersion"];
 if(Object.keys(body).length!==allowed.length||Object.keys(body).some(k=>!allowed.includes(k))||typeof body.centerId!=="string"||!isCanonicalId(body.centerId))invalid();
 const centerId=parseCanonicalId<"center">(body.centerId);
 if(!await access.hasFounderCenterAuthority(principal,centerId))denied();
 await access.authorize(principal,PERMISSION,{centerId});
 const evidence={centerId,...await commandReplayEvidence({method:request.method,path,idempotencyKey:request.idempotencyKey,body})};
 const svc=new LearningSpaceService(env.DB);
 const version=create?null:integer(body.expectedVersion),input=remove?null:parseFields(body,centerId);
 // Verify Center and live admission once more immediately before the canonical writer.
 await access.authorizeFounderHo(principal);
 if(!await access.hasFounderCenterAuthority(principal,centerId))denied();
 await access.authorize(principal,PERMISSION,{centerId});
 if(create&&input)return {status:201,body:{data:await svc.create(context,input,evidence)}};
 if(id===null||version===null)invalid();
 const spaceId=parseCanonicalId<"learning_space">(id);
 const current=await svc.get(spaceId);
 if(current&&current.centerId!==centerId)missing();
 if(update&&input)return {status:200,body:{data:await svc.update(context,spaceId,{...input,expectedVersion:version},evidence)}};
 if(remove)return {status:200,body:{data:await svc.deleteUnused(context,spaceId,version,evidence)}};
 invalid();
}
