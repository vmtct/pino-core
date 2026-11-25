/** PAP-2370: canonical read composition; caller must authorize HO Founder. */
import {isCanonicalId} from "../platform/ids/canonical-id";
import {DomainError} from "../platform/errors/domain-error";
import {ErrorCode} from "../platform/errors/error-codes";
import type {DeliveryStatus} from "../modules/delivery/domain/topology";

type PageQuery={after:string|null;limit:number};
export type LearningSpaceQuery=PageQuery&{q:string;centerId:string|null;status:DeliveryStatus|null};
type SpaceRow={id:string;center_id:string;center_name:string;code:string;display_name:string;optimal_concurrent_capacity:number;hard_concurrent_capacity:number|null;status:DeliveryStatus;version:number;created_at:string;updated_at:string;created_actor:string|null;updated_actor:string|null;active_classes:number;reference_count:number};
type HistoryRow={id:string;occurred_at:string;action:string;actor_id:string|null};
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Learning Space directory query",category:"validation",httpStatus:400});}
function object(value:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))invalid();
 return value as Record<string,unknown>;
}
function canonical(value:unknown):string{if(typeof value!=="string"||!isCanonicalId(value))invalid();return value;}
function pageQuery(input:Record<string,unknown>):PageQuery{
 const {after=null,limit=25}=input;
 if(typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>100)invalid();
 return {after:after===null?null:canonical(after),limit};
}
export function learningSpaceDirectoryQuery(value:unknown):LearningSpaceQuery{
 const input=object(value,["q","centerId","status","after","limit"]);
 const {q="",centerId=null,status=null}=input;
 if(typeof q!=="string"||q.length>120||[...q].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))invalid();
 if(status!==null&&status!=="ACTIVE"&&status!=="INACTIVE"&&status!=="ARCHIVED")invalid();
 return {...pageQuery(input),q:q.trim().toLowerCase(),centerId:centerId===null?null:canonical(centerId),status};
}
export function learningSpaceRelatedQuery(value:unknown):PageQuery{return pageQuery(object(value,["after","limit"]));}
const SELECT=`SELECT s.*,c.display_name center_name,
 (SELECT CASE WHEN count(*)=1 THEN max(CASE WHEN a.actor_type='user' THEN a.actor_id END) END FROM audit_events a
  WHERE a.subject_type='learning_space' AND a.subject_id=s.id AND a.action='delivery.learning_space_created' AND a.outcome='succeeded' AND a.occurred_at=s.created_at) created_actor,
 (SELECT CASE WHEN count(*)=1 THEN max(CASE WHEN a.actor_type='user' THEN a.actor_id END) END FROM audit_events a
  WHERE a.subject_type='learning_space' AND a.subject_id=s.id AND a.outcome='succeeded' AND a.occurred_at=s.updated_at AND
   ((s.version=1 AND a.action='delivery.learning_space_created') OR (s.version>1 AND a.action='delivery.learning_space_updated' AND json_extract(a.payload_json,'$.beforeVersion')=s.version-1))) updated_actor,
 (SELECT count(*) FROM running_classes r WHERE r.learning_space_id=s.id AND r.status='ACTIVE') active_classes,
 ((SELECT count(*) FROM running_classes r WHERE r.learning_space_id=s.id)
 + (SELECT count(*) FROM sessions x WHERE x.learning_space_id=s.id)
 + (SELECT count(*) FROM workforce_staff_duty_instances d WHERE d.target_id=s.id)
 + (SELECT count(*) FROM workforce_staff_duty_instance_sources d WHERE d.learning_space_id=s.id)) reference_count
 FROM learning_spaces s JOIN centers c ON c.id=s.center_id`;
