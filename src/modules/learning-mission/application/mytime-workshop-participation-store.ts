// PAP-2240 / Atomic D1 persistence for Participation, guardian consent and Usage.
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {createCanonicalId,isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import type {
  CreateParticipationCommand,
  GuardianEligibility,

  ParticipationDetail,
  ParticipationProjection,
  ParticipationReceipt,
  ParticipationStore,
  RecordUsageCommand,
  UsageProjection,
} from "./mytime-workshop-participation-service";

type SummaryRow={
  id:string;event_id:string;center_id:string;person_id:string;person_label:string;workshop_name:string;event_type:"WORKSHOP"|"OPEN_STUDIO"|"RECITAL"|"SHOWCASE"|"COMMUNITY";center_name:string;
  status:"INVITED"|"USED";version:number;group_key:"ART"|"PIANO"|null;usage_count:number;
  created_at:string;created_by:string;updated_at:string;updated_by:string;
};
type UsageRow={
  id:string;participation_id:string;event_id:string;center_id:string;person_id:string;occurred_at:string;
  group_key:"ART"|"PIANO"|null;note:string|null;created_at:string;created_by:string;
};
type StudentMinorRow={id:string;birth_year:number|null;birth_month:number|null;birth_day:number|null};
type GuestRow={category:string;guardian_parent_user_id:string|null;birth_date:string|null};

const SUMMARY=
  "SELECT p.id,p.event_id,p.center_id,p.person_id,p.status,p.version,p.created_at,p.updated_at,"+
  "e.name AS workshop_name,e.event_type,c.display_name AS center_name,"+
  "COALESCE("+
  "(SELECT s.display_name FROM person_student_profile_links l JOIN student_profile_identity_view s ON s.id=l.student_profile_id WHERE l.person_id=p.person_id LIMIT 1),"+
  "(SELECT s.display_name FROM person_student_profile_explicit_links l JOIN student_profile_identity_view s ON s.id=l.student_profile_id WHERE l.person_id=p.person_id LIMIT 1),"+
  "(SELECT parent.display_name FROM person_parent_user_links l JOIN parent_user_identity_view parent ON parent.id=l.parent_user_id WHERE l.person_id=p.person_id LIMIT 1),"+
  "(SELECT guest.name FROM mytime_guest_identity_view guest WHERE guest.person_id=p.person_id ORDER BY guest.created_at DESC LIMIT 1),"+
  "(SELECT staff.display_label FROM person_staff_member_links l JOIN workforce_staff_members staff ON staff.id=l.staff_member_id WHERE l.person_id=p.person_id LIMIT 1),"+
  "'Person '||substr(p.person_id,-4)) AS person_label,"+
  "(SELECT u.group_key FROM mytime_workshop_usage_instances u WHERE u.participation_id=p.id ORDER BY u.occurred_at DESC,u.id DESC LIMIT 1) AS group_key,"+
  "(SELECT COUNT(*) FROM mytime_workshop_usage_instances u WHERE u.participation_id=p.id) AS usage_count,"+
  "COALESCE((SELECT staff.display_label FROM access_users au JOIN workforce_staff_members staff ON staff.id=au.staff_member_id WHERE au.id=p.created_by_user_id),"+
  "(SELECT identity.normalized_email FROM access_user_external_identities identity WHERE identity.user_id=p.created_by_user_id ORDER BY identity.id LIMIT 1),p.created_by_user_id) AS created_by,"+
  "COALESCE((SELECT staff.display_label FROM access_users au JOIN workforce_staff_members staff ON staff.id=au.staff_member_id WHERE au.id=p.updated_by_user_id),"+
  "(SELECT identity.normalized_email FROM access_user_external_identities identity WHERE identity.user_id=p.updated_by_user_id ORDER BY identity.id LIMIT 1),p.updated_by_user_id) AS updated_by "+
  "FROM mytime_workshop_participations p JOIN mytime_workshop_events e ON e.id=p.event_id "+
  "JOIN centers c ON c.id=p.center_id";

function groupLabel(group:"ART"|"PIANO"|null):string|null {
  return group==="ART"?"Hội họa":group==="PIANO"?"Piano":null;
}
function project(r:SummaryRow):ParticipationProjection {
  return {
    id:r.id,eventId:r.event_id,centerId:r.center_id,personId:r.person_id,person:r.person_label,
    workshop:r.workshop_name,eventType:r.event_type,center:r.center_name,status:r.status,version:r.version,
    group:groupLabel(r.group_key),usageCount:Number(r.usage_count),
    createdAt:r.created_at,createdBy:r.created_by,updatedAt:r.updated_at,updatedBy:r.updated_by,
  };
}
function projectUsage(r:UsageRow):UsageProjection {
  return {
    id:r.id,participationId:r.participation_id,eventId:r.event_id,centerId:r.center_id,personId:r.person_id,
    occurredAt:r.occurred_at,group:r.group_key,note:r.note,createdAt:r.created_at,createdBy:r.created_by,
  };
}
function conflict():never {
  throw new DomainError({code:ErrorCode.Conflict,message:"Participation changed or duplicate",category:"conflict",httpStatus:409});
}
function actor(ctx:RequestContext,actorId:string) {
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==actorId||ctx.actor.support) conflict();
  return parseCanonicalId<"access_user">(actorId);
}
function auditInsert(db:D1Database,event:ReturnType<typeof createAuditEvent>,guard:string,params:(string|number|null)[]=[]):D1PreparedStatement {
  return db.prepare(
    "INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) "+
    "SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE "+guard
  ).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...params);
}
function message(error:unknown):string {
  return error instanceof Error?error.message:String(error);
}

