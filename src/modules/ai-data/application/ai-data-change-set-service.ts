import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { CenterService } from "../../center/application/center-service";
import { D1CenterRepository } from "../../center/infrastructure/d1/center-repository";
import { parseRhythmKey, validateIsoDate, validateText } from "../../operating-cycle/domain/operating-cycle";
import { aiDataCapability, type AiDataCapabilityId, type AiDataResource, type AiDataOperationKind } from "./ai-data-capability-registry";
import { AiDataSnapshotService, type AiDataSnapshot, type AiDataSnapshotScope } from "./ai-data-snapshot-service";

export type { AiDataResource } from "./ai-data-capability-registry";
export type AiDataChangeSetStatus = "PENDING_APPROVAL"|"APPLYING"|"APPLIED"|"REJECTED"|"OUTCOME_UNKNOWN";
export interface AiDataSnapshotBinding {
  stateHash: string;
  capturedAt?: string;
  scope: AiDataSnapshotScope;
  capabilityVersions: Record<string,string>;
  data: AiDataSnapshot["data"];
}

export interface AiDataProposalOperation {
  ref: string;
  resource: AiDataResource;
  op: AiDataOperationKind;
  data: Record<string, unknown>;
}
export interface AiDataProposalInput {
  purpose: string;
  idempotencyKey: string;
  snapshot?: AiDataSnapshotBinding;
  operations: AiDataProposalOperation[];
}
export interface AiDataChangeSetSummary {
  id: string;
  status: AiDataChangeSetStatus;
  source: "GPT";
  purpose: string;
  schemaVersion: "v1";
  planHash: string;
  preview: AiDataPreview;
  submittedAt: string;
  updatedAt: string;
  approvedAt: string|null;
  rejectedAt: string|null;
  appliedAt: string|null;
  version: number;
}
export interface AiDataChangeSetDetail extends AiDataChangeSetSummary {
  idempotencyKey: string;
  plan: NormalizedPlan;
  validation: Record<string, unknown>;
  approvedByUserId: string|null;
  rejectedByUserId: string|null;
  rejectionReason: string|null;
  applyAttemptId: string|null;
  applyStartedAt: string|null;
  applyReceipt: Record<string, unknown>|null;
  reconcile: Record<string, unknown>|null;
}
interface AiDataPreview {
  operationCount: number;
  destructiveOperationCount: 0;
  destinationTables: Array<{ table: string; creates: number; updates?: number }>;
}
interface NormalizedPlan { schemaVersion:"v1"; snapshot?:AiDataSnapshotBinding; operations: NormalizedOperation[] }
type NormalizedOperation = NormalizedTermOperation|NormalizedTermUpdateOperation|NormalizedTermWeekOperation|NormalizedTermWeekUpdateOperation;
interface NormalizedBase { ref:string; op:AiDataOperationKind; targetTable:"terms"|"term_weeks"; recordId:string; capabilityId:AiDataCapabilityId; capabilityVersion:string }
interface NormalizedTermOperation extends NormalizedBase {
  resource:"operating_term"; op:"create"; targetTable:"terms";
  data:{centerId:string;code:string;displayName:string;startDate:string;endDate:string};
}
interface NormalizedTermUpdateOperation extends NormalizedBase {
  resource:"operating_term"; op:"update"; targetTable:"terms";
  data:{termId:string;expectedUpdatedAt:string;displayName:string};
}
interface NormalizedTermWeekOperation extends NormalizedBase {
  resource:"operating_term_week"; op:"create"; targetTable:"term_weeks";
  data:{termId:string;code:string;ordinal:number;startDate:string;endDate:string;rhythmKey:string};
}
interface NormalizedTermWeekUpdateOperation extends NormalizedBase {
  resource:"operating_term_week"; op:"update"; targetTable:"term_weeks";
  data:{termWeekId:string;expectedUpdatedAt:string;code:string;ordinal:number;startDate:string;endDate:string;rhythmKey:string};
}
interface ChangeSetRow {
  id:string;source:"GPT";purpose:string;schema_version:"v1";status:AiDataChangeSetStatus;
  idempotency_key:string;request_fingerprint:string;plan_json:string;plan_hash:string;
  validation_json:string;preview_json:string;submitted_at:string;updated_at:string;
  approved_by_user_id:string|null;approved_at:string|null;rejected_by_user_id:string|null;
  rejected_at:string|null;rejection_reason:string|null;apply_attempt_id:string|null;
  apply_started_at:string|null;applied_at:string|null;apply_receipt_json:string|null;
  reconcile_json:string|null;version:number;
}

export class AiDataChangeSetService {
  constructor(private readonly db:D1Database, private readonly clock:()=>Date=()=>new Date()) {}

  async submitFromGpt(input:AiDataProposalInput):Promise<AiDataChangeSetDetail>{
    const request=proposalInput(input);
    const requestFingerprint=await sha256(stableJson(request));
    const existing=await this.db.prepare("SELECT * FROM ai_change_sets WHERE idempotency_key=?")
      .bind(request.idempotencyKey).first<ChangeSetRow>();
    if(existing){
      if(existing.request_fingerprint!==requestFingerprint) conflict("AI change-set idempotency key was already used for different data");
      return mapDetail(existing);
    }

    if(request.snapshot){
      await assertSnapshotBindingIntegrity(request.snapshot);
      await new AiDataSnapshotService(this.db,this.clock).assertCurrent(request.snapshot);
    }
    const plan=normalizePlan(request.operations,request.snapshot);
    const validation=await this.validatePlan(plan);
    const preview=previewPlan(plan);
    const planHash=await sha256(stableJson({purpose:request.purpose,plan}));
    const id=createCanonicalId<"ai_change_set">(this.clock().valueOf());
    const at=this.clock().toISOString();
    try{
      await this.db.prepare(`INSERT INTO ai_change_sets(
        id,source,purpose,schema_version,status,idempotency_key,request_fingerprint,plan_json,plan_hash,
        validation_json,preview_json,submitted_at,updated_at,version
      ) VALUES(?,'GPT',?,'v1','PENDING_APPROVAL',?,?,?,?,?,?,?, ?,1)`)
        .bind(id,request.purpose,request.idempotencyKey,requestFingerprint,JSON.stringify(plan),planHash,
          JSON.stringify(validation),JSON.stringify(preview),at,at).run();
    }catch(cause){
      if(hasCause(cause,"UNIQUE constraint failed")){
        const replay=await this.db.prepare("SELECT * FROM ai_change_sets WHERE idempotency_key=?")
          .bind(request.idempotencyKey).first<ChangeSetRow>();
        if(replay&&replay.request_fingerprint===requestFingerprint)return mapDetail(replay);
        conflict("AI change-set idempotency conflict",cause);
      }
      unavailable("AI change-set proposal could not be persisted",cause);
    }
    return this.require(id);
  }

  async list(limit=50):Promise<AiDataChangeSetSummary[]>{
    const bounded=Math.max(1,Math.min(100,Math.trunc(limit)));
    const rows=await this.db.prepare(`SELECT id,source,purpose,schema_version,status,plan_hash,preview_json,
      submitted_at,updated_at,approved_at,rejected_at,applied_at,version
      FROM ai_change_sets ORDER BY submitted_at DESC,id DESC LIMIT ?`).bind(bounded).all<ChangeSetRow>();
    return rows.results.map(mapSummary);
  }

