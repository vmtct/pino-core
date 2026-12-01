/** PAP-1574: provider-side activation only. Never infer admission from a request. */
import type {AppEnvironment} from "../../../platform/audit/audit-event";
export type GuestHouseRuntimeMode="DEVELOPMENT"|"STAGING"|"HOLD";
export function guestHouseRuntimeMode(env:object):GuestHouseRuntimeMode{
 const environment="APP_ENV" in env?env.APP_ENV:undefined;
 const mode="GUEST_HOUSE_VISIT_MODE" in env?env.GUEST_HOUSE_VISIT_MODE:undefined;
 if(environment==="development"&&(mode===undefined||mode==="GUEST_V1"))return "DEVELOPMENT";
 if(environment==="staging"&&mode==="GUEST_V1")return "STAGING";
 return "HOLD";
}
export function permitsGuestHouseEnvironment(environment:AppEnvironment,mode:GuestHouseRuntimeMode="DEVELOPMENT"):boolean{
 return (environment==="development"&&mode==="DEVELOPMENT")||(environment==="staging"&&mode==="STAGING");
}
