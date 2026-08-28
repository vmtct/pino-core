import { AuditRepository } from "../../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../../platform/audit/audit-factory";
import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import { D1AtomicWriter, type AtomicWriter } from "../../../../platform/persistence/atomic-writer";
import type {
  ActivateToppiEnrollmentRecord,
  CreateToppiEnrollmentRecord,
  CreateToppiSlotRecord,
  PlaceToppiEnrollmentRecord,
  PrepareToppiRenewalRecord,
  ToppiEnrollmentRecord,
  ToppiEnrollmentRepository,
  ToppiEnrollmentReplayCommand,
  ToppiReplayProbe,
  TransferToppiEnrollmentRecord,
} from "../../application/toppi-enrollment-repository";
import type {
  ToppiDeliverySlot,
  ToppiDeliverySlotId,
  ToppiEnrollmentId,
  ToppiEnrollmentLifecycle,
  ToppiLevel,
  ToppiPackageStatus,
  ToppiProgramCode,
  ToppiSlotStatus,
} from "../../domain/toppi-enrollment";

interface SlotRow{id:string;center_id:string;display_name:string;weekday_iso:number;starts_local:string;ends_local:string;capacity:number;status:ToppiSlotStatus;revision:number;created_at:string;updated_at:string;occupied:number}
interface EnrollmentRow{id:string;student_profile_id:string;center_id:string;program_code:ToppiProgramCode;level:number;lifecycle:ToppiEnrollmentLifecycle;predecessor_enrollment_id:string|null;successor_enrollment_id:string|null;service_starts_on_local_date:string|null;enrollment_revision:number;enrollment_created_at:string;enrollment_updated_at:string;package_id:string;package_status:ToppiPackageStatus;standard_units:number;weekly_commitment:number;commercial_reference:string|null;package_revision:number;purchased_units:number;consumed_units:number;remaining_units:number;placement_id:string|null;placement_from:string|null;placement_until:string|null;placement_revision:number|null;slot_id:string|null;slot_center_id:string|null;slot_display_name:string|null;slot_weekday_iso:number|null;slot_starts_local:string|null;slot_ends_local:string|null;slot_capacity:number|null;slot_status:ToppiSlotStatus|null;slot_revision:number|null;slot_created_at:string|null;slot_updated_at:string|null;slot_occupied:number|null}
interface ReceiptRow{request_fingerprint:string;result_json:string}
interface StoredResult{actorUserId:string;enrollmentId?:string;slotId?:string;placementId?:string}

const SCOPES={slot:"toppi.delivery_slot.create",create:"toppi.enrollment.create",activate:"toppi.enrollment.activate",place:"toppi.enrollment.place",transfer:"toppi.enrollment.transfer",renew:"toppi.enrollment.renewal"} as const;

export class D1ToppiEnrollmentRepository implements ToppiEnrollmentRepository {
  constructor(private readonly db:D1Database,private readonly writer:AtomicWriter=new D1AtomicWriter(db),private readonly clock:()=>Date=()=>new Date()){}

  async replaySlotCreate(input:ToppiReplayProbe,onLocalDate:string):Promise<ToppiDeliverySlot|null>{const replay=await this.replay(SCOPES.slot,input);return replay?.slotId?this.requiredSlot(replay.slotId,onLocalDate):null;}
  async replayEnrollmentCommand(command:ToppiEnrollmentReplayCommand,input:ToppiReplayProbe,onLocalDate:string):Promise<ToppiEnrollmentRecord|null>{const scope={CREATE:SCOPES.create,ACTIVATE:SCOPES.activate,PLACE:SCOPES.place,TRANSFER:SCOPES.transfer,RENEW:SCOPES.renew}[command],replay=await this.replay(scope,input);return replay?.enrollmentId?this.requiredEnrollment(replay.enrollmentId,onLocalDate):null;}