  async get(id:string):Promise<AiDataChangeSetDetail|null>{
    const canonical=parseCanonicalId<"ai_change_set">(id);
    const row=await this.db.prepare("SELECT * FROM ai_change_sets WHERE id=?").bind(canonical).first<ChangeSetRow>();
    if(!row)return null;
    const detail=mapDetail(row);
    if(detail.plan.snapshot){
      let snapshotCurrent=true;
      try{await new AiDataSnapshotService(this.db,this.clock).assertCurrent(detail.plan.snapshot);}
      catch(cause){if(cause instanceof DomainError&&cause.code===ErrorCode.Conflict)snapshotCurrent=false;else throw cause;}
      detail.validation={...detail.validation,snapshotCurrent,snapshotCheckedAt:this.clock().toISOString()};
    }
    return detail;
  }

  async approveAndApply(id:string,expectedPlanHash:string,actorUserId:CanonicalId<"access_user">,context:RequestContext):Promise<AiDataChangeSetDetail>{
    const current=await this.require(id);
    if(current.status==="APPLIED")return current;
    if(current.status!=="PENDING_APPROVAL") conflict(`AI change set is not awaiting approval (status=${current.status})`);
    if(!/^[0-9a-f]{64}$/.test(expectedPlanHash)||current.planHash!==expectedPlanHash) conflict("AI change-set plan changed; review the current plan before approval");
    if(current.plan.snapshot){
      await assertSnapshotBindingIntegrity(current.plan.snapshot);
      await new AiDataSnapshotService(this.db,this.clock).assertCurrent(current.plan.snapshot);
    }
    const validation=await this.validatePlan(current.plan);
    const at=this.clock().toISOString(),attemptId=createCanonicalId<"ai_change_set_apply">(this.clock().valueOf());
    const claim=await this.db.prepare(`UPDATE ai_change_sets SET status='APPLYING',validation_json=?,approved_by_user_id=?,approved_at=?,
      apply_attempt_id=?,apply_started_at=?,updated_at=?,reconcile_json=NULL,version=version+1
      WHERE id=? AND status='PENDING_APPROVAL' AND plan_hash=?`)
      .bind(JSON.stringify(validation),actorUserId,at,attemptId,at,at,current.id,expectedPlanHash).run();
    if(claim.meta.changes!==1){
      const raced=await this.require(id);
      if(raced.status==="APPLIED")return raced;
      conflict("AI change set approval lost its compare-and-set race");
    }

    const receipt={attemptId,planHash:expectedPlanHash,appliedByUserId:actorUserId,appliedAt:at,
      operationCount:current.plan.operations.length,records:current.plan.operations.map(op=>({ref:op.ref,resource:op.resource,targetTable:op.targetTable,recordId:op.recordId})),
      diffs:Array.isArray(validation.operationDiffs)?validation.operationDiffs:[]};
    const snapshotGuardToken=current.plan.snapshot?stableJson({kind:"AI_DATA_SNAPSHOT_GUARD",stateHash:current.plan.snapshot.stateHash,attemptId}):null;
    const fence={changeSetId:current.id,attemptId,planHash:expectedPlanHash,snapshotGuardToken};
    const statements:D1PreparedStatement[]=[];
    if(current.plan.snapshot)statements.push(snapshotGuardStatement(this.db,current.plan.snapshot,snapshotGuardToken!,fence));
    statements.push(...[...current.plan.operations]
      .sort((a,b)=>(a.resource==="operating_term"?0:1)-(b.resource==="operating_term"?0:1))
      .map(op=>applyStatement(this.db,op,at,fence)));
    const finalizerIndex=statements.length;
    statements.push(finalizeAppliedStatement(this.db,current.plan,at,receipt,fence));
    statements.push(...prepareApplyAuditStatements(this.db,context,current.id,expectedPlanHash,attemptId,at,current.plan,validation));
    let results:D1Result<unknown>[];
    try{results=await this.db.batch(statements);}
    catch(cause){
      const reconciled=await this.reconcileInternal(current.id,actorUserId,"APPLY_EXCEPTION",context);
      if(reconciled.status==="APPLIED")return reconciled;
      if(reconciled.status==="PENDING_APPROVAL") conflict("Apply attempt produced no target rows; proposal returned to approval without automatic retry",cause);
      conflict("Apply outcome is uncertain and requires Founder reconciliation before any retry",cause);
    }
    if(current.plan.snapshot&&results[0]?.meta.changes!==1){
      await this.releaseSnapshotGuardMiss(current.id,attemptId,expectedPlanHash,actorUserId);
      conflict("AI Data snapshot changed at the atomic mutation boundary; take a fresh snapshot and re-plan");
    }
    const final=results[finalizerIndex];
    if(final?.meta.changes!==1)return this.reconcileInternal(current.id,actorUserId,"POST_BATCH_CAS_MISS",context);
    return this.require(current.id);
  }

  async reject(id:string,reason:string,actorUserId:CanonicalId<"access_user">):Promise<AiDataChangeSetDetail>{
    const text=boundedText(reason,"rejectionReason",500);
    const at=this.clock().toISOString(),canonical=parseCanonicalId<"ai_change_set">(id);
    const result=await this.db.prepare(`UPDATE ai_change_sets SET status='REJECTED',rejected_by_user_id=?,rejected_at=?,
      rejection_reason=?,updated_at=?,version=version+1 WHERE id=? AND status='PENDING_APPROVAL'`)
      .bind(actorUserId,at,text,at,canonical).run();
    if(result.meta.changes!==1) conflict("Only a pending AI change set can be rejected");
    return this.require(canonical);
  }