const historyActions=["delivery.learning_space_created","delivery.learning_space_updated","delivery.learning_space_deleted"] as const;
export class HoLearningSpaceDirectoryReadService{
 constructor(private readonly db:D1Database,private readonly actorNames:(ids:readonly string[])=>Promise<ReadonlyMap<string,string>>=()=>Promise.resolve(new Map())){}
 private async names(ids:(string|null)[]){const unique=[...new Set(ids.filter((id):id is string=>id!==null&&isCanonicalId(id)))];return unique.length?this.actorNames(unique):new Map<string,string>();}
 private async project(rows:SpaceRow[]){
  const names=await this.names(rows.flatMap(r=>[r.created_actor,r.updated_actor]));
  return rows.map(r=>({id:r.id,centerId:r.center_id,centerName:r.center_name,code:r.code,displayName:r.display_name,optimalConcurrentCapacity:r.optimal_concurrent_capacity,hardConcurrentCapacity:r.hard_concurrent_capacity,status:r.status,version:r.version,createdAt:r.created_at,updatedAt:r.updated_at,createdBy:r.created_actor?names.get(r.created_actor)??null:null,updatedBy:r.updated_actor?names.get(r.updated_actor)??null:null,activeClassCount:r.active_classes,referenceCount:r.reference_count}));
 }
 async page(query:LearningSpaceQuery){
  const {q,centerId,status,after,limit}=learningSpaceDirectoryQuery(query);
  const rows=(await this.db.prepare(SELECT+` WHERE (? IS NULL OR s.id>?) AND (? IS NULL OR s.center_id=?) AND (? IS NULL OR s.status=?) AND (?='' OR instr(lower(s.code),?)>0 OR instr(lower(s.display_name),?)>0 OR instr(lower(c.display_name),?)>0) ORDER BY s.id LIMIT ?`).bind(after,after,centerId,centerId,status,status,q,q,q,q,limit+1).all<SpaceRow>()).results;
  const items=await this.project(rows.slice(0,limit));return {items,nextAfter:rows.length>limit?items.at(-1)?.id??null:null};
 }
 async detail(id:string){const row=await this.db.prepare(SELECT+" WHERE s.id=?").bind(canonical(id)).first<SpaceRow>();return row?(await this.project([row]))[0]??null:null;}
 async classes(id:string,query:PageQuery){
  canonical(id);const {after,limit}=learningSpaceRelatedQuery(query);
  if(!await this.exists(id))return null;
  const rows=(await this.db.prepare(`SELECT id,operational_name displayName,center_id centerId,path_program_id pathProgramId,status,version FROM running_classes WHERE learning_space_id=? AND (? IS NULL OR id>?) ORDER BY id LIMIT ?`).bind(id,after,after,limit+1).all<{id:string;displayName:string;centerId:string;pathProgramId:string;status:DeliveryStatus;version:number}>()).results;
  const items=rows.slice(0,limit);return {items,nextAfter:rows.length>limit?items.at(-1)?.id??null:null};
 }
 async history(id:string,query:PageQuery){
  canonical(id);const {after,limit}=learningSpaceRelatedQuery(query);
  if(!await this.exists(id))return null;
  const rows=(await this.db.prepare(`SELECT id,occurred_at,action,CASE WHEN actor_type='user' THEN actor_id END actor_id FROM audit_events WHERE subject_type='learning_space' AND subject_id=? AND outcome='succeeded' AND action IN (?,?,?) AND (? IS NULL OR id<?) ORDER BY id DESC LIMIT ?`).bind(id,...historyActions,after,after,limit+1).all<HistoryRow>()).results;
  const selected=rows.slice(0,limit),names=await this.names(selected.map(r=>r.actor_id));
  const items=selected.map(r=>({id:r.id,occurredAt:r.occurred_at,action:r.action,actorName:r.actor_id?names.get(r.actor_id)??null:null}));
  return {items,nextAfter:rows.length>limit?items.at(-1)?.id??null:null};
 }
 private async exists(id:string){return Boolean(await this.db.prepare("SELECT id FROM learning_spaces WHERE id=?").bind(id).first());}
}