  async getSlot(id:ToppiDeliverySlotId,onLocalDate:string):Promise<ToppiDeliverySlot|null>{
    const row=await this.db.prepare(`${slotSelect()} WHERE s.id=?`).bind(onLocalDate,onLocalDate,id).first<SlotRow>();return row?mapSlot(row):null;
  }
  async listSlots(centerId:CanonicalId<"center">,onLocalDate:string):Promise<ToppiDeliverySlot[]>{
    const rows=await this.db.prepare(`${slotSelect()} WHERE s.center_id=? ORDER BY s.weekday_iso,s.starts_local,s.display_name,s.id`).bind(onLocalDate,onLocalDate,centerId).all<SlotRow>();return rows.results.map(mapSlot);
  }
  async getEnrollment(id:ToppiEnrollmentId,onLocalDate:string):Promise<ToppiEnrollmentRecord|null>{
    const row=await this.db.prepare(`${enrollmentSelect()} WHERE e.id=?`).bind(onLocalDate,onLocalDate,onLocalDate,onLocalDate,id).first<EnrollmentRow>();return row?mapEnrollment(row):null;
  }
  async listEnrollments(centerId:CanonicalId<"center">,onLocalDate:string):Promise<ToppiEnrollmentRecord[]>{
    const rows=await this.db.prepare(`${enrollmentSelect()} WHERE e.center_id=? ORDER BY e.created_at DESC,e.id`).bind(onLocalDate,onLocalDate,onLocalDate,onLocalDate,centerId).all<EnrollmentRow>();return rows.results.map(mapEnrollment);
  }

  async createSlot(input:CreateToppiSlotRecord,onLocalDate:string):Promise<ToppiDeliverySlot>{
    const replay=await this.replay(SCOPES.slot,input);if(replay?.slotId)return this.requiredSlot(replay.slotId,onLocalDate);
    const id=createCanonicalId<"toppi_delivery_slot">(),at=this.clock().toISOString(),event=createAuditEvent(input.context,"toppi.delivery_slot_created","toppi_delivery_slot",id,{centerId:input.centerId,weekdayIso:input.weekdayIso,startsLocal:input.startsLocal,endsLocal:input.endsLocal,capacity:input.capacity,requestId:input.context.requestId},{type:"user",id:input.actorUserId},at);
    try{await this.writer.commit([
      this.db.prepare(`INSERT INTO toppi_delivery_slots(id,center_id,display_name,weekday_iso,starts_local,ends_local,capacity,status,created_by_user_id,created_at,updated_at,revision) VALUES(?,?,?,?,?,?,?,'ACTIVE',?,?,?,1)`).bind(id,input.centerId,input.displayName,input.weekdayIso,input.startsLocal,input.endsLocal,input.capacity,input.actorUserId,at,at),
      new AuditRepository(this.db).prepareAppend(event),receipt(this.db,SCOPES.slot,input,id,{actorUserId:input.actorUserId,slotId:id},at),
    ]);}catch(cause){const raced=await this.replay(SCOPES.slot,input);if(raced?.slotId)return this.requiredSlot(raced.slotId,onLocalDate);mapToppiPersistenceError(cause);}
    return this.requiredSlot(id,onLocalDate);
  }

