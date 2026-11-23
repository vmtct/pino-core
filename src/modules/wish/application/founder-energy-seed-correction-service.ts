import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { reason, replay, validateReplay } from "../../participation/application/participation-support";

const CORRECTION_SCOPE="pinoria.energy_seed.founder_correction";
const CORRECTION_ACTION="PINORIA_ENERGY_SEED_FOUNDER_CORRECTED";
type Replay={idempotencyKeyHash:string;requestFingerprint:string};
interface EarnRow{id:string;student_profile_id:string;delta:number;reference_id:string;created_at:string;}
interface LedgerRow{id:string;delta:number;reason:string;reference_type:string;reference_id:string;balance_after:number;created_at:string;}
interface CorrectionAuditRow{id:string;subject_id:string;occurred_at:string;payload_json:string;}

export interface EnergySeedCorrectionResult{
  correctionEventId:CanonicalId<"audit_event">;
  studentProfileId:CanonicalId<"student_profile">;
  originalEarnLedgerId:CanonicalId<"pinoria_resource_ledger">;
  delta:number;
  energySeedBalanceAfter:number;
  correctionReason:string;
}
export interface EnergySeedResourceHistory{
  studentProfileId:CanonicalId<"student_profile">;
  displayName:string;
  studentStatus:string;
  energySeedBalance:number;
  events:Array<{
    id:string;eventType:"LEDGER"|"FOUNDER_CORRECTION";delta:number;reason:string;
    referenceType:string;referenceId:string;balanceAfter:number;createdAt:string;
    correctionReason:string|null;correctionEventId:string|null;correctionEligible:boolean;
  }>;
}
export class FounderEnergySeedCorrectionService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async listLearners(){
    const rows=(await this.db.prepare(`
      SELECT s.id,s.display_name,s.status,COALESCE(w.balance,0) energy_seed_balance,
        MAX(l.created_at) latest_earn_at,
        SUM(CASE WHEN NOT EXISTS(
          SELECT 1 FROM audit_events c
          WHERE c.action=? AND c.subject_type='pinoria_resource_ledger'
            AND c.subject_id=l.id AND c.outcome='succeeded'
        ) THEN 1 ELSE 0 END) uncorrected_attendance_earns
      FROM student_profile_identity_view s
      JOIN pinoria_resource_ledger l ON l.student_profile_id=s.id
        AND l.resource_type='ENERGY_SEED' AND l.reason='ATTENDANCE'
        AND l.reference_type='ATTENDANCE' AND l.delta>0
      LEFT JOIN pinoria_resource_wallets w
        ON w.student_profile_id=s.id AND w.resource_type='ENERGY_SEED'
      GROUP BY s.id,s.display_name,s.status,w.balance
      ORDER BY latest_earn_at DESC,s.display_name,s.id
      LIMIT 200
    `).bind(CORRECTION_ACTION).all<{
      id:string;display_name:string;status:string;energy_seed_balance:number;
      latest_earn_at:string;uncorrected_attendance_earns:number;
    }>()).results;
    return{learners:rows.map(row=>({
      studentProfileId:parseCanonicalId<"student_profile">(row.id),displayName:row.display_name,
      status:row.status,energySeedBalance:Number(row.energy_seed_balance),
      latestAttendanceEarnAt:row.latest_earn_at,
      uncorrectedAttendanceEarns:Number(row.uncorrected_attendance_earns),
    }))};
  }

  async history(studentProfileId:CanonicalId<"student_profile">):Promise<EnergySeedResourceHistory>{
    const student=await this.db.prepare(`SELECT display_name,status FROM student_profile_identity_view WHERE id=?`)
      .bind(studentProfileId).first<{display_name:string;status:string}>();
    if(!student)notFound("Learner not found");
    const wallet=await this.db.prepare(`
      SELECT balance FROM pinoria_resource_wallets
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED'
    `).bind(studentProfileId).first<{balance:number}>();
    const ledger=(await this.db.prepare(`
      SELECT id,delta,reason,reference_type,reference_id,balance_after,created_at
      FROM pinoria_resource_ledger
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED'
      ORDER BY created_at,id
    `).bind(studentProfileId).all<LedgerRow>()).results;
    const corrections=(await this.db.prepare(`
      SELECT c.id,c.subject_id,c.occurred_at,c.payload_json
      FROM audit_events c
      JOIN pinoria_resource_ledger l ON l.id=c.subject_id
      WHERE c.action=? AND c.subject_type='pinoria_resource_ledger'
        AND c.outcome='succeeded' AND l.student_profile_id=?
      ORDER BY c.occurred_at,c.id
    `).bind(CORRECTION_ACTION,studentProfileId).all<CorrectionAuditRow>()).results;
    const parsed=corrections.map(row=>this.projectCorrection(row));
    const byOriginal=new Map(parsed.map(item=>[item.originalEarnLedgerId,item]));
    const events:EnergySeedResourceHistory["events"]=[
      ...ledger.map(row=>{
        const correction=byOriginal.get(row.id as CanonicalId<"pinoria_resource_ledger">);
        return{id:row.id,eventType:"LEDGER" as const,delta:Number(row.delta),reason:row.reason,
          referenceType:row.reference_type,referenceId:row.reference_id,balanceAfter:Number(row.balance_after),
          createdAt:row.created_at,correctionReason:null,correctionEventId:correction?.correctionEventId??null,
          correctionEligible:row.reason==="ATTENDANCE"&&row.reference_type==="ATTENDANCE"&&row.delta>0&&!correction};
      }),
      ...parsed.map(item=>{
        const row=corrections.find(candidate=>candidate.id===item.correctionEventId)!;
        return{id:item.correctionEventId,eventType:"FOUNDER_CORRECTION" as const,delta:item.delta,
          reason:"FOUNDER_CORRECTION",referenceType:"RESOURCE_LEDGER",
          referenceId:item.originalEarnLedgerId,balanceAfter:item.energySeedBalanceAfter,
          createdAt:row.occurred_at,correctionReason:item.correctionReason,
          correctionEventId:item.correctionEventId,correctionEligible:false};
      }),
    ].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||(a.eventType===b.eventType?a.id.localeCompare(b.id):(a.eventType==="LEDGER"?-1:1)));
    return{studentProfileId,displayName:student.display_name,studentStatus:student.status,
      energySeedBalance:Number(wallet?.balance??0),events};
  }

  async correctAttendanceEarn(context:RequestContext,input:Replay&{
    studentProfileId:CanonicalId<"student_profile">;
    earnLedgerId:CanonicalId<"pinoria_resource_ledger">;
    correctionReason:string;
  }):Promise<EnergySeedCorrectionResult>{
    requireFounder(context);validateReplay(input);
    const prior=await replay<EnergySeedCorrectionResult>(this.db,CORRECTION_SCOPE,input);if(prior)return prior;
    const correctionReason=reason(input.correctionReason);
    const earn=await this.earn(input.studentProfileId,input.earnLedgerId);if(!earn)sourceInvalid();
    const existing=await this.existingCorrection(earn.id);
    if(existing){
      const projected=this.projectCorrection(existing);
      if(projected.correctionReason!==correctionReason)correctionConflict("Attendance earn was already corrected with a different reason");
      return this.receiptForExisting(input,existing);
    }
    const at=this.clock().toISOString();
    const event=createAuditEvent(context,CORRECTION_ACTION,"pinoria_resource_ledger",
      input.earnLedgerId,{studentProfileId:input.studentProfileId,attendanceId:earn.reference_id,
        originalEarnLedgerId:earn.id,delta:-earn.delta,correctionReason},undefined,at);
    const walletUpdate=this.db.prepare(`
      UPDATE pinoria_resource_wallets
      SET balance=balance-?,version=version+1,last_mutation_id=?,updated_at=?
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED' AND balance>=?
        AND NOT EXISTS(
          SELECT 1 FROM audit_events
          WHERE action=? AND subject_type='pinoria_resource_ledger'
            AND subject_id=? AND outcome='succeeded'
        )
    `).bind(earn.delta,event.id,at,input.studentProfileId,earn.delta,
      CORRECTION_ACTION,earn.id);
    const audit=this.db.prepare(`
      INSERT INTO audit_events(
        id,occurred_at,request_id,actor_type,actor_id,action,subject_type,
        subject_id,outcome,environment,payload_json,schema_version
      )
      SELECT ?,?,?,?,?,?,?,?,?,?,json_set(?,'$.energySeedBalanceAfter',w.balance),?
      FROM pinoria_resource_wallets w
      WHERE w.student_profile_id=? AND w.resource_type='ENERGY_SEED'
        AND w.last_mutation_id=?
    `).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,
      event.action,event.subjectType,event.subjectId,event.outcome,event.environment,
      JSON.stringify(event.payload),event.schemaVersion,input.studentProfileId,event.id);
    const receipt=this.correctionReceipt(input,event.id,at);
    try{await this.db.batch([walletUpdate,audit,receipt]);}
    catch(error){
      const raced=await replay<EnergySeedCorrectionResult>(this.db,CORRECTION_SCOPE,input);if(raced)return raced;
      const duplicate=await this.existingCorrection(earn.id);
      if(duplicate){
        const projected=this.projectCorrection(duplicate);
        if(projected.correctionReason!==correctionReason)correctionConflict("Attendance earn was already corrected with a different reason");
        return this.receiptForExisting(input,duplicate);
      }
      mapCorrectionError(error);
    }
    const committed=await replay<EnergySeedCorrectionResult>(this.db,CORRECTION_SCOPE,input);
    if(committed)return committed;
    const duplicate=await this.existingCorrection(earn.id);
    if(duplicate){
      const projected=this.projectCorrection(duplicate);
      if(projected.correctionReason!==correctionReason)correctionConflict("Attendance earn was already corrected with a different reason");
      return this.receiptForExisting(input,duplicate);
    }
    insufficientBalance();
  }

  private earn(studentProfileId:CanonicalId<"student_profile">,earnLedgerId:CanonicalId<"pinoria_resource_ledger">){
    return this.db.prepare(`
      SELECT l.id,l.student_profile_id,l.delta,l.reference_id,l.created_at
      FROM pinoria_resource_ledger l
      JOIN attendance_records a ON a.id=l.reference_id
      JOIN session_participations p
        ON p.id=a.session_participation_id AND p.student_profile_id=l.student_profile_id
      WHERE l.id=? AND l.student_profile_id=? AND l.resource_type='ENERGY_SEED'
        AND l.reason='ATTENDANCE' AND l.reference_type='ATTENDANCE' AND l.delta>0
    `).bind(earnLedgerId,studentProfileId).first<EarnRow>();
  }

  private existingCorrection(originalLedgerId:string){
    return this.db.prepare(`
      SELECT id,subject_id,occurred_at,payload_json
      FROM audit_events
      WHERE action=? AND subject_type='pinoria_resource_ledger'
        AND subject_id=? AND outcome='succeeded'
      ORDER BY occurred_at,id LIMIT 1
    `).bind(CORRECTION_ACTION,originalLedgerId).first<CorrectionAuditRow>();
  }

  private async receiptForExisting(input:Replay,row:CorrectionAuditRow):Promise<EnergySeedCorrectionResult>{
    const result=this.projectCorrection(row);
    try{await this.db.batch([this.staticReceipt(input,result,row.occurred_at)]);}
    catch(error){
      const prior=await replay<EnergySeedCorrectionResult>(this.db,CORRECTION_SCOPE,input);if(prior)return prior;
      mapCorrectionError(error);
    }
    return result;
  }

  private correctionReceipt(input:Replay,eventId:CanonicalId<"audit_event">,at:string){
    return this.db.prepare(`
      INSERT INTO command_receipts(
        id,command_scope,idempotency_key_hash,request_fingerprint,
        subject_id,result_json,completed_at
      )
      SELECT ?,'pinoria.energy_seed.founder_correction',?,?,a.id,
        json_object(
          'correctionEventId',a.id,
          'studentProfileId',json_extract(a.payload_json,'$.studentProfileId'),
          'originalEarnLedgerId',a.subject_id,
          'delta',json_extract(a.payload_json,'$.delta'),
          'energySeedBalanceAfter',json_extract(a.payload_json,'$.energySeedBalanceAfter'),
          'correctionReason',json_extract(a.payload_json,'$.correctionReason')
        ),?
      FROM audit_events a WHERE a.id=? AND a.action=?
    `).bind(createCanonicalId<"command_receipt">(),input.idempotencyKeyHash,
      input.requestFingerprint,at,eventId,CORRECTION_ACTION);
  }

  private staticReceipt(input:Replay,result:EnergySeedCorrectionResult,at:string){
    return this.db.prepare(`
      INSERT INTO command_receipts(
        id,command_scope,idempotency_key_hash,request_fingerprint,
        subject_id,result_json,completed_at
      ) VALUES(?,'pinoria.energy_seed.founder_correction',?,?,?,?,?)
    `).bind(createCanonicalId<"command_receipt">(),input.idempotencyKeyHash,
      input.requestFingerprint,result.correctionEventId,JSON.stringify(result),at);
  }

  private projectCorrection(row:CorrectionAuditRow):EnergySeedCorrectionResult{
    const payload=JSON.parse(row.payload_json) as Record<string,unknown>;
    return{
      correctionEventId:parseCanonicalId<"audit_event">(row.id),
      studentProfileId:parseCanonicalId<"student_profile">(requiredPayloadString(payload.studentProfileId)),
      originalEarnLedgerId:parseCanonicalId<"pinoria_resource_ledger">(row.subject_id),
      delta:requiredPayloadInteger(payload.delta),
      energySeedBalanceAfter:requiredPayloadInteger(payload.energySeedBalanceAfter),
      correctionReason:requiredPayloadString(payload.correctionReason),
    };
  }
}

