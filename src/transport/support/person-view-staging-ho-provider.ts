// PAP-2454: private source composition only. No Worker export, route mount or resolver implementation.
import type {RequestContext} from "../../app/request-context";
import {createPersonViewTeamAuthority} from "../../app/person-view-team-authority";
import {createPersonViewPinerAuthority} from "../../app/person-view-piner-authority";
import {AccessService} from "../../modules/access-control/application/access-service";
import {StaffPasswordService} from "../../modules/access-control/application/staff-password-service";
import {PersonViewEligibilityService} from "../../modules/access-control/application/person-view-eligibility";
import {PersonViewOriginSessionProof} from "../../modules/access-control/application/person-view-origin-session-proof";
import {PersonViewBoundSessionIssuer} from "../../modules/access-control/application/person-view-bound-session-issuer";
import {PersonViewSessionRepository} from "../../modules/access-control/infrastructure/d1/person-view-session-repository";
import {createPersonViewHoHttp} from "./person-view-ho-http";
import {parseStagingPersonViewOrigins,type StagingPersonViewOrigins} from "./person-view-staging-origins";
type Config=Readonly<{enabled:boolean;origins:StagingPersonViewOrigins}>;
type Environment=Readonly<{APP_ENV:string;DB:D1Database;STAFF_PASSWORD_PEPPER?:string}>;
type TrustedHoSessionResolver=Parameters<typeof createPersonViewHoHttp>[2];
const origin="https://ho.staging.pinohouse.art";
const deny=()=>Response.json({error:{message:"Support launch denied"}},{status:403,headers:{"cache-control":"private, no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff"}});
// Resolver must be supplied by the independently admitted existing HO authority.
// This module never reads cookies, exports credentials, or replaces canonical authorization.
export function createStagingPersonViewHoProvider(env:Environment,config?:Config,normalHoSession?:TrustedHoSessionResolver,clock:()=>Date=()=>new Date()){
  if(env.APP_ENV!=="staging"||!env.DB||!config||config.enabled!==true||typeof normalHoSession!=="function"||
    typeof env.STAFF_PASSWORD_PEPPER!=="string"||env.STAFF_PASSWORD_PEPPER.length<32)return null;
  const targets=parseStagingPersonViewOrigins(config.origins);
  if(!targets)return null;
  const db=env.DB,access=new AccessService(db),password=new StaffPasswordService(db,env.STAFF_PASSWORD_PEPPER,clock);
  const eligibility=new PersonViewEligibilityService(access,createPersonViewTeamAuthority(db),createPersonViewPinerAuthority(db),clock);
  const issuer=new PersonViewBoundSessionIssuer(password,eligibility,new PersonViewOriginSessionProof(db,password,access,clock),new PersonViewSessionRepository(db),clock);
  const handle=createPersonViewHoHttp({origin,targets},issuer,normalHoSession,clock);
  return (request:Request,context:RequestContext)=>context.environment==="staging"?handle(request,context):Promise.resolve(deny());
}
