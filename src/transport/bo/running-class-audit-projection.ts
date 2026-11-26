/** PAP-2397 — enrich only already admitted Center rows, never expose actor IDs. */
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {resolvePayrollVerifiedNames} from "../../modules/workforce/application/payroll-verified-name";
import {DomainError} from "../../platform/errors/domain-error";
import {parseCanonicalId} from "../../platform/ids/canonical-id";

type ActorRow={id:string;version:number;createdAt:string;updatedAt:string;createdActor:string|null;updatedActor:string|null};

async function canReadActorNames(access:AccessService,principal:AccessPrincipal,centerId:string):Promise<boolean>{
 try {
  const scope=await access.getAuthorizedBoFeatureCenterScope(principal,"delivery.schedule.view");
  return scope.global||scope.centerIds.some(id=>id===centerId);
 }catch(error){if(error instanceof DomainError&&error.httpStatus===403)return false;throw error;}
}

export async function projectRunningClassAudit(env:Env,access:AccessService,principal:AccessPrincipal,centerId:string,rows:Record<string,unknown>[]){
 const withoutNames=rows.map(row=>({...row,createdByName:null,updatedByName:null}));
 if(!rows.length||!await canReadActorNames(access,principal,centerId))return withoutNames;
 // The index on (subject_type,subject_id,occurred_at) bounds exact audit lookups.
 // Require one event, matching environment, success, actor, historical Center
 // and (on update) the immediately preceding version. Legacy unknowns stay null.
 const actorAt=(time:string,action:string,update:boolean)=>[
 "(SELECT CASE WHEN COUNT(*)=1 THEN MAX(CASE WHEN a.actor_type='user'",
 "AND a.actor_id IS NOT NULL AND json_extract(a.payload_json,'$.centerId')=rc.center_id",
 "AND json_type(a.payload_json,'$.supportSessionId') IS NULL",
 update?"AND json_extract(a.payload_json,'$.beforeCenterId')=rc.center_id AND json_extract(a.payload_json,'$.beforeVersion')=rc.version-1":"",
 "THEN a.actor_id ELSE NULL END) ELSE NULL END",
 "FROM audit_events a WHERE a.subject_type='running_class' AND a.subject_id=rc.id",
 "AND a.environment=? AND a.outcome='succeeded' AND a.action='"+action+"' AND a.occurred_at=rc."+time+")"
 ].join(" ");
 const created=actorAt("created_at","delivery.running_class_created",false);
 const updated=actorAt("updated_at","delivery.running_class_updated",true);
 const result=await env.DB.prepare("SELECT rc.id,rc.version,rc.created_at createdAt,rc.updated_at updatedAt,"+
 created+" createdActor, CASE WHEN rc.version=1 THEN NULL ELSE "+updated+" END updatedActor"+
 " FROM running_classes rc WHERE rc.center_id=?").bind(env.APP_ENV,env.APP_ENV,centerId).all<ActorRow>();
 const admitted=new Map(rows.map(row=>[row.id,row]));
 const exact=result.results.filter(row=>{
  const prior=admitted.get(row.id);
  return prior?.version===row.version&&prior.createdAt===row.createdAt&&prior.updatedAt===row.updatedAt;
 });
 const ids=exact.flatMap(row=>[row.createdActor,row.updatedActor]).filter((id):id is string=>id!==null);
 const names=(await resolvePayrollVerifiedNames(env.DB,[],ids)).actors;
 const resource={centerId:parseCanonicalId<"center">(centerId)};
 await access.validatePrincipal(principal);
 await access.authorizeSurface(principal,"BO",resource);
 await access.authorize(principal,"membership.subscription.view",resource);
 if(!await canReadActorNames(access,principal,centerId))return withoutNames;
 const byId=new Map(exact.map(row=>[row.id,row]));
 return rows.map(row=>{
  const a=byId.get(String(row.id));
  const createdByName=a?.createdActor?names.get(a.createdActor)??null:null;
  const updatedByName=a?.version===1&&a.createdAt===a.updatedAt?createdByName:a?.updatedActor?names.get(a.updatedActor)??null:null;
  return {...row,createdByName,updatedByName};
 });
}
