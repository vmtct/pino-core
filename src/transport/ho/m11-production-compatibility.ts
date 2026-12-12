/** PAP-2715: opt-in production compatibility for only the reviewed private HO transports.
 * Runtime values come solely from the trusted service environment, not request fields.
 * This is a rollout fence, never a permission grant: each transport and service retains
 * the existing native Founder, password-session, permission, Center, CAS and audit checks.
 */
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {isCanonicalId} from "../../platform/ids/canonical-id";
export function admitsHoM11Compatibility(context:RequestContext,principal:AccessPrincipal,passwordSession:boolean,trustedEnv:unknown):boolean{
 if(!passwordSession||principal.externalProvider!=="local_password")return false;
 if(context.environment==="staging")return true;
 if(context.environment!=="production"||!trustedEnv||typeof trustedEnv!=="object")return false;
 const env=trustedEnv as {APP_ENV?:unknown;PAP2715_HO_PRODUCTION_COMPATIBILITY?:unknown;PAP2715_HO_PRODUCTION_FOUNDER_ID?:unknown};
 const actor=context.actor,founder=env.PAP2715_HO_PRODUCTION_FOUNDER_ID;
 return env.APP_ENV==="production"&&env.PAP2715_HO_PRODUCTION_COMPATIBILITY==="pap2715-v1"&&typeof founder==="string"&&isCanonicalId(founder)&&principal.userId===founder&&actor?.actorType==="user"&&actor.actorId===principal.userId&&actor.subject===principal.externalSubject&&!actor.support;
}