  async reconcile(id:string,actorUserId:CanonicalId<"access_user">,context:RequestContext):Promise<AiDataChangeSetDetail>{
    return this.reconcileInternal(parseCanonicalId<"ai_change_set">(id),actorUserId,"FOUNDER_RECONCILE",context);
  }
  private async releaseSnapshotGuardMiss(id:string,attemptId:string,planHash:string,actorUserId:CanonicalId<"access_user">):Promise<void>{
    const at=this.clock().toISOString();
    const result=await this.db.prepare(`UPDATE ai_change_sets SET status='PENDING_APPROVAL',approved_by_user_id=NULL,approved_at=NULL,
      apply_attempt_id=NULL,apply_started_at=NULL,reconcile_json=?,updated_at=?,version=version+1
      WHERE id=? AND status='APPLYING' AND apply_attempt_id=? AND plan_hash=? AND reconcile_json IS NULL`)
      .bind(JSON.stringify({reason:"SNAPSHOT_GUARD_MISS",outcome:"ZERO_AI_WRITES",inspectedAt:at,actorUserId}),at,id,attemptId,planHash).run();
    if(result.meta.changes!==1)conflict("AI Data snapshot guard miss could not be safely released");
  }
  private async reconcileInternal(id:string,actorUserId:CanonicalId<"access_user">,reason:string,context:RequestContext):Promise<AiDataChangeSetDetail>{
    const current=await this.require(id);
    if(current.status==="APPLIED")return current;
    if(current.status!=="APPLYING"&&current.status!=="OUTCOME_UNKNOWN") conflict("Only an in-flight or uncertain AI change set can be reconciled");
    const inspection=await inspectAppliedRecords(this.db,current.plan,current.applyAttemptId);
    const at=this.clock().toISOString();
    if(inspection.mismatched.length===0&&inspection.present.length===current.plan.operations.length){
      if(!current.applyAttemptId){
        await this.db.prepare(`UPDATE ai_change_sets SET status='OUTCOME_UNKNOWN',reconcile_json=?,updated_at=?,version=version+1
          WHERE id=? AND status IN ('APPLYING','OUTCOME_UNKNOWN')`)
          .bind(JSON.stringify({reason,outcome:"TARGETS_PRESENT_WITHOUT_ATTEMPT_PROVENANCE",inspectedAt:at,actorUserId,...inspection}),at,current.id).run();
        return this.require(current.id);
      }
      const appliedAt=current.appliedAt??at;
      const receipt=current.applyReceipt??{
        attemptId:current.applyAttemptId,planHash:current.planHash,appliedByUserId:current.approvedByUserId,
        appliedAt,operationCount:current.plan.operations.length,
        records:current.plan.operations.map(op=>({ref:op.ref,resource:op.resource,targetTable:op.targetTable,recordId:op.recordId})),
        reconciled:true,
      };
      const reconcileEvidence={reason,outcome:"ALL_EXPECTED_ROWS_PRESENT",inspectedAt:at,actorUserId};
      const finalize=this.db.prepare(`UPDATE ai_change_sets SET status='APPLIED',applied_at=?,
        apply_receipt_json=?,reconcile_json=?,updated_at=?,version=version+1
        WHERE id=? AND status IN ('APPLYING','OUTCOME_UNKNOWN') AND apply_attempt_id=? AND plan_hash=?`)
        .bind(appliedAt,JSON.stringify(receipt),JSON.stringify(reconcileEvidence),at,current.id,current.applyAttemptId,current.planHash);
      const auditStatements=prepareApplyAuditStatements(this.db,context,current.id,current.planHash,current.applyAttemptId,appliedAt,current.plan,current.validation);
      try{
        const results=await this.db.batch([finalize,...auditStatements]);
        if(results[0]?.meta.changes!==1)conflict("AI Apply reconciliation lost its compare-and-set race");
        if(results.slice(1).some(result=>result.meta.changes!==1))conflict("AI Apply reconciliation audit guard did not append every required event");
      }catch(cause){
        await this.db.prepare(`UPDATE ai_change_sets SET status='OUTCOME_UNKNOWN',reconcile_json=?,updated_at=?,version=version+1
          WHERE id=? AND status IN ('APPLYING','OUTCOME_UNKNOWN') AND apply_attempt_id=? AND plan_hash=?`)
          .bind(JSON.stringify({reason:"AUDIT_REPAIR_FAILED",outcome:"TARGETS_PRESENT_AUDIT_NOT_COMMITTED",inspectedAt:this.clock().toISOString(),actorUserId}),this.clock().toISOString(),current.id,current.applyAttemptId,current.planHash).run();
        conflict("AI Apply target state is present, but audit repair could not commit; outcome remains uncertain",cause);
      }
      return this.require(current.id);
    }
    if(inspection.present.length===0&&inspection.mismatched.length===0){
      await this.db.prepare(`UPDATE ai_change_sets SET status='PENDING_APPROVAL',approved_by_user_id=NULL,approved_at=NULL,
        apply_attempt_id=NULL,apply_started_at=NULL,reconcile_json=?,updated_at=?,version=version+1
        WHERE id=? AND status IN ('APPLYING','OUTCOME_UNKNOWN')`)
        .bind(JSON.stringify({reason,outcome:"NO_TARGET_ROWS_PRESENT",inspectedAt:at,actorUserId}),at,current.id).run();
      return this.require(current.id);
    }
    await this.db.prepare(`UPDATE ai_change_sets SET status='OUTCOME_UNKNOWN',reconcile_json=?,updated_at=?,version=version+1
      WHERE id=? AND status IN ('APPLYING','OUTCOME_UNKNOWN')`)
      .bind(JSON.stringify({reason,outcome:"PARTIAL_OR_MISMATCHED",inspectedAt:at,actorUserId,...inspection}),at,current.id).run();
    return this.require(current.id);
  }

