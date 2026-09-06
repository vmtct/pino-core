import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../../platform/persistence/atomic-writer";
import type { TimekeepingSessionId } from "../../domain/timekeeping";
import type {
  StaffDutyAcknowledgement,
  StaffDutyAcknowledgementRepository,
  StaffDutyCheckoutException,
  StaffDutyCheckoutExceptionRepository,
} from "../../domain/staff-duty-runtime";

interface AckRow {
  id:string;staff_member_id:string;center_id:string;work_date:string;briefing_ref:string;
  briefing_revision:string;acknowledged_at:string;actor_user_id:string;
}
interface ExceptionRow {
  id:string;timekeeping_session_id:string;staff_member_id:string;center_id:string;reason:string;
  obligation_refs_json:string;obligation_set_hash:string;status:"REQUESTED"|"APPROVED";
  requested_at:string;requested_by_user_id:string;approved_at:string|null;
  approved_by_user_id:string|null;approval_proof_ref:string|null;version:number;
}

export class D1StaffDutyRepository implements StaffDutyAcknowledgementRepository, StaffDutyCheckoutExceptionRepository {
  constructor(private readonly db:D1Database){}

  async find(input:Parameters<StaffDutyAcknowledgementRepository["find"]>[0]):Promise<StaffDutyAcknowledgement|null>{
    const row=await this.db.prepare(`SELECT * FROM workforce_staff_duty_acknowledgements WHERE staff_member_id=? AND center_id=? AND work_date=? AND briefing_ref=? AND briefing_revision=?`).bind(input.staffMemberId,input.centerId,input.workDate,input.briefingRef,input.briefingRevision).first<AckRow>();
    return row?mapAck(row):null;
  }

  async createAcknowledgement(value:StaffDutyAcknowledgement,audit?:D1PreparedStatement):Promise<StaffDutyAcknowledgement>{
    try{
      const insert=this.db.prepare(`INSERT INTO workforce_staff_duty_acknowledgements(id,staff_member_id,center_id,work_date,briefing_ref,briefing_revision,acknowledged_at,actor_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)`).bind(value.id,value.staffMemberId,value.centerId,value.workDate,value.briefingRef,value.briefingRevision,value.acknowledgedAt,value.actorUserId,value.acknowledgedAt);
      await new D1AtomicWriter(this.db).commit(audit?[insert,audit]:[insert]);
    }catch(error){
      const existing=await this.find(value);
      if(existing)return existing;
      throw error;
    }
    return value;
  }

  async findLatestForSession(sessionId:TimekeepingSessionId):Promise<StaffDutyCheckoutException|null>{
    const row=await this.db.prepare(`SELECT * FROM workforce_staff_duty_checkout_exceptions WHERE timekeeping_session_id=? ORDER BY requested_at DESC,id DESC LIMIT 1`).bind(sessionId).first<ExceptionRow>();
    return row?mapException(row):null;
  }

  async findById(id:CanonicalId<"staff_duty_checkout_exception">):Promise<StaffDutyCheckoutException|null>{
    const row=await this.db.prepare(`SELECT * FROM workforce_staff_duty_checkout_exceptions WHERE id=?`).bind(id).first<ExceptionRow>();
    return row?mapException(row):null;
  }

  async listForCenter(centerId:CanonicalId<"center">,input:{limit?:number;cursor?:{requestedAt:string;id:CanonicalId<"staff_duty_checkout_exception">}|null}={}):Promise<{items:StaffDutyCheckoutException[];nextCursor:{requestedAt:string;id:CanonicalId<"staff_duty_checkout_exception">}|null}>{
    const bounded=Math.max(1,Math.min(200,Math.trunc(input.limit??100)));
    const cursor=input.cursor;
    const statement=cursor
      ? this.db.prepare(`SELECT * FROM workforce_staff_duty_checkout_exceptions WHERE center_id=? AND (requested_at<? OR (requested_at=? AND id<?)) ORDER BY requested_at DESC,id DESC LIMIT ?`).bind(centerId,cursor.requestedAt,cursor.requestedAt,cursor.id,bounded+1)
      : this.db.prepare(`SELECT * FROM workforce_staff_duty_checkout_exceptions WHERE center_id=? ORDER BY requested_at DESC,id DESC LIMIT ?`).bind(centerId,bounded+1);
    const rows=await statement.all<ExceptionRow>();
    const mapped=rows.results.map(mapException),hasMore=mapped.length>bounded,items=hasMore?mapped.slice(0,bounded):mapped;
    const tail=items.at(-1)??null;
    return{items,nextCursor:hasMore&&tail?{requestedAt:tail.requestedAt,id:tail.id}:null};
  }