  async createEnrollment(input:CreateToppiEnrollmentRecord,onLocalDate:string):Promise<ToppiEnrollmentRecord>{
    const replay=await this.replay(SCOPES.create,input);if(replay?.enrollmentId)return this.requiredEnrollment(replay.enrollmentId,onLocalDate);
    const enrollmentId=createCanonicalId<"toppi_enrollment">(),packageId=createCanonicalId<"toppi_level_package">(),movementId=createCanonicalId<"toppi_service_unit_movement">(),placementId=input.placement?createCanonicalId<"toppi_enrollment_placement">():null,at=this.clock().toISOString();
    const audit=new AuditRepository(this.db),statements:D1PreparedStatement[]=[
      this.db.prepare(`INSERT INTO toppi_enrollments(id,student_profile_id,center_id,program_code,level,lifecycle,eligibility_checked_at,created_by_user_id,created_at,updated_at,revision) VALUES(?,?,?,?,?,'DRAFT',?,?,?,?,1)`).bind(enrollmentId,input.studentProfileId,input.centerId,input.program,input.level,input.eligibilityCheckedAt,input.actorUserId,at,at),
      this.db.prepare(`INSERT INTO toppi_level_packages(id,enrollment_id,standard_units,weekly_commitment,status,commercial_reference,created_at,updated_at,revision) VALUES(?,?,12,1,'DRAFT',?,?,?,1)`).bind(packageId,enrollmentId,input.commercialReference,at,at),
      this.db.prepare(`INSERT INTO toppi_service_unit_movements(id,level_package_id,movement_type,quantity_delta,source_type,source_id,actor_user_id,created_at) VALUES(?,?,'PURCHASED',12,'LEVEL_PACKAGE',?,?,?)`).bind(movementId,packageId,packageId,input.actorUserId,at),
    ];
    if(input.placement&&placementId)statements.push(this.db.prepare(`INSERT INTO toppi_enrollment_placements(id,enrollment_id,delivery_slot_id,effective_from_local_date,transition_kind,created_by_user_id,created_at,updated_at,revision) VALUES(?,?,?,?,'INITIAL',?,?,?,1)`).bind(placementId,enrollmentId,input.placement.deliverySlotId,input.placement.effectiveFromLocalDate,input.actorUserId,at,at));
    statements.push(
      audit.prepareAppend(createAuditEvent(input.context,"toppi.enrollment_created","toppi_enrollment",enrollmentId,baseAudit(input,{packageId,placementId}),{type:"user",id:input.actorUserId},at)),
      audit.prepareAppend(createAuditEvent(input.context,"toppi.package_created","toppi_level_package",packageId,baseAudit(input,{enrollmentId,standardUnits:12,weeklyCommitment:1}),{type:"user",id:input.actorUserId},at)),
      audit.prepareAppend(createAuditEvent(input.context,"toppi.service_units_purchased","toppi_service_unit_movement",movementId,baseAudit(input,{enrollmentId,packageId,quantity:12}),{type:"user",id:input.actorUserId},at)),
    );
    if(input.placement&&placementId)statements.push(audit.prepareAppend(createAuditEvent(input.context,"toppi.placement_created","toppi_enrollment_placement",placementId,baseAudit(input,{enrollmentId,deliverySlotId:input.placement.deliverySlotId,effectiveFromLocalDate:input.placement.effectiveFromLocalDate}),{type:"user",id:input.actorUserId},at)));
    statements.push(receipt(this.db,SCOPES.create,input,enrollmentId,{actorUserId:input.actorUserId,enrollmentId,...(placementId?{placementId}:{})},at));
    try{await this.writer.commit(statements);}catch(cause){const raced=await this.replay(SCOPES.create,input);if(raced?.enrollmentId)return this.requiredEnrollment(raced.enrollmentId,onLocalDate);mapToppiPersistenceError(cause);}
    return this.requiredEnrollment(enrollmentId,onLocalDate);
  }