  private async validatePlan(plan:NormalizedPlan):Promise<Record<string,unknown>>{
    await this.assertMutationSnapshotCoverage(plan);
    const centers=new CenterService(new D1CenterRepository(this.db));
    const proposedTerms=new Map<string,NormalizedTermOperation>();
    for(const op of plan.operations)if(op.resource==="operating_term"&&op.op==="create")proposedTerms.set(op.recordId,op);
    const seenTermKeys=new Set<string>(),seenWeekOrdinals=new Set<string>(),seenWeekCodes=new Set<string>(),seenUpdateTargets=new Set<string>();
    const proposedWeeks=new Map<string,Array<{ref:string;startDate:string;endDate:string}>>();
    const operationDiffs:Array<Record<string,unknown>>=[];
    for(const op of plan.operations){
      if(op.resource==="operating_term"){
        if(op.op==="update"){
          if(seenUpdateTargets.has(op.recordId))invalid(`Duplicate Term update target for ${op.ref}`);seenUpdateTargets.add(op.recordId);
          const current=await this.db.prepare(`SELECT center_id centerId,code,display_name displayName,start_date startDate,end_date endDate,updated_at updatedAt FROM terms WHERE id=?`).bind(op.recordId).first<{centerId:string;code:string;displayName:string;startDate:string;endDate:string;updatedAt:string}>();
          if(!current)invalid(`Term not found for ${op.ref}`);
          if(current.updatedAt!==op.data.expectedUpdatedAt)conflict(`Term changed since snapshot for ${op.ref}`);
          if(current.displayName===op.data.displayName)invalid(`Term display-name update is a no-op for ${op.ref}`);
          operationDiffs.push({ref:op.ref,capabilityId:op.capabilityId,op:op.op,before:{displayName:current.displayName,updatedAt:current.updatedAt},after:{displayName:op.data.displayName}});
          continue;
        }
        await centers.requireActiveCenter(parseCanonicalId<"center">(op.data.centerId));
        const key=`${op.data.centerId}::${op.data.code}`;
        if(seenTermKeys.has(key)) invalid(`Duplicate proposed Term code for ${op.ref}`);
        seenTermKeys.add(key);
        const existing=await this.db.prepare("SELECT 1 present FROM terms WHERE center_id=? AND code=? LIMIT 1").bind(op.data.centerId,op.data.code).first();
        if(existing) conflict(`Term code already exists for ${op.ref}`);
        operationDiffs.push({ref:op.ref,capabilityId:op.capabilityId,op:op.op,after:op.data});
        continue;
      }
      if(op.op==="update"){
        if(seenUpdateTargets.has(op.recordId))invalid(`Duplicate TermWeek update target for ${op.ref}`);seenUpdateTargets.add(op.recordId);
        const current=await this.db.prepare(`SELECT term_id termId,code,ordinal,start_date startDate,end_date endDate,rhythm_key rhythmKey,updated_at updatedAt FROM term_weeks WHERE id=?`).bind(op.recordId).first<{termId:string;code:string;ordinal:number;startDate:string;endDate:string;rhythmKey:string;updatedAt:string}>();
        if(!current)invalid(`TermWeek not found for ${op.ref}`);
        if(current.updatedAt!==op.data.expectedUpdatedAt)conflict(`TermWeek changed since snapshot for ${op.ref}`);
        const term=await this.db.prepare("SELECT start_date startDate,end_date endDate FROM terms WHERE id=?").bind(current.termId).first<{startDate:string;endDate:string}>();
        if(!term)invalid(`Term not found for ${op.ref}`);
        if(op.data.startDate<term.startDate||op.data.endDate>term.endDate)invalid(`TermWeek dates fall outside Term for ${op.ref}`);
        if(current.code===op.data.code&&current.ordinal===op.data.ordinal&&current.startDate===op.data.startDate&&current.endDate===op.data.endDate&&current.rhythmKey===op.data.rhythmKey)invalid(`TermWeek update is a no-op for ${op.ref}`);
        const ordinalKey=`${current.termId}::ordinal::${op.data.ordinal}`,codeKey=`${current.termId}::code::${op.data.code}`;
        if(seenWeekOrdinals.has(ordinalKey)||seenWeekCodes.has(codeKey))invalid(`Duplicate proposed TermWeek ordinal or code for ${op.ref}`);
        seenWeekOrdinals.add(ordinalKey);seenWeekCodes.add(codeKey);
        const siblings=proposedWeeks.get(current.termId)??[];
        if(siblings.some(other=>rangesOverlap(op.data.startDate,op.data.endDate,other.startDate,other.endDate)))invalid(`Proposed TermWeeks overlap for ${op.ref}`);
        siblings.push({ref:op.ref,startDate:op.data.startDate,endDate:op.data.endDate});proposedWeeks.set(current.termId,siblings);
        const existing=await this.db.prepare(`SELECT 1 present FROM term_weeks WHERE term_id=? AND id<>? AND (ordinal=? OR code=? OR NOT (? < start_date OR ? > end_date)) LIMIT 1`).bind(current.termId,op.recordId,op.data.ordinal,op.data.code,op.data.endDate,op.data.startDate).first();
        if(existing)conflict(`TermWeek conflicts with current data for ${op.ref}`);
        operationDiffs.push({ref:op.ref,capabilityId:op.capabilityId,op:op.op,before:current,after:{...op.data,termWeekId:op.recordId}});
        continue;
      }
      const term=proposedTerms.get(op.data.termId);
      let bounds:{startDate:string;endDate:string}|null=term?{startDate:term.data.startDate,endDate:term.data.endDate}:null;
      if(!bounds){
        const row=await this.db.prepare("SELECT start_date startDate,end_date endDate FROM terms WHERE id=?").bind(op.data.termId).first<{startDate:string;endDate:string}>();
        if(!row)invalid(`Term not found for ${op.ref}`);bounds=row;
      }
      if(op.data.startDate<bounds.startDate||op.data.endDate>bounds.endDate)invalid(`TermWeek dates fall outside Term for ${op.ref}`);
      const ordinalKey=`${op.data.termId}::ordinal::${op.data.ordinal}`,codeKey=`${op.data.termId}::code::${op.data.code}`;
      if(seenWeekOrdinals.has(ordinalKey)||seenWeekCodes.has(codeKey))invalid(`Duplicate proposed TermWeek ordinal or code for ${op.ref}`);
      seenWeekOrdinals.add(ordinalKey);seenWeekCodes.add(codeKey);
      const siblings=proposedWeeks.get(op.data.termId)??[];
      if(siblings.some(other=>rangesOverlap(op.data.startDate,op.data.endDate,other.startDate,other.endDate)))invalid(`Proposed TermWeeks overlap for ${op.ref}`);
      siblings.push({ref:op.ref,startDate:op.data.startDate,endDate:op.data.endDate});proposedWeeks.set(op.data.termId,siblings);
      if(!term){
        const existing=await this.db.prepare(`SELECT 1 present FROM term_weeks WHERE term_id=? AND (ordinal=? OR code=? OR NOT (? < start_date OR ? > end_date)) LIMIT 1`).bind(op.data.termId,op.data.ordinal,op.data.code,op.data.endDate,op.data.startDate).first();
        if(existing)conflict(`TermWeek conflicts with current data for ${op.ref}`);
      }
      operationDiffs.push({ref:op.ref,capabilityId:op.capabilityId,op:op.op,after:op.data});
    }
    return {valid:true,validatedAt:this.clock().toISOString(),operationCount:plan.operations.length,allowedOperations:[...new Set(plan.operations.map(op=>op.op))],capabilities:[...new Set(plan.operations.map(op=>`${op.capabilityId}@${op.capabilityVersion}`))],snapshotStateHash:plan.snapshot?.stateHash??null,destinationTables:previewPlan(plan).destinationTables,operationDiffs};
  }

  private async assertMutationSnapshotCoverage(plan:NormalizedPlan):Promise<void>{
    const updates=plan.operations.filter(op=>op.op==="update");
    if(!plan.snapshot){
      if(updates.length)invalid("AI Data update proposals require a fresh snapshot binding");
      return;
    }
    const scope=plan.snapshot.scope;
    const localTerms=new Map(plan.operations.filter((op):op is NormalizedTermOperation=>op.resource==="operating_term"&&op.op==="create").map(op=>[op.recordId,op]));
    for(const op of plan.operations){
      if(op.resource==="operating_term"){
        if(op.op==="update"){
          if(scope.termIds.includes(op.recordId))continue;
          const owner=await this.db.prepare("SELECT center_id centerId FROM terms WHERE id=?").bind(op.recordId).first<{centerId:string}>();
          if(!owner)invalid(`Term not found for ${op.ref}`);
          if(scope.centerIds.includes(owner.centerId))continue;
          invalid(`AI Data snapshot scope does not cover mutation target for ${op.ref}`);
        }
        if(scope.centerIds.includes(op.data.centerId))continue;
        invalid(`AI Data snapshot scope does not cover create parent for ${op.ref}`);
      }
      if(op.op==="update"){
        if(scope.termWeekIds.includes(op.recordId))continue;
        const owner=await this.db.prepare(`SELECT tw.term_id termId,t.center_id centerId FROM term_weeks tw JOIN terms t ON t.id=tw.term_id WHERE tw.id=?`).bind(op.recordId).first<{termId:string;centerId:string}>();
        if(!owner)invalid(`TermWeek not found for ${op.ref}`);
        if(scope.termIds.includes(owner.termId)||scope.centerIds.includes(owner.centerId))continue;
        invalid(`AI Data snapshot scope does not cover mutation target for ${op.ref}`);
      }
      const local=localTerms.get(op.data.termId);
      if(local){
        if(scope.centerIds.includes(local.data.centerId))continue;
        invalid(`AI Data snapshot scope does not cover create parent for ${op.ref}`);
      }
      if(scope.termIds.includes(op.data.termId))continue;
      const owner=await this.db.prepare("SELECT center_id centerId FROM terms WHERE id=?").bind(op.data.termId).first<{centerId:string}>();
      if(!owner)invalid(`Term not found for ${op.ref}`);
      if(scope.centerIds.includes(owner.centerId))continue;
      invalid(`AI Data snapshot scope does not cover create parent for ${op.ref}`);
    }
  }

  private async withSnapshotFreshness(detail:AiDataChangeSetDetail):Promise<AiDataChangeSetDetail>{
    if(detail.status!=="PENDING_APPROVAL"||!detail.plan.snapshot)return detail;
    let snapshotCurrent=false;
    try{await new AiDataSnapshotService(this.db,this.clock).assertCurrent(detail.plan.snapshot);snapshotCurrent=true;}catch(cause){if(!(cause instanceof DomainError)||cause.code!==ErrorCode.Conflict)throw cause;}
    return{...detail,validation:{...detail.validation,snapshotCurrent,snapshotCheckedAt:this.clock().toISOString()}};
  }

