/** PAP-1574 / PAP-1568: exact unmounted local Guest transport contract.
 * Existing TOS transport supplies authenticated context; request body never supplies authority or time.
 */
import {permitsGuestHouseEnvironment,type GuestHouseRuntimeMode} from "../../modules/pinoria/application/guest-house-visit-runtime-mode";
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {GuestHouseVisitServiceCandidate} from "../../modules/pinoria/application/guest-house-visit-service-candidate";
import type {DayOfLearningRequest,DayOfLearningResult} from "./day-of-learning-transport";
import {invalid} from "../../modules/participation/application/participation-support";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {guestVisitDenied} from "../../modules/pinoria/infrastructure/guest-house-visit-authority";

export const GUEST_HOUSE_VISIT_ROUTE_PREFIX="pinoria/house/guests";
type Service=Pick<GuestHouseVisitServiceCandidate,"search"|"recent"|"transition">;
function object(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=="object"||Array.isArray(value))invalid("Guest request must be an object");
 return value as Record<string,unknown>;
}
function exact(body:Record<string,unknown>,required:readonly string[],optional:readonly string[]=[]){
 if(required.some(k=>!Object.hasOwn(body,k))||Object.keys(body).some(k=>!required.includes(k)&&!optional.includes(k)))invalid("Invalid Guest request fields");
}
function id(value:unknown):string{
 if(typeof value!=="string"||!isCanonicalId(value))invalid("Canonical Guest scope required");
 return value;
}
function positiveVersion(value:unknown):number{
 if(typeof value!=="number"||!Number.isSafeInteger(value)||value<1)invalid("Current identity version required");
 return value;
}
function text(value:unknown,max:number):string{
 if(typeof value!=="string"||!value.trim()||value.trim().length>max)invalid("Invalid Guest text");
 return value.trim();
}
function limit(value:unknown):number|undefined{
 if(value===undefined)return undefined;
 const n=typeof value==="string"&&/^[1-9]\d?$/.test(value)?Number(value):value;
 if(typeof n!=="number"||!Number.isSafeInteger(n)||n<1||n>50)invalid("Invalid Guest limit");
 return n;
}
function key(value:unknown):string{
 if(typeof value!=="string"||!/^[A-Za-z0-9._:-]{1,128}$/.test(value))invalid("Guest Idempotency-Key required");
 return value;
}
export async function dispatchGuestHouseVisitCandidate(service:Service,context:RequestContext,principal:AccessPrincipal,request:DayOfLearningRequest,mode:GuestHouseRuntimeMode="DEVELOPMENT"):Promise<DayOfLearningResult|null>{
 const path=request.path.replace(/^\/+|\/+$/g,"");
 if(path!==GUEST_HOUSE_VISIT_ROUTE_PREFIX&&!path.startsWith(GUEST_HOUSE_VISIT_ROUTE_PREFIX+"/"))return null;
 const actor=context.actor;
 if(!permitsGuestHouseEnvironment(context.environment,mode)||actor?.actorType!=="user"||actor.support||principal.externalProvider==="support"||
   actor.actorId!==principal.userId||actor.subject!==principal.externalSubject||!principal.externalSubject)throw guestVisitDenied();
 const method=request.method.toUpperCase(),action=path.slice(GUEST_HOUSE_VISIT_ROUTE_PREFIX.length+1);
 if(!((method==="GET"&&(action==="search"||action==="recent"))||(method==="POST"&&(action==="check-in"||action==="check-out"))))invalid("Unknown Guest Visit action");
 const body=object(request.body);
 if(action==="search"){
  exact(body,["centerId","query"],["limit"]);
  return{status:200,body:{data:await service.search(context,principal,id(body.centerId),text(body.query,120),limit(body.limit))}};
 }
 if(action==="recent"){
  exact(body,["centerId"]);
  return{status:200,body:{data:await service.recent(context,principal,id(body.centerId))}};
 }
 const common=["centerId","personId","guestId"];
 if(action==="check-in"){
  exact(body,[...common,"expectedPersonVersion","expectedGuestVersion"]);
  const result=await service.transition(context,principal,{action:"CHECK_IN",centerId:id(body.centerId),personId:id(body.personId),guestId:id(body.guestId),
   expectedPersonVersion:positiveVersion(body.expectedPersonVersion),expectedGuestVersion:positiveVersion(body.expectedGuestVersion),idempotencyKey:key(request.idempotencyKey)});
  return{status:201,body:{data:result}};
 }
 exact(body,[...common,"expectedVisitId","expectedVersion","reason","verifiedAdultExit"]);
 if(body.verifiedAdultExit!==true||body.expectedVersion!==1)invalid("Verified adult departure and exact open Visit required");
 const result=await service.transition(context,principal,{action:"CHECK_OUT",centerId:id(body.centerId),personId:id(body.personId),guestId:id(body.guestId),
  expectedVisitId:id(body.expectedVisitId),expectedVersion:1,reason:text(body.reason,500),idempotencyKey:key(request.idempotencyKey)});
 return{status:200,body:{data:result}};
}