export class D1MyTimeWorkshopParticipationStore implements ParticipationStore {
  constructor(private readonly db:D1Database){}

  async get(id:string,centerId:string|null):Promise<ParticipationProjection|null>{
    if(!isCanonicalId(id)) return null;
    const row=await this.db.prepare(SUMMARY+" WHERE p.id=?"+(centerId===null?"":" AND p.center_id=?"))
      .bind(...(centerId===null?[id]:[id,centerId])).first<SummaryRow>();
    return row?project(row):null;
  }
  async detail(id:string,centerId:string|null):Promise<ParticipationDetail|null>{
    const participation=await this.get(id,centerId);
    if(!participation)return null;
    const rows=await this.db.prepare(
      "SELECT u.id,u.participation_id,u.event_id,u.center_id,u.person_id,u.occurred_at,u.group_key,u.note,u.created_at,"+
      "COALESCE((SELECT staff.display_label FROM access_users au JOIN workforce_staff_members staff ON staff.id=au.staff_member_id WHERE au.id=u.created_by_user_id),"+
      "(SELECT identity.normalized_email FROM access_user_external_identities identity WHERE identity.user_id=u.created_by_user_id ORDER BY identity.id LIMIT 1),u.created_by_user_id) AS created_by "+
      "FROM mytime_workshop_usage_instances u WHERE u.participation_id=? ORDER BY u.occurred_at DESC,u.id DESC"
    ).bind(id).all<UsageRow>();
    return {participation,usages:rows.results.map(projectUsage)};
  }
  async list(centerId:string|null,eventId:string|null,limit:number,beforeId:string|null):Promise<ParticipationProjection[]>{
    const clauses:string[]=[],params:(string|number)[]=[];
    if(centerId!==null){clauses.push("p.center_id=?");params.push(centerId);}
    if(eventId!==null){clauses.push("p.event_id=?");params.push(eventId);}
    if(beforeId!==null){clauses.push("p.id<?");params.push(beforeId);}
    const rows=await this.db.prepare(SUMMARY+(clauses.length?" WHERE "+clauses.join(" AND "):"")+" ORDER BY p.id DESC LIMIT ?")
      .bind(...params,limit).all<SummaryRow>();
    return rows.results.map(project);
  }
  async receipt(actorId:string,action:"CREATE_PARTICIPATION"|"RECORD_USAGE",keyHash:string):Promise<ParticipationReceipt|null>{
    const row=await this.db.prepare(
      "SELECT fingerprint,participation_id,usage_id,committed_version FROM mytime_workshop_participation_receipts WHERE actor_id=? AND action=? AND key_hash=?"
    ).bind(actorId,action,keyHash).first<{fingerprint:string;participation_id:string;usage_id:string|null;committed_version:number}>();
    return row?{fingerprint:row.fingerprint,participationId:row.participation_id,usageId:row.usage_id,committedVersion:row.committed_version}:null;
  }
  async guardianEligibility(personId:string,eventStartAt:string,centerId:string):Promise<GuardianEligibility>{
    const students=await this.db.prepare(
      "SELECT s.id,s.birth_year,s.birth_month,s.birth_day FROM ("+
      "SELECT student_profile_id FROM person_student_profile_links WHERE person_id=? UNION ALL "+
      "SELECT student_profile_id FROM person_student_profile_explicit_links WHERE person_id=?) link "+
      "JOIN student_profile_identity_view s ON s.id=link.student_profile_id"
    ).bind(personId,personId).all<StudentMinorRow>();
    const guests=await this.db.prepare(
      "SELECT guest.category,CASE WHEN parent.status='ACTIVE' THEN guest.guardian_parent_user_id ELSE NULL END AS guardian_parent_user_id,guest.birth_date FROM mytime_guest_identity_view guest "+"\n"+      "LEFT JOIN parent_user_identity_view parent ON parent.id=guest.guardian_parent_user_id WHERE guest.person_id=? AND guest.center_id=?"
    ).bind(personId,centerId).all<GuestRow>();
    const eventDate=await this.localDate(eventStartAt,centerId);
    const requiresStudentConsent=students.results.some((student:StudentMinorRow)=>this.isMinor(student.birth_year,student.birth_month,student.birth_day,eventDate));
    const minorGuests=guests.results.filter((guest:GuestRow)=>guest.category==="MINOR");
    const unknownGuestsNeedingConsent=guests.results.filter((guest:GuestRow)=>guest.category==="UNKNOWN"&&(guest.birth_date===null||this.isBirthDateMinor(guest.birth_date,eventDate)));
    const requiresConsent=requiresStudentConsent||minorGuests.length>0||unknownGuestsNeedingConsent.length>0;
    const guardianIds=new Set<string>();
    if(requiresStudentConsent){
      const ids=await this.db.prepare(
        "SELECT DISTINCT guardian.parent_user_id FROM guardian_relationships guardian "+
        "JOIN parent_user_identity_view parent ON parent.id=guardian.parent_user_id AND parent.status='ACTIVE' "+
        "WHERE guardian.status='ACTIVE' AND guardian.effective_from<=? "+
        "AND (guardian.effective_until_exclusive IS NULL OR ?<guardian.effective_until_exclusive) "+
        "AND guardian.student_id IN ("+
        "SELECT student_profile_id FROM person_student_profile_links WHERE person_id=? UNION ALL "+
        "SELECT student_profile_id FROM person_student_profile_explicit_links WHERE person_id=?)"
      ).bind(eventStartAt,eventStartAt,personId,personId).all<{parent_user_id:string}>();
      for(const row of ids.results) guardianIds.add(row.parent_user_id);
    }
    for(const guest of [...minorGuests,...unknownGuestsNeedingConsent]){
      if(guest.guardian_parent_user_id) guardianIds.add(guest.guardian_parent_user_id);
    }
    return {requiresConsent,guardianParentUserIds:[...guardianIds]};
  }
  private async localDate(at:string,centerId:string):Promise<string>{
    const row=await this.db.prepare("SELECT time_zone FROM centers WHERE id=?").bind(centerId).first<{time_zone:string}>();
    let parts:string;
    try{
      parts=new Intl.DateTimeFormat("en-CA",{timeZone:row?.time_zone||"UTC",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(at));
    }catch{
      parts=new Date(at).toISOString().slice(0,10);
    }
    return parts;
  }
  private isMinor(year:number|null,month:number|null,day:number|null,eventDate:string):boolean{
    const parsed=/^(\d{4})-(\d{2})-(\d{2})$/.exec(eventDate);
    if(!parsed||year===null||month===null) return true;
    const eventYear=Number(parsed[1]),eventMonth=Number(parsed[2]),eventDay=Number(parsed[3]);
    const age=eventYear-year;
    if(age<18)return true;
    if(age>18)return false;
    if(eventMonth<month)return true;
    if(eventMonth>month)return false;
    if(day===null)return true;
    return eventDay<day;
  }
  private isBirthDateMinor(birthDate:string,eventDate:string):boolean{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))return true;
    const birth=/^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
    const event=/^(\d{4})-(\d{2})-(\d{2})$/.exec(eventDate);
    if(!birth||!event)return true;
    const birthYear=Number(birth[1]),birthMonth=Number(birth[2]),birthDay=Number(birth[3]);
    const eventYear=Number(event[1]),eventMonth=Number(event[2]),eventDay=Number(event[3]);
    const age=eventYear-birthYear;
    return age<18||(age===18&&(eventMonth<birthMonth||(eventMonth===birthMonth&&eventDay<birthDay)));
  }

  async commitCreate(context:RequestContext,command:CreateParticipationCommand):Promise<void>{
    const p=command.participation,actorId=actor(context,command.actorId),at=p.createdAt;
    const auditContext:RequestContext={requestId:context.requestId,environment:context.environment,...(context.actor?{actor:context.actor}:{})};
    const pAudit=createAuditEvent(auditContext,"learning.mytime_participation_created","mytime_workshop_participation",
      parseCanonicalId<"mytime_workshop_participation">(p.id),
      {eventId:p.eventId,centerId:p.centerId,personId:p.personId,version:1,guardianConsentRecorded:Boolean(command.guardianConsent)},undefined,at);
    const consentId=command.guardianConsent?createCanonicalId<"mytime_workshop_guardian_consent">():null;
    const consentAudit=command.guardianConsent&&consentId?createAuditEvent(auditContext,
      "learning.mytime_participation_guardian_consent_recorded","mytime_workshop_participation_guardian_consent",
      parseCanonicalId<"mytime_workshop_guardian_consent">(consentId),
      {participationId:p.id,guardianParentUserId:command.guardianConsent.guardianParentUserId,policyVersion:command.guardianConsent.policyVersion,source:"STAFF_RECORDED"},undefined,at):null;
    const statements:D1PreparedStatement[]=[
      this.db.prepare(
        "INSERT INTO mytime_workshop_participations(id,event_id,center_id,person_id,status,version,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) "+
        "VALUES(?,?,?,?,'INVITED',1,?,?,?,?,?)"
      ).bind(p.id,p.eventId,p.centerId,p.personId,p.createdAt,actorId,p.updatedAt,actorId,pAudit.id),
    ];
    if(command.guardianConsent&&consentId&&consentAudit){
      statements.push(auditInsert(this.db,consentAudit,"EXISTS(SELECT 1 FROM mytime_workshop_participations WHERE id=? AND event_id=? AND center_id=?)",[p.id,p.eventId,p.centerId]));
      statements.push(this.db.prepare(
        "INSERT INTO mytime_workshop_participation_guardian_consents(id,participation_id,guardian_parent_user_id,policy_version,consented_at,recorded_at,recorded_by_user_id,consent_source,audit_event_id) "+
        "VALUES(?,?,?,?,?,?,?,'STAFF_RECORDED',?)"
      ).bind(consentId,p.id,command.guardianConsent.guardianParentUserId,command.guardianConsent.policyVersion,at,at,actorId,consentAudit.id));
    }
    statements.push(auditInsert(this.db,pAudit,
      "EXISTS(SELECT 1 FROM mytime_workshop_participations WHERE id=? AND version=1 AND last_audit_event_id=?)",[p.id,pAudit.id]));
    statements.push(this.db.prepare(
      "INSERT INTO mytime_workshop_participation_receipts(actor_id,action,key_hash,fingerprint,participation_id,usage_id,committed_version,audit_event_id) "+
      "SELECT ?,'CREATE_PARTICIPATION',?,?,?,NULL,1,? WHERE EXISTS(SELECT 1 FROM mytime_workshop_participations WHERE id=? AND last_audit_event_id=?)"
    ).bind(actorId,command.keyHash,command.fingerprint,p.id,pAudit.id,p.id,pAudit.id));
    try{
      await new D1AtomicWriter(this.db).commit(statements);
    }catch(error){
      const text=message(error);
      if(text.includes("UNIQUE constraint failed: mytime_workshop_participations.event_id")||
         text.includes("WORKSHOP_GUARDIAN_CONSENT_NOT_CURRENT")||text.includes("WORKSHOP_PARTICIPATION_INITIAL_STATE")) conflict();
      throw error;
    }
  }

  async commitUsage(context:RequestContext,command:RecordUsageCommand):Promise<void>{
    const actorId=actor(context,command.actorId),now=command.recordedAt;
    const usageAt=command.usage.occurredAt??now;
    const usageAudit=createAuditEvent(context,"learning.mytime_usage_instance_recorded","mytime_workshop_usage_instance",
      parseCanonicalId<"mytime_workshop_usage_instance">(command.usageId),
      {participationId:command.participationId,eventId:command.eventId,centerId:command.centerId,personId:command.personId,
        occurredAt:usageAt,group:command.usage.group,notePresent:command.usage.note!==null},undefined,now);
    const participationAudit=createAuditEvent(context,"learning.mytime_participation_used","mytime_workshop_participation",
      parseCanonicalId<"mytime_workshop_participation">(command.participationId),
      {eventId:command.eventId,centerId:command.centerId,personId:command.personId,fromVersion:command.expectedVersion,toVersion:command.expectedVersion+1},undefined,now);
    const marker=this.db.prepare(
      "SELECT CASE WHEN EXISTS(SELECT 1 FROM mytime_workshop_participations p JOIN mytime_workshop_events e ON e.id=p.event_id "+
      "WHERE p.id=? AND p.event_id=? AND p.center_id=? AND p.person_id=? AND p.version=? AND e.status='SCHEDULED' AND e.center_id=p.center_id) "+
      "THEN 1 ELSE abs(-9223372036854775808) END AS participation_marker"
    ).bind(command.participationId,command.eventId,command.centerId,command.personId,command.expectedVersion);
    const statements:D1PreparedStatement[]=[
      marker,
      auditInsert(this.db,usageAudit,
        "EXISTS(SELECT 1 FROM mytime_workshop_participations WHERE id=? AND version=?)",[command.participationId,command.expectedVersion]),
      this.db.prepare(
        "INSERT INTO mytime_workshop_usage_instances(id,participation_id,event_id,center_id,person_id,occurred_at,group_key,note,created_at,created_by_user_id,audit_event_id) "+
        "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
      ).bind(command.usageId,command.participationId,command.eventId,command.centerId,command.personId,usageAt,command.usage.group,command.usage.note,now,actorId,usageAudit.id),
      this.db.prepare(
        "UPDATE mytime_workshop_participations SET status='USED',version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? "+
        "WHERE id=? AND event_id=? AND center_id=? AND person_id=? AND version=? AND EXISTS(SELECT 1 FROM mytime_workshop_usage_instances WHERE id=? AND participation_id=?)"
      ).bind(now,actorId,participationAudit.id,command.participationId,command.eventId,command.centerId,command.personId,command.expectedVersion,command.usageId,command.participationId),
      auditInsert(this.db,participationAudit,
        "EXISTS(SELECT 1 FROM mytime_workshop_participations WHERE id=? AND version=? AND status='USED' AND last_audit_event_id=?)",
        [command.participationId,command.expectedVersion+1,participationAudit.id]),
      this.db.prepare(
        "INSERT INTO mytime_workshop_participation_receipts(actor_id,action,key_hash,fingerprint,participation_id,usage_id,committed_version,audit_event_id) "+
        "SELECT ?,'RECORD_USAGE',?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM mytime_workshop_participations WHERE id=? AND version=? AND last_audit_event_id=?)"
      ).bind(actorId,command.keyHash,command.fingerprint,command.participationId,command.usageId,command.expectedVersion+1,participationAudit.id,
        command.participationId,command.expectedVersion+1,participationAudit.id),
    ];
    try{
      await new D1AtomicWriter(this.db).commit(statements);
    }catch(error){
      const text=message(error);
      if(text.includes("UNIQUE constraint failed: mytime_workshop_participation_receipts")||
         text.includes("UNIQUE constraint failed: mytime_workshop_participations.event_id")||
         text.includes("WORKSHOP_USAGE_PARTICIPATION_MISMATCH")||text.includes("WORKSHOP_PARTICIPATION_IMMUTABLE_SCOPE")) conflict();
      throw error;
    }
  }
}