  private async require(id:string):Promise<AiDataChangeSetDetail>{
    const canonical=parseCanonicalId<"ai_change_set">(id);
    const row=await this.db.prepare("SELECT * FROM ai_change_sets WHERE id=?").bind(canonical).first<ChangeSetRow>();
    if(!row)notFound("AI change set not found");
    return mapDetail(row);
  }
}

function proposalInput(input:AiDataProposalInput):AiDataProposalInput{
  if(!input||typeof input!=="object")invalid("AI proposal body is required");
  const purpose=boundedText(input.purpose,"purpose",500),idempotencyKey=boundedText(input.idempotencyKey,"idempotencyKey",200);
  if(idempotencyKey.length<8)invalid("idempotencyKey must contain at least 8 characters");
  if(!Array.isArray(input.operations)||input.operations.length<1||input.operations.length>100)invalid("operations must contain 1-100 registered operations");
  const operations=input.operations.map((operation,index)=>proposalOperation(operation,index));
  return input.snapshot?{purpose,idempotencyKey,snapshot:snapshotBinding(input.snapshot),operations}:{purpose,idempotencyKey,operations};
}
function snapshotBinding(value:AiDataSnapshotBinding):AiDataSnapshotBinding{
  if(!value||typeof value!=="object")invalid("AI Data snapshot binding is invalid");
  if(typeof value.stateHash!=="string"||!/^[0-9a-f]{64}$/.test(value.stateHash))invalid("AI Data snapshot hash is invalid");
  if(!value.scope||typeof value.scope!=="object")invalid("AI Data snapshot scope is invalid");
  if(!value.capabilityVersions||typeof value.capabilityVersions!=="object"||Array.isArray(value.capabilityVersions))invalid("AI Data capability versions are invalid");
  const capturedAt=value.capturedAt===undefined?undefined:boundedText(value.capturedAt,"snapshot.capturedAt",64);
  const data=value.data;
  if(!data||typeof data!=="object"||!Array.isArray(data.centers)||!Array.isArray(data.terms)||!Array.isArray(data.termWeeks))invalid("AI Data snapshot evidence is required");
  const evidence={centers:data.centers.map(row=>({...row})),terms:data.terms.map(row=>({...row})),termWeeks:data.termWeeks.map(row=>({...row}))};
  const base={stateHash:value.stateHash,scope:{centerIds:[...(value.scope.centerIds??[])],termIds:[...(value.scope.termIds??[])],termWeekIds:[...(value.scope.termWeekIds??[])]},capabilityVersions:{...value.capabilityVersions},data:evidence};
  return capturedAt?{...base,capturedAt}:base;
}
function proposalOperation(operation:AiDataProposalOperation,index:number):AiDataProposalOperation{
  if(!operation||typeof operation!=="object")invalid(`Operation ${index+1} is invalid`);
  const ref=boundedText(operation.ref,`operations[${index}].ref`,80);
  if(!/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(ref))invalid(`Operation ref is invalid for ${ref}`);
  const capability=aiDataCapability(operation.resource,operation.op);
  if(!capability)invalid(`Unsupported AI Data capability: ${String(operation.resource)}.${String(operation.op)}`);
  if(!operation.data||typeof operation.data!=="object"||Array.isArray(operation.data))invalid(`Operation data is invalid for ${ref}`);
  return{ref,resource:capability.resource,op:capability.operation,data:{...operation.data}};
}

function normalizePlan(operations:AiDataProposalOperation[],snapshot?:AiDataSnapshotBinding):NormalizedPlan{
  const refs=new Map<string,{resource:AiDataResource;recordId:string}>();
  for(const operation of operations){
    if(refs.has(operation.ref))invalid(`Duplicate operation ref: ${operation.ref}`);
    refs.set(operation.ref,{resource:operation.resource,recordId:createCanonicalId(operationTimeSeed(refs.size))});
  }
  const normalized=operations.map(operation=>{
    const identity=refs.get(operation.ref)!;
    const capability=aiDataCapability(operation.resource,operation.op);
    if(!capability)invalid(`Unsupported AI Data capability: ${operation.resource}.${operation.op}`);
    if(operation.resource==="operating_term"){
      if(operation.op==="update"){
        exactKeys(operation.data,["id","expectedCurrentState","patch"],operation.ref);
        const termId=parseCanonicalId<"term">(stringValue(operation.data.id,`${operation.ref}.id`));
        if(!operation.data.patch||typeof operation.data.patch!=="object"||Array.isArray(operation.data.patch))invalid(`Update patch is invalid for ${operation.ref}`);
        const patch=operation.data.patch as Record<string,unknown>;
        exactKeys(patch,[...capability.input.writableFields],`${operation.ref}.patch`);
        return{
          ref:operation.ref,resource:"operating_term" as const,op:"update" as const,targetTable:"terms" as const,recordId:termId,capabilityId:capability.id,capabilityVersion:capability.version,
          data:{termId,expectedUpdatedAt:boundedText(operation.data.expectedCurrentState,`${operation.ref}.expectedCurrentState`,64),displayName:validateText(stringValue(patch.displayName,`${operation.ref}.patch.displayName`),"displayName",160)},
        };
      }
      exactKeys(operation.data,["centerId","code","displayName","startDate","endDate"],operation.ref);
      return{
        ref:operation.ref,resource:"operating_term" as const,op:"create" as const,targetTable:"terms" as const,recordId:identity.recordId,capabilityId:capability.id,capabilityVersion:capability.version,
        data:{
          centerId:parseCanonicalId<"center">(stringValue(operation.data.centerId,`${operation.ref}.centerId`)),
          code:boundedText(operation.data.code,`${operation.ref}.code`,96),
          displayName:boundedText(operation.data.displayName,`${operation.ref}.displayName`,160),
          startDate:isoDate(operation.data.startDate,`${operation.ref}.startDate`),
          endDate:isoDate(operation.data.endDate,`${operation.ref}.endDate`),
        },
      };
    }
    if(operation.op==="update"){
      exactKeys(operation.data,["id","expectedCurrentState","patch"],operation.ref);
      const termWeekId=parseCanonicalId<"term-week">(stringValue(operation.data.id,`${operation.ref}.id`));
      if(!operation.data.patch||typeof operation.data.patch!=="object"||Array.isArray(operation.data.patch))invalid(`Update patch is invalid for ${operation.ref}`);
      const patch=operation.data.patch as Record<string,unknown>;
      exactKeys(patch,[...capability.input.writableFields],`${operation.ref}.patch`);
      return{
        ref:operation.ref,resource:"operating_term_week" as const,op:"update" as const,targetTable:"term_weeks" as const,recordId:termWeekId,capabilityId:capability.id,capabilityVersion:capability.version,
        data:{termWeekId,expectedUpdatedAt:boundedText(operation.data.expectedCurrentState,`${operation.ref}.expectedCurrentState`,64),code:boundedText(patch.code,`${operation.ref}.patch.code`,96),ordinal:positiveInteger(patch.ordinal,`${operation.ref}.patch.ordinal`),startDate:isoDate(patch.startDate,`${operation.ref}.patch.startDate`),endDate:isoDate(patch.endDate,`${operation.ref}.patch.endDate`),rhythmKey:parseRhythmKey(stringValue(patch.rhythmKey,`${operation.ref}.patch.rhythmKey`))},
      };
    }
    exactKeys(operation.data,["termId","code","ordinal","startDate","endDate","rhythmKey"],operation.ref);
    const rawTerm=stringValue(operation.data.termId,`${operation.ref}.termId`);
    const local=rawTerm.startsWith("$")?refs.get(rawTerm.slice(1)):null;
    if(rawTerm.startsWith("$")&&(!local||local.resource!=="operating_term"))invalid(`Unknown or incompatible Term ref: ${rawTerm}`);
    return{
      ref:operation.ref,resource:"operating_term_week" as const,op:"create" as const,targetTable:"term_weeks" as const,recordId:identity.recordId,capabilityId:capability.id,capabilityVersion:capability.version,
      data:{
        termId:local?.recordId??parseCanonicalId<"term">(rawTerm),
        code:boundedText(operation.data.code,`${operation.ref}.code`,96),
        ordinal:positiveInteger(operation.data.ordinal,`${operation.ref}.ordinal`),
        startDate:isoDate(operation.data.startDate,`${operation.ref}.startDate`),
        endDate:isoDate(operation.data.endDate,`${operation.ref}.endDate`),
        rhythmKey:parseRhythmKey(stringValue(operation.data.rhythmKey,`${operation.ref}.rhythmKey`)),
      },
    };
  });
  for(const operation of normalized)if("startDate" in operation.data&&"endDate" in operation.data&&operation.data.startDate>operation.data.endDate)invalid(`Invalid date range for ${operation.ref}`);
  return snapshot?{schemaVersion:"v1",snapshot,operations:normalized}:{schemaVersion:"v1",operations:normalized};
}

