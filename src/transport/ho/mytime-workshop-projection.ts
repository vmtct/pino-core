// PAP-2163: minimal event-sourced reference labels; derive IDs from authorized rows only.
import type {WorkshopEvent,WorkshopCaller} from "../../modules/learning-mission/application/mytime-workshop-service";
import {readWorkshopCenterLabels} from "../../modules/center/application/workshop-center-labels";
import {readWorkshopMissionLabels} from "../../modules/learning-mission/application/workshop-mission-labels";
import {readWorkshopSpecialtyLabels} from "../../modules/catalog/application/workshop-specialty-labels";
import {readWorkshopStaffLabels} from "../../modules/workforce/application/workshop-staff-labels";
import {resolvePayrollVerifiedNames} from "../../modules/workforce/application/payroll-verified-name";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
function nonnull(v:string|null):v is string{return v!==null;}
export async function projectWorkshopRows(db:D1Database,events:readonly WorkshopEvent[]){
 const staff=events.flatMap(e=>[e.eventLeadStaffId,e.academicLeadStaffId,...e.otherStaffIds]).filter(nonnull);
 const [centers,missions,specialties,staffNames,actors]=await Promise.all([
  readWorkshopCenterLabels(db,events.map(e=>e.centerId)),
  readWorkshopMissionLabels(db,events.flatMap(e=>e.missionIds)),
  readWorkshopSpecialtyLabels(db,events.map(e=>e.specialtyId).filter(nonnull)),
  readWorkshopStaffLabels(db,staff),
  resolvePayrollVerifiedNames(db,[],events.flatMap(e=>[e.createdBy,e.updatedBy])),
 ]);
 const ref=(id:string,map:ReadonlyMap<string,string>)=>({id,label:map.get(id)??null});
 const maybe=(id:string|null,map:ReadonlyMap<string,string>)=>id===null?null:ref(id,map);
 return events.map(e=>({...e,createdByName:actors.actors.get(e.createdBy)??null,updatedByName:actors.actors.get(e.updatedBy)??null,
  references:{center:ref(e.centerId,centers),missions:e.missionIds.map(id=>ref(id,missions)),specialty:maybe(e.specialtyId,specialties),eventLead:maybe(e.eventLeadStaffId,staffNames),academicLead:maybe(e.academicLeadStaffId,staffNames),otherStaff:e.otherStaffIds.map(id=>ref(id,staffNames))}}));
}
type HistoryRow={id:string;occurred_at:string;actor_id:string|null;action:string;payload_json:string};
function invalidHistory():never{throw new DomainError({code:ErrorCode.Conflict,message:"Workshop history snapshot is invalid",category:"conflict",httpStatus:409});}
function payload(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))invalidHistory();return value as Record<string,unknown>;}
const ALLOWED=["name","centerId","startAt","endAt","missionIds","specialtyId","capacity","eventLeadStaffId","academicLeadStaffId","otherStaffIds","status","version"] as const;
function snapshot(v:unknown,center:string|null){
 if(v===null)return null;const p=payload(v);
 if(center!==null&&p.centerId!==center)return null;
 return Object.fromEntries(ALLOWED.filter(k=>Object.hasOwn(p,k)).map(k=>[k,p[k]]));
}
export async function readWorkshopHistory(db:D1Database,event:WorkshopEvent,caller:WorkshopCaller,limit:number,beforeId:string|null){
 const center=caller.surface==="BO"?event.centerId:null;
 const query=`SELECT a.id,a.occurred_at,a.actor_id,a.action,a.payload_json
 FROM audit_events a JOIN mytime_workshop_events e ON e.id=a.subject_id
 WHERE a.subject_type='mytime_workshop' AND a.subject_id=? AND a.outcome='succeeded'
 AND a.action IN ('learning.mytime_workshop_create','learning.mytime_workshop_patch','learning.mytime_workshop_cancel')
 AND e.version=?
 AND (? IS NULL OR (e.center_id=? AND json_extract(a.payload_json,'$.after.centerId')=?))
 AND (? IS NULL OR a.id<?) ORDER BY a.id DESC LIMIT ?`;
 const rows=(await db.prepare(query).bind(event.id,event.version,center,center,center,beforeId,beforeId,limit+1).all<HistoryRow>()).results;
 const shown=rows.slice(0,limit),names=(await resolvePayrollVerifiedNames(db,[],shown.map(r=>r.actor_id).filter(nonnull))).actors;
 return {events:shown.map(r=>{const p=payload(JSON.parse(r.payload_json) as unknown);return {id:r.id,occurredAt:r.occurred_at,action:r.action,actorName:r.actor_id?names.get(r.actor_id)??null:null,before:snapshot(p.before,center),after:snapshot(p.after,center),noteChanged:p.noteChanged===true,facebookUrlChanged:p.facebookUrlChanged===true};}),nextBeforeId:rows.length>limit?shown.at(-1)?.id??null:null};
}