  async activateEnrollment(input:ActivateToppiEnrollmentRecord,onLocalDate:string):Promise<ToppiEnrollmentRecord>{
    const replay=await this.replay(SCOPES.activate,input);if(replay?.enrollmentId)return this.requiredEnrollment(replay.enrollmentId,onLocalDate);
    const at=this.clock().toISOString(),eventBase=baseAudit(input,{enrollmentId:input.enrollmentId,packageId:input.packageId,serviceStartsOnLocalDate:input.serviceStartsOnLocalDate,expectedRevision:input.expectedRevision});
    let results:D1Result[];
    try{results=await this.writer.commit([
      this.db.prepare(`UPDATE toppi_enrollments SET lifecycle='ACTIVE',service_starts_on_local_date=?,activated_at=?,updated_at=?,revision=revision+1 WHERE id=? AND lifecycle='DRAFT' AND revision=?`).bind(input.serviceStartsOnLocalDate,at,at,input.enrollmentId,input.expectedRevision),
      this.db.prepare(`UPDATE toppi_level_packages SET status='ACTIVE',activated_at=?,updated_at=?,revision=revision+1 WHERE enrollment_id=? AND status='DRAFT' AND EXISTS(SELECT 1 FROM toppi_enrollments e WHERE e.id=? AND e.lifecycle='ACTIVE' AND e.updated_at=?)`).bind(at,at,input.enrollmentId,input.enrollmentId,at),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.enrollment_activated","toppi_enrollment",input.enrollmentId,eventBase,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_enrollments WHERE id=? AND lifecycle='ACTIVE' AND updated_at=?)`,[input.enrollmentId,at]),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.package_activated","toppi_level_package",input.packageId,eventBase,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_level_packages WHERE id=? AND enrollment_id=? AND status='ACTIVE' AND updated_at=?)`,[input.packageId,input.enrollmentId,at]),
      conditionalReceipt(this.db,SCOPES.activate,input,input.enrollmentId,{actorUserId:input.actorUserId,enrollmentId:input.enrollmentId},at,`EXISTS(SELECT 1 FROM toppi_enrollments WHERE id=? AND lifecycle='ACTIVE' AND updated_at=?)`,[input.enrollmentId,at]),
    ]);}catch(cause){const raced=await this.replay(SCOPES.activate,input);if(raced?.enrollmentId)return this.requiredEnrollment(raced.enrollmentId,onLocalDate);mapToppiPersistenceError(cause);}
    if(Number(results[0]?.meta.changes??0)!==1)stale();
    return this.requiredEnrollment(input.enrollmentId,onLocalDate);
  }

  async placeEnrollment(input:PlaceToppiEnrollmentRecord,onLocalDate:string):Promise<ToppiEnrollmentRecord>{
    const replay=await this.replay(SCOPES.place,input);if(replay?.enrollmentId)return this.requiredEnrollment(replay.enrollmentId,onLocalDate);
    const placementId=createCanonicalId<"toppi_enrollment_placement">(),at=this.clock().toISOString(),payload=baseAudit(input,{enrollmentId:input.enrollmentId,deliverySlotId:input.deliverySlotId,effectiveFromLocalDate:input.effectiveFromLocalDate,enrollmentExpectedRevision:input.enrollmentExpectedRevision});
    let results:D1Result[];
    try{results=await this.writer.commit([
      this.db.prepare(`INSERT INTO toppi_enrollment_placements(id,enrollment_id,delivery_slot_id,effective_from_local_date,transition_kind,created_by_user_id,created_at,updated_at,revision) SELECT ?,?,?,?,'INITIAL',?,?,?,1 WHERE EXISTS(SELECT 1 FROM toppi_enrollments WHERE id=? AND revision=?)`).bind(placementId,input.enrollmentId,input.deliverySlotId,input.effectiveFromLocalDate,input.actorUserId,at,at,input.enrollmentId,input.enrollmentExpectedRevision),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.placement_created","toppi_enrollment_placement",placementId,payload,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_enrollment_placements WHERE id=?)`,[placementId]),
      conditionalReceipt(this.db,SCOPES.place,input,input.enrollmentId,{actorUserId:input.actorUserId,enrollmentId:input.enrollmentId,placementId},at,`EXISTS(SELECT 1 FROM toppi_enrollment_placements WHERE id=?)`,[placementId]),
    ]);}catch(cause){const raced=await this.replay(SCOPES.place,input);if(raced?.enrollmentId)return this.requiredEnrollment(raced.enrollmentId,onLocalDate);mapToppiPersistenceError(cause);}
    if(Number(results[0]?.meta.changes??0)!==1)stale();
    return this.requiredEnrollment(input.enrollmentId,onLocalDate);
  }

  async transferPlacement(input:TransferToppiEnrollmentRecord,onLocalDate:string):Promise<ToppiEnrollmentRecord>{
    const replay=await this.replay(SCOPES.transfer,input);if(replay?.enrollmentId)return this.requiredEnrollment(replay.enrollmentId,onLocalDate);
    const placementId=createCanonicalId<"toppi_enrollment_placement">(),at=this.clock().toISOString(),payload=baseAudit(input,{enrollmentId:input.enrollmentId,sourcePlacementId:input.sourcePlacementId,sourceExpectedRevision:input.sourceExpectedRevision,destinationPlacementId:placementId,destinationSlotId:input.destinationSlotId,transferLocalDate:input.transferLocalDate,reason:input.reason});
    let results:D1Result[];
    try{results=await this.writer.commit([
      this.db.prepare(`UPDATE toppi_enrollment_placements SET effective_until_exclusive_local_date=?,ended_at=?,ended_by_user_id=?,end_reason=?,updated_at=?,revision=revision+1 WHERE id=? AND enrollment_id=? AND revision=? AND effective_until_exclusive_local_date IS NULL AND effective_from_local_date<?`).bind(input.transferLocalDate,at,input.actorUserId,input.reason,at,input.sourcePlacementId,input.enrollmentId,input.sourceExpectedRevision,input.transferLocalDate),
      this.db.prepare(`INSERT INTO toppi_enrollment_placements(id,enrollment_id,delivery_slot_id,effective_from_local_date,predecessor_placement_id,transition_kind,created_by_user_id,created_at,updated_at,revision) SELECT ?,?,?,?,?,'TRANSFER',?,?,?,1 WHERE EXISTS(SELECT 1 FROM toppi_enrollment_placements WHERE id=? AND revision=? AND effective_until_exclusive_local_date=?)`).bind(placementId,input.enrollmentId,input.destinationSlotId,input.transferLocalDate,input.sourcePlacementId,input.actorUserId,at,at,input.sourcePlacementId,input.sourceExpectedRevision+1,input.transferLocalDate),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.placement_ended","toppi_enrollment_placement",input.sourcePlacementId,payload,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_enrollment_placements WHERE id=? AND revision=? AND effective_until_exclusive_local_date=?)`,[input.sourcePlacementId,input.sourceExpectedRevision+1,input.transferLocalDate]),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.placement_created","toppi_enrollment_placement",placementId,payload,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_enrollment_placements WHERE id=?)`,[placementId]),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.placement_transferred","toppi_enrollment",input.enrollmentId,payload,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_enrollment_placements WHERE id=?)`,[placementId]),
      conditionalReceipt(this.db,SCOPES.transfer,input,input.enrollmentId,{actorUserId:input.actorUserId,enrollmentId:input.enrollmentId,placementId},at,`EXISTS(SELECT 1 FROM toppi_enrollment_placements WHERE id=?)`,[placementId]),
    ]);}catch(cause){const raced=await this.replay(SCOPES.transfer,input);if(raced?.enrollmentId)return this.requiredEnrollment(raced.enrollmentId,onLocalDate);mapToppiPersistenceError(cause);}
    if(Number(results[0]?.meta.changes??0)!==1)stale();
    return this.requiredEnrollment(input.enrollmentId,onLocalDate);
  }

  async prepareRenewal(input:PrepareToppiRenewalRecord,onLocalDate:string):Promise<ToppiEnrollmentRecord>{
    const replay=await this.replay(SCOPES.renew,input);if(replay?.enrollmentId)return this.requiredEnrollment(replay.enrollmentId,onLocalDate);
    const enrollmentId=createCanonicalId<"toppi_enrollment">(),packageId=createCanonicalId<"toppi_level_package">(),movementId=createCanonicalId<"toppi_service_unit_movement">(),at=this.clock().toISOString(),payload=baseAudit(input,{predecessorEnrollmentId:input.predecessorEnrollmentId,successorEnrollmentId:enrollmentId,successorLevel:input.successorLevel,packageId});
    let results:D1Result[];
    try{results=await this.writer.commit([
      this.db.prepare(`INSERT INTO toppi_enrollments(id,student_profile_id,center_id,program_code,level,lifecycle,predecessor_enrollment_id,transition_kind,eligibility_checked_at,created_by_user_id,created_at,updated_at,revision) SELECT ?,?,?,?,?,'DRAFT',?,'RENEWAL',?,?,?,?,1 WHERE EXISTS(SELECT 1 FROM toppi_enrollments WHERE id=? AND revision=? AND lifecycle IN ('ACTIVE','COMPLETED'))`).bind(enrollmentId,input.studentProfileId,input.centerId,input.program,input.successorLevel,input.predecessorEnrollmentId,input.eligibilityCheckedAt,input.actorUserId,at,at,input.predecessorEnrollmentId,input.predecessorExpectedRevision),
      this.db.prepare(`INSERT INTO toppi_level_packages(id,enrollment_id,standard_units,weekly_commitment,status,predecessor_package_id,commercial_reference,created_at,updated_at,revision) SELECT ?,?,12,1,'DRAFT',?,?,?, ?,1 WHERE EXISTS(SELECT 1 FROM toppi_enrollments WHERE id=?)`).bind(packageId,enrollmentId,input.predecessorPackageId,input.commercialReference,at,at,enrollmentId),
      this.db.prepare(`INSERT INTO toppi_service_unit_movements(id,level_package_id,movement_type,quantity_delta,source_type,source_id,actor_user_id,created_at) SELECT ?,?,'PURCHASED',12,'LEVEL_PACKAGE',?,?,? WHERE EXISTS(SELECT 1 FROM toppi_level_packages WHERE id=?)`).bind(movementId,packageId,packageId,input.actorUserId,at,packageId),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.enrollment_created","toppi_enrollment",enrollmentId,payload,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_enrollments WHERE id=?)`,[enrollmentId]),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.package_created","toppi_level_package",packageId,payload,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_level_packages WHERE id=?)`,[packageId]),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.service_units_purchased","toppi_service_unit_movement",movementId,{...payload,quantity:12},{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_service_unit_movements WHERE id=?)`,[movementId]),
      conditionalAudit(this.db,createAuditEvent(input.context,"toppi.renewal_prepared","toppi_enrollment",enrollmentId,payload,{type:"user",id:input.actorUserId},at),`EXISTS(SELECT 1 FROM toppi_enrollments WHERE id=?)`,[enrollmentId]),
      conditionalReceipt(this.db,SCOPES.renew,input,enrollmentId,{actorUserId:input.actorUserId,enrollmentId},at,`EXISTS(SELECT 1 FROM toppi_enrollments WHERE id=?)`,[enrollmentId]),
    ]);}catch(cause){const raced=await this.replay(SCOPES.renew,input);if(raced?.enrollmentId)return this.requiredEnrollment(raced.enrollmentId,onLocalDate);mapToppiPersistenceError(cause);}
    if(Number(results[0]?.meta.changes??0)!==1)stale();
    return this.requiredEnrollment(enrollmentId,onLocalDate);
  }

  private async requiredSlot(idValue:string,onLocalDate:string):Promise<ToppiDeliverySlot>{if(!isCanonicalId(idValue))receiptIntegrity();const value=await this.getSlot(parseCanonicalId<"toppi_delivery_slot">(idValue),onLocalDate);if(!value)receiptIntegrity();return value;}
  private async requiredEnrollment(idValue:string,onLocalDate:string):Promise<ToppiEnrollmentRecord>{if(!isCanonicalId(idValue))receiptIntegrity();const value=await this.getEnrollment(parseCanonicalId<"toppi_enrollment">(idValue),onLocalDate);if(!value)receiptIntegrity();return value;}
  private async replay(scope:string,input:{idempotencyKeyHash:string;requestFingerprint:string;actorUserId:CanonicalId<"access_user">}):Promise<StoredResult|null>{const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,input.idempotencyKeyHash).first<ReceiptRow>();if(!row)return null;if(row.request_fingerprint!==input.requestFingerprint)idempotencyConflict();let value:StoredResult;try{value=JSON.parse(row.result_json) as StoredResult;}catch{receiptIntegrity();}if(value.actorUserId!==input.actorUserId)idempotencyConflict();return value;}
}