async function assertSnapshotBindingIntegrity(snapshot:AiDataSnapshotBinding):Promise<void>{
  const expected=await sha256(stableJson({scope:snapshot.scope,capabilityVersions:snapshot.capabilityVersions,data:snapshot.data}));
  if(expected!==snapshot.stateHash)invalid("AI Data snapshot evidence does not match its state hash");
}

function previewPlan(plan:NormalizedPlan):AiDataPreview{
  const counts=new Map<string,{creates:number;updates:number}>();
  for(const operation of plan.operations){const current=counts.get(operation.targetTable)??{creates:0,updates:0};current[operation.op==="create"?"creates":"updates"]+=1;counts.set(operation.targetTable,current);}
  return{operationCount:plan.operations.length,destructiveOperationCount:0,destinationTables:[...counts.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([table,count])=>count.updates?{table,creates:count.creates,updates:count.updates}:{table,creates:count.creates})};
}
interface ApplyAuditDiff { ref?: string; capabilityId?: string; op?: string; before?: unknown; after?: unknown; }
function prepareApplyAuditStatements(
  db:D1Database,
  context:RequestContext,
  changeSetId:string,
  planHash:string,
  attemptId:string,
  appliedAt:string,
  plan:NormalizedPlan,
  validation:Record<string,unknown>,
):D1PreparedStatement[]{
  const repository=new AuditRepository(db);
  const guardSql=`SELECT 1 FROM ai_change_sets
    WHERE id=? AND status='APPLIED' AND apply_attempt_id=? AND plan_hash=? AND applied_at=?`;
  const guardValues=[changeSetId,attemptId,planHash,appliedAt];
  const diffs=Array.isArray(validation.operationDiffs)
    ? validation.operationDiffs.filter((item):item is ApplyAuditDiff=>!!item&&typeof item==="object"&&!Array.isArray(item))
    : [];
  const byRef=new Map(diffs.filter(item=>typeof item.ref==="string").map(item=>[item.ref!,item]));
  const statements:D1PreparedStatement[]=[];
  for(const operation of plan.operations){
    const isTerm=operation.resource==="operating_term";
    const subjectId=isTerm?parseCanonicalId<"term">(operation.recordId):parseCanonicalId<"term-week">(operation.recordId);
    const action=isTerm
      ? operation.op==="create"?"ai_data.operating_term.created":"ai_data.operating_term.display_name_updated"
      : operation.op==="create"?"ai_data.operating_term_week.created":"ai_data.operating_term_week.updated";
    const diff=byRef.get(operation.ref);
    const after=diff?.after??auditAfterProjection(operation);
    const before=diff?.before??null;
    const event=createAuditEvent(context,action,operation.resource,subjectId,{
      requestId:context.requestId,
      changeSetId,
      planHash,
      applyAttemptId:attemptId,
      capabilityId:operation.capabilityId??"legacy.v1",
      capabilityVersion:operation.capabilityVersion??"1",
      operation:operation.op,
      targetRecordId:operation.recordId,
      before:before===null?null:before,
      after,
    },undefined,appliedAt);
    statements.push(repository.prepareAppendGuarded(event,guardSql,guardValues));
  }
  const terminalEvent=createAuditEvent(context,"ai_data.change_set.applied","ai_change_set",
    parseCanonicalId<"ai_change_set">(changeSetId),{
      requestId:context.requestId,
      changeSetId,
      planHash,
      applyAttemptId:attemptId,
      capabilityId:"ai_data.change_set.apply",
      capabilityVersion:"1",
      operationCount:plan.operations.length,
      targetRecords:plan.operations.map(operation=>({
        ref:operation.ref,
        resource:operation.resource,
        operation:operation.op,
        targetRecordId:operation.recordId,
        capabilityId:operation.capabilityId??"legacy.v1",
        capabilityVersion:operation.capabilityVersion??"1",
      })),
    },undefined,appliedAt);
  statements.push(repository.prepareAppendGuarded(terminalEvent,guardSql,guardValues));
  return statements;
}
function auditAfterProjection(operation:NormalizedOperation):Record<string,unknown>{
  if(operation.resource==="operating_term"){
    return operation.op==="create"
      ? {centerId:operation.data.centerId,code:operation.data.code,displayName:operation.data.displayName,startDate:operation.data.startDate,endDate:operation.data.endDate}
      : {displayName:operation.data.displayName};
  }
  return operation.op==="create"
    ? {termId:operation.data.termId,code:operation.data.code,ordinal:operation.data.ordinal,startDate:operation.data.startDate,endDate:operation.data.endDate,rhythmKey:operation.data.rhythmKey}
    : {code:operation.data.code,ordinal:operation.data.ordinal,startDate:operation.data.startDate,endDate:operation.data.endDate,rhythmKey:operation.data.rhythmKey};
}