  async createException(value:StaffDutyCheckoutException,audit?:D1PreparedStatement):Promise<StaffDutyCheckoutException>{
    try{
      const insert=this.db.prepare(`INSERT INTO workforce_staff_duty_checkout_exceptions(id,timekeeping_session_id,staff_member_id,center_id,reason,obligation_refs_json,obligation_set_hash,status,requested_at,requested_by_user_id,approved_at,approved_by_user_id,approval_proof_ref,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'REQUESTED',?,?,NULL,NULL,NULL,1,?,?)`).bind(value.id,value.timekeepingSessionId,value.staffMemberId,value.centerId,value.reason,JSON.stringify(value.obligationRefs),value.obligationSetHash,value.requestedAt,value.requestedByUserId,value.requestedAt,value.requestedAt);
      await new D1AtomicWriter(this.db).commit(audit?[insert,audit]:[insert]);
    }catch(error){
      const existing=await this.findLatestForSession(value.timekeepingSessionId);
      if(existing?.obligationSetHash===value.obligationSetHash)return existing;
      throw error;
    }
    return value;
  }

  async approve(input:Parameters<StaffDutyCheckoutExceptionRepository["approve"]>[0],audit?:D1PreparedStatement):Promise<StaffDutyCheckoutException>{
    const update=this.db.prepare(`UPDATE workforce_staff_duty_checkout_exceptions SET status='APPROVED',approved_at=?,approved_by_user_id=?,approval_proof_ref=?,updated_at=?,version=version+1 WHERE id=? AND status='REQUESTED' AND version=? AND obligation_set_hash=?`).bind(input.approvedAt,input.approvedByUserId,input.approvalProofRef,input.approvedAt,input.id,input.expectedVersion,input.expectedObligationSetHash);
    const results=await new D1AtomicWriter(this.db).commit(audit?[update,audit]:[update]);
    if(Number(results[0]?.meta.changes??0)!==1)conflict("Checkout exception context is stale or already approved");
    const updated=await this.findById(input.id);
    if(!updated)conflict("Checkout exception disappeared after approval");
    return updated;
  }
}

function mapAck(row:AckRow):StaffDutyAcknowledgement{return{
  id:parseCanonicalId<"staff_duty_acknowledgement">(row.id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),centerId:parseCanonicalId<"center">(row.center_id),workDate:row.work_date,briefingRef:row.briefing_ref,briefingRevision:row.briefing_revision,acknowledgedAt:row.acknowledged_at,actorUserId:parseCanonicalId<"access_user">(row.actor_user_id),
};}
function mapException(row:ExceptionRow):StaffDutyCheckoutException{return{
  id:parseCanonicalId<"staff_duty_checkout_exception">(row.id),timekeepingSessionId:parseCanonicalId<"timekeeping_session">(row.timekeeping_session_id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),centerId:parseCanonicalId<"center">(row.center_id),reason:row.reason,obligationRefs:JSON.parse(row.obligation_refs_json) as string[],obligationSetHash:row.obligation_set_hash,status:row.status,requestedAt:row.requested_at,requestedByUserId:parseCanonicalId<"access_user">(row.requested_by_user_id),approvedAt:row.approved_at,approvedByUserId:row.approved_by_user_id?parseCanonicalId<"access_user">(row.approved_by_user_id):null,approvalProofRef:row.approval_proof_ref,version:row.version,
};}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingConflict,message,category:"conflict",httpStatus:409});}
