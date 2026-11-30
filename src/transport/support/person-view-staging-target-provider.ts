// PAP-2454: source-only dependency composition for a future admitted private provider.
// No export from the Worker entrypoint and no request-selected authority or configuration.
import type {RequestContext} from "../../app/request-context";
import {createPersonViewTeamAuthority} from "../../app/person-view-team-authority";
import {createPersonViewPinerAuthority} from "../../app/person-view-piner-authority";
import {PersonViewBoundAuthority,type PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
import {PersonViewBoundSessionControl} from "../../modules/access-control/application/person-view-bound-session-control";
import {AccessRepository} from "../../modules/access-control/infrastructure/d1/access-repository";
import {PersonViewSessionRepository} from "../../modules/access-control/infrastructure/d1/person-view-session-repository";
import {MemberPortfolioPublicationReader} from "../../modules/piner-post/application/member-portfolio-publication-reader";
import {R2PostAttachmentStorage} from "../../modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
import {createPersonViewTargetComposition} from "./person-view-target-composition";

type Surface=PersonViewSelection["surface"];
type Config=Readonly<{enabled:boolean;surface:Surface;origins:Readonly<Record<Surface,string>>}>;
type Environment=Readonly<{APP_ENV:string;DB:D1Database;MEMBER_MEDIA?:R2Bucket;MEMBER_MEDIA_BUCKET_IDENTITY?:string}>;
const surfaces=["BO","TOS","PINER"] as const;
const ordinary=new Set(["ho.staging.pinohouse.art","bo.staging.pinohouse.art","tos.staging.pinohouse.art","app.staging.pinohouse.art","piner.staging.pinohouse.art","staging.pinohouse.art"]);
function targetOrigin(value:string):boolean{
  try{
    const url=new URL(value);
    return url.protocol==="https:"&&url.port===""&&url.origin===value&&!ordinary.has(url.hostname)&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.staging\.pinohouse\.art$/.test(url.hostname);
  }catch{return false;}
}
const deny=()=>Response.json({error:{message:"Support request denied"}},{status:403,headers:{"cache-control":"private, no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff"}});

// Configuration checks are necessary, not proof of actual provider or host admission.
// The caller must establish protected deployment provenance separately before any mount.
export function createStagingPersonViewTargetProvider(env:Environment,config?:Config,clock:()=>Date=()=>new Date()){
  if(env.APP_ENV!=="staging"||!config||config.enabled!==true||!surfaces.includes(config.surface)||
    !config.origins||Object.keys(config.origins).length!==3)return null;
  const origins=surfaces.map(s=>config.origins[s]);
  if(!origins.every(targetOrigin)||new Set(origins).size!==3)return null;
  const surface=config.surface,origin=config.origins[surface],db=env.DB;
  if(!db)return null;
  const bucket=env.MEMBER_MEDIA,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY;
  if(surface==="PINER"&&(!bucket||identity!=="pino-member-media-staging"))return null;
  const authority=new PersonViewBoundAuthority(new AccessRepository(db),createPersonViewTeamAuthority(db),createPersonViewPinerAuthority(db),clock);
  const control=new PersonViewBoundSessionControl(authority,new PersonViewSessionRepository(db),clock);
  const portfolio=surface==="PINER"&&bucket&&identity?{reader:new MemberPortfolioPublicationReader(db),storage:new R2PostAttachmentStorage(bucket),bucketIdentity:identity}:undefined;
  const handle=createPersonViewTargetComposition({origin,surface},{db,control,...(portfolio?{portfolio}:{})},clock);
  return (request:Request,context:RequestContext)=>context.environment==="staging"?handle(request,context):Promise.resolve(deny());
}
