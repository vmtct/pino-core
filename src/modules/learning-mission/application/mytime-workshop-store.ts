// PAP-2169 / PAP-2163 PLT-MYTIME-WORKSHOP: owned D1 persistence, no cross-module catalog reads.
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {parseCanonicalId,isCanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {prepareWorkshopCenterCommitGuard} from "../../center/application/workshop-center-commit-guard";
import {prepareWorkshopSpecialtyCommitGuard} from "../../catalog/application/workshop-specialty-commit-guard";
import {prepareWorkshopFounderCommitGuard} from "../../access-control/application/workshop-founder-commit-guard";
import {prepareActiveStaffMemberCommitGuard} from "../../workforce/application/staff-record-creation";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {WorkshopStore,WorkshopEvent,WorkshopCommand,WorkshopReceipt} from "./mytime-workshop-service";
type Row={id:string;name:string;center_id:string;start_at:string;end_at:string;specialty_id:string|null;capacity:number|null;note:string|null;event_lead_staff_id:string|null;academic_lead_staff_id:string|null;facebook_url:string|null;status:"SCHEDULED"|"CANCELLED";version:number;created_at:string;updated_at:string;created_by_user_id:string;updated_by_user_id:string;missions_json:string;staff_json:string};
const SELECT=`SELECT e.*,
 (SELECT json_group_array(mission_id) FROM (SELECT mission_id FROM mytime_workshop_missions WHERE event_id=e.id ORDER BY mission_id)) AS missions_json,
 (SELECT json_group_array(staff_id) FROM (SELECT staff_id FROM mytime_workshop_other_staff WHERE event_id=e.id ORDER BY staff_id)) AS staff_json
 FROM mytime_workshop_events e`;
const GUARD="EXISTS(SELECT 1 FROM mytime_workshop_events WHERE id=? AND last_audit_event_id=?)";
function ids(json:string):string[]{
 const decoded:unknown=JSON.parse(json);
 if(!Array.isArray(decoded)||!decoded.every((v:unknown)=>typeof v==="string"&&isCanonicalId(v)))throw new Error("Invalid Workshop relation storage");
 return decoded;
}
function project(r:Row):WorkshopEvent{
 return {id:r.id,name:r.name,centerId:r.center_id,startAt:r.start_at,endAt:r.end_at,missionIds:ids(r.missions_json),specialtyId:r.specialty_id,capacity:r.capacity,note:r.note,eventLeadStaffId:r.event_lead_staff_id,academicLeadStaffId:r.academic_lead_staff_id,otherStaffIds:ids(r.staff_json),facebookUrl:r.facebook_url,status:r.status,version:r.version,createdAt:r.created_at,createdBy:r.created_by_user_id,updatedAt:r.updated_at,updatedBy:r.updated_by_user_id};
}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Workshop version or audit conflict",category:"conflict",httpStatus:409});}
function auditFields(e:WorkshopEvent){
 // Operational relation provenance; free text and external URL may contain private values.
 return {name:e.name,centerId:e.centerId,startAt:e.startAt,endAt:e.endAt,missionIds:e.missionIds,specialtyId:e.specialtyId,capacity:e.capacity,eventLeadStaffId:e.eventLeadStaffId,academicLeadStaffId:e.academicLeadStaffId,otherStaffIds:e.otherStaffIds,status:e.status,version:e.version};
}
export class D1MyTimeWorkshopStore implements WorkshopStore {
 constructor(private readonly db:D1Database){}
 async get(id:string,centerId:string|null){
  const row=await this.db.prepare(SELECT+" WHERE e.id=?"+(centerId===null?"":" AND e.center_id=?")).bind(...(centerId===null?[id]:[id,centerId])).first<Row>();
  return row?project(row):null;
 }
 async list(centerId:string|null,limit:number,beforeId:string|null){
  const clauses:string[]=[],params:(string|number)[]=[];
  if(centerId!==null){clauses.push("e.center_id=?");params.push(centerId);}
  if(beforeId!==null){clauses.push("e.id<?");params.push(beforeId);}
  const results=await this.db.prepare(SELECT+(clauses.length?" WHERE "+clauses.join(" AND "):"")+" ORDER BY e.id DESC LIMIT ?").bind(...params,limit).all<Row>();
  return results.results.map(project);
 }
 async receipt(actorId:string,action:WorkshopCommand["action"],keyHash:string):Promise<WorkshopReceipt|null>{
  const row=await this.db.prepare("SELECT fingerprint,event_id,committed_version FROM mytime_workshop_receipts WHERE actor_id=? AND action=? AND key_hash=?").bind(actorId,action,keyHash).first<{fingerprint:string;event_id:string;committed_version:number}>();
  return row?{fingerprint:row.fingerprint,eventId:row.event_id,committedVersion:row.committed_version}:null;
 }
 async commit(ctx:RequestContext,c:WorkshopCommand):Promise<void>{
  const e=c.event,old=c.action==="create"?null:await this.get(e.id,null);
  if(c.action!=="create"&&(!old||old.version!==c.expectedVersion||old.status!=="SCHEDULED"))conflict();
  if((c.action==="create"&&(c.expectedVersion!==null||e.version!==1||e.status!=="SCHEDULED"))||
    (c.action!=="create"&&(!old||e.version!==old.version+1||e.status!==(c.action==="cancel"?"CANCELLED":"SCHEDULED"))))conflict();
  if(ctx.actor?.actorType!=="founder"||ctx.actor.subject!==c.actorId||e.updatedBy!==c.actorId||(c.action==="create"&&e.createdBy!==c.actorId))conflict();
  const actorId=parseCanonicalId<"access_user">(c.actorId);
  const auditCtx:RequestContext={requestId:ctx.requestId,environment:ctx.environment,actor:{actorType:"user",actorId,subject:actorId}};
  const evt=createAuditEvent(auditCtx,"learning.mytime_workshop_"+c.action,"mytime_workshop",parseCanonicalId(e.id),
    {centerId:e.centerId,before:old?auditFields(old):null,after:auditFields(e),noteChanged:old?old.note!==e.note:e.note!==null,facebookUrlChanged:old?old.facebookUrl!==e.facebookUrl:e.facebookUrl!==null},undefined,e.updatedAt);
  const batch:D1PreparedStatement[]=[prepareWorkshopFounderCommitGuard(this.db,c.actorId)];
  if(c.action!=="cancel"){
   if(e.centerId!==old?.centerId)batch.push(prepareWorkshopCenterCommitGuard(this.db,e.centerId));
   for(const id of e.missionIds)if(!old?.missionIds.includes(id))batch.push(this.db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM learning_missions WHERE id=? AND status='ACTIVE' AND (category IS NULL OR category='MyTime')) THEN 1 ELSE abs(-9223372036854775808) END AS active_mission_guard").bind(id));
   if(e.specialtyId&&e.specialtyId!==old?.specialtyId)batch.push(prepareWorkshopSpecialtyCommitGuard(this.db,e.specialtyId));
   const previousStaff=new Set([old?.eventLeadStaffId,old?.academicLeadStaffId,...(old?.otherStaffIds??[])]);
   for(const id of new Set([e.eventLeadStaffId,e.academicLeadStaffId,...e.otherStaffIds]))if(id&&!previousStaff.has(id))batch.push(prepareActiveStaffMemberCommitGuard(this.db,parseCanonicalId<"staff_member">(id)));
  }
  if(c.action==="create"){
   batch.push(this.db.prepare(`INSERT INTO mytime_workshop_events
    (id,name,center_id,start_at,end_at,specialty_id,capacity,note,event_lead_staff_id,academic_lead_staff_id,facebook_url,status,version,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(e.id,e.name,e.centerId,e.startAt,e.endAt,e.specialtyId,e.capacity,e.note,e.eventLeadStaffId,e.academicLeadStaffId,e.facebookUrl,e.status,e.version,e.createdAt,e.createdBy,e.updatedAt,e.updatedBy,evt.id));
  }else if(c.action==="cancel"){
   // Cancel cannot rewrite any descriptive or relation fields.
   batch.push(this.db.prepare("UPDATE mytime_workshop_events SET status='CANCELLED',version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND version=? AND status='SCHEDULED'").bind(e.updatedAt,actorId,evt.id,e.id,c.expectedVersion));
  }else{
   batch.push(this.db.prepare(`UPDATE mytime_workshop_events SET name=?,center_id=?,start_at=?,end_at=?,specialty_id=?,capacity=?,note=?,event_lead_staff_id=?,academic_lead_staff_id=?,facebook_url=?,version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=?
    WHERE id=? AND version=? AND status='SCHEDULED'`).bind(e.name,e.centerId,e.startAt,e.endAt,e.specialtyId,e.capacity,e.note,e.eventLeadStaffId,e.academicLeadStaffId,e.facebookUrl,e.updatedAt,actorId,evt.id,e.id,c.expectedVersion));
  }
  // For a losing CAS the command's unique marker never exists, so no relation,
  // audit or receipt side effects. Receipts enforce at least one Mission.
  if(c.action!=="cancel"){
   for(const [table,column,values] of [["mytime_workshop_missions","mission_id",e.missionIds],["mytime_workshop_other_staff","staff_id",e.otherStaffIds]] as const){
    if(c.action==="patch")batch.push(this.db.prepare("DELETE FROM "+table+" WHERE event_id=? AND "+GUARD).bind(e.id,e.id,evt.id));
    batch.push(this.db.prepare("INSERT INTO "+table+"(event_id,"+column+") SELECT ?,value FROM json_each(?) WHERE "+GUARD).bind(e.id,JSON.stringify(values),e.id,evt.id));
   }
  }
  batch.push(this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE `+GUARD).bind(evt.id,evt.occurredAt,evt.requestId,evt.actorType,evt.actorId,evt.action,evt.subjectType,evt.subjectId,evt.outcome,evt.environment,JSON.stringify(evt.payload),evt.schemaVersion,e.id,evt.id));
  batch.push(this.db.prepare("INSERT INTO mytime_workshop_receipts(actor_id,action,key_hash,fingerprint,event_id,committed_version,audit_event_id) SELECT ?,?,?,?,?,?,? WHERE "+GUARD).bind(actorId,c.action,c.keyHash,c.fingerprint,e.id,e.version,evt.id,e.id,evt.id));
  await new D1AtomicWriter(this.db).commit(batch);
 }
}