function requireFounder(context:RequestContext):void{
  if(context.actor?.actorType!=="founder"){
    throw new DomainError({code:ErrorCode.Unauthorized,message:"Founder authority is required",category:"unauthorized",httpStatus:401});
  }
}
function correctionConflict(message:string):never{
  throw new DomainError({code:ErrorCode.PinoriaWishIdempotencyConflict,message,category:"conflict",httpStatus:409});
}
function sourceInvalid():never{
  throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message:"Only an exact Attendance Energy Seed earn can be corrected",category:"conflict",httpStatus:409});
}
function insufficientBalance():never{
  throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message:"Energy Seed balance is insufficient to neutralize this earn without creating debt",category:"conflict",httpStatus:409});
}
function notFound(message:string):never{
  throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});
}
function requiredPayloadString(value:unknown):string{
  if(typeof value!=="string"||!value.trim())throw new Error("PINORIA_CORRECTION_AUDIT_INVALID");
  return value;
}
function requiredPayloadInteger(value:unknown):number{
  if(typeof value!=="number"||!Number.isSafeInteger(value))throw new Error("PINORIA_CORRECTION_AUDIT_INVALID");
  return value;
}
function mapCorrectionError(error:unknown):never{
  const value=String(error);
  if(value.includes("UNIQUE constraint failed: command_receipts")){
    throw new DomainError({code:ErrorCode.PinoriaWishIdempotencyConflict,message:"Correction command replay conflicted",category:"conflict",httpStatus:409,cause:error});
  }
  if(value.includes("FOREIGN KEY")){
    throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message:"Energy Seed correction conflicted with canonical resource history",category:"conflict",httpStatus:409,cause:error});
  }
  throw error;
}
