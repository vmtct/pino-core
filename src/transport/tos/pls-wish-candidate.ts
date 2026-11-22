/** PAP-2031 / PNR-WISH — candidate transport adapter; NOT mounted or a new ACL/route grant. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import type {PlsWishTosDrawAdmission} from "../../modules/wish/application/pls-wish-tos-draw-admission";
import type {PlsWishTosReadProjection} from "../../modules/wish/application/pls-wish-tos-read-projection";
import type {PlsWishRevealProjection} from "../../modules/wish/application/pls-wish-reveal-projection";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import type {TosLearningRequest} from "./tos-transport";
import {decodeTosPlsWishDraw} from "./pls-wish-command";
type Dependencies={db:D1Database;access:Pick<AccessService,"authorizeSurface"|"authorize">;draw:Pick<PlsWishTosDrawAdmission,"draw">;quote:Pick<PlsWishTosReadProjection,"quote">;reveal:Pick<PlsWishRevealProjection,"forCommittedEvent">};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid PLS Wish scope",category:"validation",httpStatus:400});};
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish requires an authorized Staff session",category:"forbidden",httpStatus:403});};
const absent=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:"Wish record unavailable",category:"not_found",httpStatus:404});};
function id<K extends string>(v:unknown){if(typeof v!=="string")return invalid();try{return parseCanonicalId<K>(v);}catch{return invalid();}}
/** Explicit PLS namespace candidate: never intercept legacy ENERGY_SEED methods. */
export async function dispatchTosPlsWishCandidate(deps:Dependencies,context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,request:TosLearningRequest):Promise<{status:number;body:{data:unknown}}|null>{
 const path=request.path.replace(/^\/+|\/+$/g,""),draw=path==="pinoria/pls-wish/draw",quote=path==="pinoria/pls-wish/quote",reveal=path==="pinoria/pls-wish/reveal";
 if(!draw&&!quote&&!reveal)return null;
 if(context.environment!=="staging"&&context.environment!=="development")return denied();
 if(context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"||!principal.staffMemberId||!proof?.active||proof.staffMemberId!==principal.staffMemberId)return denied();
 if(request.method.toUpperCase()!==(draw?"POST":"GET"))throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported PLS Wish method",category:"validation",httpStatus:405});
 if(draw){const key=await decodeTosPlsWishDraw(request.body,request.idempotencyKey);return {status:201,body:{data:await deps.draw.draw(context,principal,proof,key)}};}
 const b=request.body;
 if(!b||typeof b!=="object"||Array.isArray(b))return invalid();
 const body=b as Record<string,unknown>;
 if(Object.keys(body).length!==(reveal?3:2)||!Object.hasOwn(body,"centerId")||!Object.hasOwn(body,"learnerId")||(reveal&&!Object.hasOwn(body,"eventId")))return invalid();
 const centerId=id<"center">(body.centerId),learnerId=id<"student_profile">(body.learnerId);
 if(quote)return {status:200,body:{data:await deps.quote.quote(context,principal,proof,{centerId,learnerId})}};
 const eventId=id<"pinoria_wish_debit">(body.eventId);
 await deps.access.authorizeSurface(principal,"TOS",{targetStaffMemberId:principal.staffMemberId},proof);
 await deps.access.authorize(principal,"pinoria.wish.view",{centerId});
 const learner=await deps.db.prepare("SELECT s.id FROM student_profile_identity_view s JOIN student_center_affiliations c ON c.student_profile_id=s.id JOIN centers ce ON ce.id=c.center_id AND ce.status='active' WHERE s.id=? AND s.status='ACTIVE' AND c.center_id=?").bind(learnerId,centerId).first();
 if(!learner)return absent();
 const result=await deps.reveal.forCommittedEvent({centerId,learnerId,eventId});if(!result)return absent();
 return {status:200,body:{data:result}};
}