interface ApplyFence{changeSetId:string;attemptId:string;planHash:string;snapshotGuardToken:string|null}
function fenceSql(fence:ApplyFence):string{return `id=? AND status='APPLYING' AND apply_attempt_id=? AND plan_hash=?${fence.snapshotGuardToken?" AND reconcile_json=?":""}`;}
function fenceArgs(fence:ApplyFence):unknown[]{return[fence.changeSetId,fence.attemptId,fence.planHash,...(fence.snapshotGuardToken?[fence.snapshotGuardToken]:[])];}
function snapshotGuardStatement(db:D1Database,snapshot:AiDataSnapshotBinding,token:string,fence:ApplyFence):D1PreparedStatement{
  const evidence=stableJson({scope:snapshot.scope,data:snapshot.data});
  return db.prepare(`WITH snap(doc) AS (SELECT json(?))
    UPDATE ai_change_sets SET reconcile_json=? WHERE id=? AND status='APPLYING' AND apply_attempt_id=? AND plan_hash=?
    AND NOT EXISTS (
      SELECT 1 FROM json_each(json_extract((SELECT doc FROM snap),'$.data.centers')) e
      LEFT JOIN centers c ON c.id=json_extract(e.value,'$.id')
      WHERE c.id IS NULL OR c.center_key IS NOT json_extract(e.value,'$.key') OR c.display_name IS NOT json_extract(e.value,'$.displayName')
        OR c.time_zone IS NOT json_extract(e.value,'$.timeZone') OR c.status IS NOT json_extract(e.value,'$.status') OR c.updated_at IS NOT json_extract(e.value,'$.updatedAt'))
    AND NOT EXISTS (
      SELECT 1 FROM json_each(json_extract((SELECT doc FROM snap),'$.data.terms')) e
      LEFT JOIN terms t ON t.id=json_extract(e.value,'$.id')
      WHERE t.id IS NULL OR t.center_id IS NOT json_extract(e.value,'$.centerId') OR t.code IS NOT json_extract(e.value,'$.code')
        OR t.display_name IS NOT json_extract(e.value,'$.displayName') OR t.start_date IS NOT json_extract(e.value,'$.startDate')
        OR t.end_date IS NOT json_extract(e.value,'$.endDate') OR t.updated_at IS NOT json_extract(e.value,'$.updatedAt'))
    AND NOT EXISTS (
      SELECT 1 FROM json_each(json_extract((SELECT doc FROM snap),'$.data.termWeeks')) e
      LEFT JOIN term_weeks tw ON tw.id=json_extract(e.value,'$.id')
      WHERE tw.id IS NULL OR tw.term_id IS NOT json_extract(e.value,'$.termId') OR tw.code IS NOT json_extract(e.value,'$.code')
        OR tw.ordinal IS NOT json_extract(e.value,'$.ordinal') OR tw.start_date IS NOT json_extract(e.value,'$.startDate')
        OR tw.end_date IS NOT json_extract(e.value,'$.endDate') OR tw.rhythm_key IS NOT json_extract(e.value,'$.rhythmKey')
        OR tw.updated_at IS NOT json_extract(e.value,'$.updatedAt'))
    AND NOT EXISTS (
      SELECT 1 FROM terms t
      WHERE t.center_id IN (SELECT value FROM json_each(json_extract((SELECT doc FROM snap),'$.scope.centerIds')))
        AND NOT EXISTS (SELECT 1 FROM json_each(json_extract((SELECT doc FROM snap),'$.data.terms')) e WHERE json_extract(e.value,'$.id')=t.id))
    AND NOT EXISTS (
      SELECT 1 FROM term_weeks tw JOIN terms parent ON parent.id=tw.term_id
      WHERE (tw.term_id IN (SELECT value FROM json_each(json_extract((SELECT doc FROM snap),'$.scope.termIds')))
        OR parent.center_id IN (SELECT value FROM json_each(json_extract((SELECT doc FROM snap),'$.scope.centerIds'))))
        AND NOT EXISTS (SELECT 1 FROM json_each(json_extract((SELECT doc FROM snap),'$.data.termWeeks')) e WHERE json_extract(e.value,'$.id')=tw.id))`)
    .bind(evidence,token,fence.changeSetId,fence.attemptId,fence.planHash);
}
function applyStatement(db:D1Database,operation:NormalizedOperation,at:string,fence:ApplyFence):D1PreparedStatement{
  if(operation.resource==="operating_term"){
    if(operation.op==="update"){
      return db.prepare(`UPDATE terms SET display_name=?,updated_at=?,ai_apply_attempt_id=?
        WHERE id=? AND updated_at=? AND EXISTS (SELECT 1 FROM ai_change_sets WHERE ${fenceSql(fence)})`).bind(
        operation.data.displayName,nextTimestampValue(operation.data.expectedUpdatedAt,at),fence.attemptId,operation.recordId,operation.data.expectedUpdatedAt,...fenceArgs(fence));
    }
    return db.prepare(`INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at,ai_apply_attempt_id)
      SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ai_change_sets WHERE ${fenceSql(fence)})`).bind(
      operation.recordId,operation.data.centerId,operation.data.code,operation.data.displayName,
      operation.data.startDate,operation.data.endDate,at,at,fence.attemptId,...fenceArgs(fence));
  }
  if(operation.op==="update"){
    return db.prepare(`UPDATE term_weeks SET code=?,ordinal=?,start_date=?,end_date=?,rhythm_key=?,updated_at=?,ai_apply_attempt_id=?
      WHERE id=? AND updated_at=? AND EXISTS (SELECT 1 FROM ai_change_sets WHERE ${fenceSql(fence)})`).bind(
      operation.data.code,operation.data.ordinal,operation.data.startDate,operation.data.endDate,operation.data.rhythmKey,nextTimestampValue(operation.data.expectedUpdatedAt,at),fence.attemptId,
      operation.recordId,operation.data.expectedUpdatedAt,...fenceArgs(fence));
  }
  return db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at,ai_apply_attempt_id)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ai_change_sets WHERE ${fenceSql(fence)})`).bind(
    operation.recordId,operation.data.termId,operation.data.code,operation.data.ordinal,operation.data.startDate,
    operation.data.endDate,operation.data.rhythmKey,at,at,fence.attemptId,...fenceArgs(fence));
}
function finalizeAppliedStatement(db:D1Database,plan:NormalizedPlan,at:string,receipt:Record<string,unknown>,fence:ApplyFence):D1PreparedStatement{
  // D1 permits at most 100 bind parameters per statement. Encode the evidence
  // values in one JSON argument; json_each expands them inside SQLite.
  const evidenceRows=plan.operations.map(operation=>({
    table:operation.targetTable,op:operation.op,id:operation.recordId,
    expected:operation.data,attemptId:fence.attemptId,
  }));
  const evidence=` AND NOT EXISTS (
    SELECT 1 FROM json_each(?) AS evidence_row
    WHERE NOT (
      CASE WHEN json_extract(evidence_row.value,'$.table')='terms' THEN EXISTS (
        SELECT 1 FROM terms t WHERE t.id=json_extract(evidence_row.value,'$.id')
          AND t.ai_apply_attempt_id=json_extract(evidence_row.value,'$.attemptId')
          AND (CASE WHEN json_extract(evidence_row.value,'$.op')='update'
            THEN t.display_name=json_extract(evidence_row.value,'$.expected.displayName')
              AND t.updated_at<>json_extract(evidence_row.value,'$.expected.expectedUpdatedAt')
            ELSE t.center_id=json_extract(evidence_row.value,'$.expected.centerId')
              AND t.code=json_extract(evidence_row.value,'$.expected.code')
              AND t.display_name=json_extract(evidence_row.value,'$.expected.displayName')
              AND t.start_date=json_extract(evidence_row.value,'$.expected.startDate')
              AND t.end_date=json_extract(evidence_row.value,'$.expected.endDate') END)
      ) ELSE EXISTS (
        SELECT 1 FROM term_weeks w WHERE w.id=json_extract(evidence_row.value,'$.id')
          AND w.ai_apply_attempt_id=json_extract(evidence_row.value,'$.attemptId')
          AND w.code=json_extract(evidence_row.value,'$.expected.code')
          AND w.ordinal=json_extract(evidence_row.value,'$.expected.ordinal')
          AND w.start_date=json_extract(evidence_row.value,'$.expected.startDate')
          AND w.end_date=json_extract(evidence_row.value,'$.expected.endDate')
          AND w.rhythm_key=json_extract(evidence_row.value,'$.expected.rhythmKey')
          AND (json_extract(evidence_row.value,'$.op')='create'
            AND w.term_id=json_extract(evidence_row.value,'$.expected.termId')
            OR json_extract(evidence_row.value,'$.op')='update'
            AND w.updated_at<>json_extract(evidence_row.value,'$.expected.expectedUpdatedAt'))
      ) END
    )
  )`;
  return db.prepare(`UPDATE ai_change_sets SET status='APPLIED',applied_at=?,apply_receipt_json=?,reconcile_json=NULL,updated_at=?,version=version+1 WHERE ${fenceSql(fence)}${evidence}`).bind(at,JSON.stringify(receipt),at,...fenceArgs(fence),JSON.stringify(evidenceRows));
}
async function inspectAppliedRecords(db:D1Database,plan:NormalizedPlan,attemptId:string|null):Promise<{present:string[];missing:string[];mismatched:string[]}>{
  const present:string[]=[],missing:string[]=[],mismatched:string[]=[];
  for(const operation of plan.operations){
    if(operation.resource==="operating_term"){
      const row=await db.prepare(`SELECT center_id centerId,code,display_name displayName,start_date startDate,end_date endDate,updated_at updatedAt,ai_apply_attempt_id aiApplyAttemptId
        FROM terms WHERE id=?`).bind(operation.recordId).first<Record<string,unknown>>();
      if(!row){missing.push(operation.ref);continue;}
      if(operation.op==="update"){
        if(row.updatedAt===operation.data.expectedUpdatedAt){missing.push(operation.ref);continue;}
        if(row.displayName===operation.data.displayName&&attemptId&&row.aiApplyAttemptId===attemptId)present.push(operation.ref);
        else mismatched.push(operation.ref);
      }else if(row.centerId===operation.data.centerId&&row.code===operation.data.code&&row.displayName===operation.data.displayName
        &&row.startDate===operation.data.startDate&&row.endDate===operation.data.endDate&&createAttemptMatches(operation,row.aiApplyAttemptId,attemptId))present.push(operation.ref);
      else mismatched.push(operation.ref);
    }else{
      const row=await db.prepare(`SELECT term_id termId,code,ordinal,start_date startDate,end_date endDate,rhythm_key rhythmKey,updated_at updatedAt,ai_apply_attempt_id aiApplyAttemptId
        FROM term_weeks WHERE id=?`).bind(operation.recordId).first<Record<string,unknown>>();
      if(!row){missing.push(operation.ref);continue;}
      if(operation.op==="update"){
        if(row.updatedAt===operation.data.expectedUpdatedAt){missing.push(operation.ref);continue;}
        if(row.code===operation.data.code&&row.ordinal===operation.data.ordinal&&row.startDate===operation.data.startDate&&row.endDate===operation.data.endDate&&row.rhythmKey===operation.data.rhythmKey&&attemptId&&row.aiApplyAttemptId===attemptId)present.push(operation.ref);
        else mismatched.push(operation.ref);
      }else if(row.termId===operation.data.termId&&row.code===operation.data.code&&row.ordinal===operation.data.ordinal
        &&row.startDate===operation.data.startDate&&row.endDate===operation.data.endDate&&row.rhythmKey===operation.data.rhythmKey&&createAttemptMatches(operation,row.aiApplyAttemptId,attemptId))present.push(operation.ref);
      else mismatched.push(operation.ref);
    }
  }
  return{present,missing,mismatched};
}

function createAttemptMatches(operation:NormalizedOperation,rowAttemptId:unknown,attemptId:string|null):boolean{
  if(attemptId&&rowAttemptId===attemptId)return true;
  return operation.op==="create"&&!("capabilityId" in operation)&&rowAttemptId==null;
}

function mapSummary(row:Pick<ChangeSetRow,"id"|"source"|"purpose"|"schema_version"|"status"|"plan_hash"|"preview_json"|"submitted_at"|"updated_at"|"approved_at"|"rejected_at"|"applied_at"|"version">):AiDataChangeSetSummary{
  return{id:row.id,status:row.status,source:row.source,purpose:row.purpose,schemaVersion:row.schema_version,planHash:row.plan_hash,
    preview:parseObject(row.preview_json) as unknown as AiDataPreview,submittedAt:row.submitted_at,updatedAt:row.updated_at,
    approvedAt:row.approved_at,rejectedAt:row.rejected_at,appliedAt:row.applied_at,version:row.version};
}
function mapDetail(row:ChangeSetRow):AiDataChangeSetDetail{
  return{...mapSummary(row),idempotencyKey:row.idempotency_key,plan:parseObject(row.plan_json) as unknown as NormalizedPlan,
    validation:parseObject(row.validation_json),approvedByUserId:row.approved_by_user_id,rejectedByUserId:row.rejected_by_user_id,
    rejectionReason:row.rejection_reason,applyAttemptId:row.apply_attempt_id,applyStartedAt:row.apply_started_at,
    applyReceipt:row.apply_receipt_json?parseObject(row.apply_receipt_json):null,reconcile:row.reconcile_json?parseObject(row.reconcile_json):null};
}
function parseObject(value:string):Record<string,unknown>{const parsed=JSON.parse(value) as unknown;if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error("AI_CHANGE_SET_CORRUPT_JSON");return parsed as Record<string,unknown>;}
function exactKeys(data:Record<string,unknown>,allowed:string[],ref:string):void{
  const extras=Object.keys(data).filter(key=>!allowed.includes(key));
  if(extras.length)invalid(`Unexpected fields for ${ref}: ${extras.join(", ")}`);
  for(const key of allowed)if(!(key in data))invalid(`Missing ${key} for ${ref}`);
}
function isoDate(value:unknown,name:string):string{
  return validateIsoDate(stringValue(value,name),name);
}
function positiveInteger(value:unknown,name:string):number{if(typeof value!=="number"||!Number.isInteger(value)||value<1)invalid(`${name} must be a positive integer`);return value;}
function stringValue(value:unknown,name:string):string{if(typeof value!=="string")invalid(`${name} must be a string`);return value;}
function boundedText(value:unknown,name:string,max:number):string{const text=stringValue(value,name).trim();if(!text||text.length>max)invalid(`${name} must contain 1-${max} characters`);return text;}
function rangesOverlap(aStart:string,aEnd:string,bStart:string,bEnd:string):boolean{return !(aEnd<bStart||aStart>bEnd);}
function operationTimeSeed(index:number):number{return Date.now()+index;}
function nextTimestampValue(previous:string,candidate:string):string{if(candidate>previous)return candidate;const ms=Date.parse(previous);return Number.isFinite(ms)?new Date(ms+1).toISOString():candidate;}
async function sha256(value:string):Promise<string>{const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");}
function stableJson(value:unknown):string{return JSON.stringify(stableValue(value));}
function stableValue(value:unknown):unknown{
  if(Array.isArray(value))return value.map(stableValue);
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,stableValue(item)]));
  return value;
}
function hasCause(cause:unknown,fragment:string):boolean{return cause instanceof Error&&cause.message.includes(fragment);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string,cause?:unknown):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409,cause});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function unavailable(message:string,cause:unknown):never{throw new DomainError({code:ErrorCode.DatabaseUnavailable,message,category:"infrastructure",httpStatus:503,retryable:true,cause});}
