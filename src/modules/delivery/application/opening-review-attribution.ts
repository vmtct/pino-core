import {isCanonicalId} from "../../../platform/ids/canonical-id";
/** Only records whether the persisted review was attributed to an account without a Staff link.
 * Never claims a historical role, legal name, or current authorization; never returns an ID.
 */
export function openingReviewAccountRecorded(event:{kind:unknown;actor_staff_id:unknown;actor_user_id:unknown}):{reviewAccountRecorded?:true}{
 return event.kind==="REVIEW"&&event.actor_staff_id===null&&typeof event.actor_user_id==="string"&&isCanonicalId(event.actor_user_id)
   ?{reviewAccountRecorded:true}:{};
}