function slotSelect():string{return `SELECT s.*,(SELECT count(*) FROM toppi_enrollment_placements p WHERE p.delivery_slot_id=s.id AND p.effective_from_local_date<=? AND (p.effective_until_exclusive_local_date IS NULL OR ?<p.effective_until_exclusive_local_date)) occupied FROM toppi_delivery_slots s`;}
function enrollmentSelect():string{return `SELECT e.id,e.student_profile_id,e.center_id,e.program_code,e.level,e.lifecycle,e.predecessor_enrollment_id,e.service_starts_on_local_date,e.revision enrollment_revision,e.created_at enrollment_created_at,e.updated_at enrollment_updated_at,
  successor.id successor_enrollment_id,p.id package_id,p.status package_status,p.standard_units,p.weekly_commitment,p.commercial_reference,p.revision package_revision,
  COALESCE((SELECT sum(CASE WHEN m.movement_type='PURCHASED' THEN m.quantity_delta ELSE 0 END) FROM toppi_service_unit_movements m WHERE m.level_package_id=p.id),0) purchased_units,
  COALESCE(-(SELECT sum(CASE WHEN m.movement_type='CONSUME' THEN m.quantity_delta ELSE 0 END) FROM toppi_service_unit_movements m WHERE m.level_package_id=p.id),0) consumed_units,
  COALESCE((SELECT sum(m.quantity_delta) FROM toppi_service_unit_movements m WHERE m.level_package_id=p.id),0) remaining_units,
  placement.id placement_id,placement.effective_from_local_date placement_from,placement.effective_until_exclusive_local_date placement_until,placement.revision placement_revision,
  slot.id slot_id,slot.center_id slot_center_id,slot.display_name slot_display_name,slot.weekday_iso slot_weekday_iso,slot.starts_local slot_starts_local,slot.ends_local slot_ends_local,slot.capacity slot_capacity,slot.status slot_status,slot.revision slot_revision,slot.created_at slot_created_at,slot.updated_at slot_updated_at,
  CASE WHEN slot.id IS NULL THEN NULL ELSE (SELECT count(*) FROM toppi_enrollment_placements occupied WHERE occupied.delivery_slot_id=slot.id AND occupied.effective_from_local_date<=? AND (occupied.effective_until_exclusive_local_date IS NULL OR ?<occupied.effective_until_exclusive_local_date)) END slot_occupied
  FROM toppi_enrollments e JOIN toppi_level_packages p ON p.enrollment_id=e.id
  LEFT JOIN toppi_enrollments successor ON successor.predecessor_enrollment_id=e.id
  LEFT JOIN toppi_enrollment_placements placement ON placement.enrollment_id=e.id AND placement.effective_from_local_date<=? AND (placement.effective_until_exclusive_local_date IS NULL OR ?<placement.effective_until_exclusive_local_date)
  LEFT JOIN toppi_delivery_slots slot ON slot.id=placement.delivery_slot_id`;}
