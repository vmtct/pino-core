// PAP-2454: unmounted composition. The host boundary supplies fixed origin/surface
// and a real support control. No request may choose either authority or subject.
import type {PersonViewBoundSessionControl} from "../../modules/access-control/application/person-view-bound-session-control";
import type {PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
import {createPersonViewTeamRead} from "../../app/person-view-team-read";
import {createPersonViewPortfolioRead} from "./person-view-portfolio-read";
import {createPersonViewTargetHttp} from "./person-view-target-http";
type Control=Pick<PersonViewBoundSessionControl,"activate"|"exit"|"requireRead">;
type Portfolio=Parameters<typeof createPersonViewPortfolioRead>;
type Config=Readonly<{origin:string;surface:PersonViewSelection["surface"]}>;
type Dependencies=Readonly<{db:D1Database;control:Control;portfolio?:Readonly<{reader:Portfolio[1];storage:Portfolio[2];bucketIdentity:string}>}>;
const denied=()=>Response.json({error:{message:"Support read unavailable"}},{status:403,headers:{"cache-control":"private, no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff"}});
export function createPersonViewTargetComposition(config:Config,deps:Dependencies,clock:()=>Date=()=>new Date()){
  const surface=config.surface,db=deps.db,control=deps.control,portfolio=deps.portfolio;
  return createPersonViewTargetHttp({origin:config.origin,surface},control,async(op,current)=>{
    if(surface==="TOS"&&op.kind==="profile.get_self")return createPersonViewTeamRead(db,current)("GET",{operation:op.kind});
    if(surface==="BO"&&op.kind==="directory.list_center")return createPersonViewTeamRead(db,current)("GET",{operation:op.kind});
    if(surface!=="PINER"||!portfolio||!portfolio.bucketIdentity.trim()||op.kind==="profile.get_self"||op.kind==="directory.list_center")return denied();
    return createPersonViewPortfolioRead(current,portfolio.reader,portfolio.storage,portfolio.bucketIdentity)("GET",op);
  },clock);
}