function mapSlot(row:SlotRow):ToppiDeliverySlot{const occupied=Number(row.occupied);return{id:parseCanonicalId<"toppi_delivery_slot">(row.id),centerId:parseCanonicalId<"center">(row.center_id),displayName:row.display_name,weekdayIso:Number(row.weekday_iso),startsLocal:row.starts_local,endsLocal:row.ends_local,capacity:Number(row.capacity),status:row.status,occupied,available:Math.max(0,Number(row.capacity)-occupied),revision:Number(row.revision),createdAt:row.created_at,updatedAt:row.updated_at};}
function mapEnrollment(row:EnrollmentRow):ToppiEnrollmentRecord{return{id:parseCanonicalId<"toppi_enrollment">(row.id),studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),centerId:parseCanonicalId<"center">(row.center_id),program:row.program_code,level:Number(row.level) as ToppiLevel,lifecycle:row.lifecycle,predecessorEnrollmentId:row.predecessor_enrollment_id?parseCanonicalId<"toppi_enrollment">(row.predecessor_enrollment_id):null,successorEnrollmentId:row.successor_enrollment_id?parseCanonicalId<"toppi_enrollment">(row.successor_enrollment_id):null,serviceStartsOnLocalDate:row.service_starts_on_local_date,revision:Number(row.enrollment_revision),package:{id:parseCanonicalId<"toppi_level_package">(row.package_id),status:row.package_status,standardUnits:12,weeklyCommitment:1,purchasedUnits:Number(row.purchased_units),consumedUnits:Number(row.consumed_units),remainingUnits:Number(row.remaining_units),commercialReference:row.commercial_reference,revision:Number(row.package_revision)},currentPlacement:row.placement_id&&row.slot_id?{id:parseCanonicalId<"toppi_enrollment_placement">(row.placement_id),slot:mapSlot({id:row.slot_id,center_id:row.slot_center_id!,display_name:row.slot_display_name!,weekday_iso:row.slot_weekday_iso!,starts_local:row.slot_starts_local!,ends_local:row.slot_ends_local!,capacity:row.slot_capacity!,status:row.slot_status!,revision:row.slot_revision!,created_at:row.slot_created_at!,updated_at:row.slot_updated_at!,occupied:row.slot_occupied??0}),effectiveFromLocalDate:row.placement_from!,effectiveUntilExclusiveLocalDate:row.placement_until,revision:Number(row.placement_revision)}:null,createdAt:row.enrollment_created_at,updatedAt:row.enrollment_updated_at};}
function receipt(db:D1Database,scope:string,input:{idempotencyKeyHash:string;requestFingerprint:string},subjectId:CanonicalId,result:StoredResult,at:string):D1PreparedStatement{return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,subjectId,JSON.stringify(result),at);}
function conditionalReceipt(db:D1Database,scope:string,input:{idempotencyKeyHash:string;requestFingerprint:string},subjectId:CanonicalId,result:StoredResult,at:string,predicate:string,args:unknown[]):D1PreparedStatement{return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE ${predicate}`).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,subjectId,JSON.stringify(result),at,...args);}
function conditionalAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,predicate:string,args:unknown[]):D1PreparedStatement{return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);}
function baseAudit(input:{centerId:CanonicalId<"center">;studentProfileId?:CanonicalId<"student_profile">;program?:ToppiProgramCode;level?:ToppiLevel;context:{requestId:CanonicalId<"request">}},extra:Record<string,unknown>):Record<string,unknown>{return{centerId:input.centerId,studentProfileId:input.studentProfileId??null,program:input.program??null,level:input.level??null,requestId:input.context.requestId,...extra};}
function mapToppiPersistenceError(cause:unknown):never{const message=String(cause);if(message.includes("TOPPI_STUDENT_INELIGIBLE"))fail(ErrorCode.ToppiStudentIneligible,"Student is not eligible for Toppi enrollment",409,"conflict",cause);if(message.includes("TOPPI_SLOT_CAPACITY_BLOCKED"))fail(ErrorCode.ToppiSlotCapacityBlocked,"Toppi Delivery Slot capacity is unavailable",409,"conflict",cause);if(message.includes("TOPPI_PLACEMENT_INTERVAL_INVALID"))fail(ErrorCode.ToppiPlacementIntervalInvalid,"Toppi placement interval is invalid",409,"conflict",cause);if(message.includes("TOPPI_SUCCESSOR_INVALID"))fail(ErrorCode.ToppiSuccessorInvalid,"Toppi successor Level is invalid",409,"conflict",cause);if(message.includes("TOPPI_MANDATORY_BREAK_REQUIRED"))fail(ErrorCode.ToppiMandatoryBreakRequired,"Successor activation requires the mandatory operating-week break",409,"conflict",cause);if(message.includes("TOPPI_PACKAGE_TRANSITION_INVALID"))fail(ErrorCode.ToppiPackageTransitionInvalid,"Toppi package transition is invalid",409,"conflict",cause);if(message.includes("TOPPI_ACTIVE_CYCLE_EXISTS"))fail(ErrorCode.ToppiActiveCycleExists,"A concurrent Toppi cycle already exists",409,"conflict",cause);if(message.includes("idx_toppi_enrollment")||message.includes("toppi_enrollments.student_profile_id, toppi_enrollments.program_code"))fail(ErrorCode.ToppiActiveCycleExists,"A concurrent Toppi cycle already exists",409,"conflict",cause);if(message.toLowerCase().includes("foreign key")||message.includes("TOPPI_CENTER_INVALID"))fail(ErrorCode.NotFound,"A referenced Toppi resource was not found",404,"not_found",cause);if(message.toLowerCase().includes("unique"))fail(ErrorCode.Conflict,"Toppi command conflicts with canonical state",409,"conflict",cause);fail(ErrorCode.DatabaseUnavailable,"Toppi persistence is unavailable",503,"infrastructure",cause);}
function stale():never{fail(ErrorCode.ToppiStaleRevision,"Toppi revision is stale",409,"conflict");}
function idempotencyConflict():never{fail(ErrorCode.Conflict,"Idempotency key was reused with a different Toppi command",409,"conflict");}
function receiptIntegrity():never{fail(ErrorCode.Internal,"Stored Toppi command receipt failed integrity validation",500,"internal");}
function fail(code:(typeof ErrorCode)[keyof typeof ErrorCode],message:string,httpStatus:number,category:"validation"|"not_found"|"conflict"|"forbidden"|"infrastructure"|"internal",cause?:unknown):never{throw new DomainError({code,message,httpStatus,category,cause});}
