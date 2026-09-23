import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { parseRhythmKey, validateIsoDate } from "../../operating-cycle/domain/operating-cycle";

export type AiDataChangeSetStatus = "PENDING_APPROVAL"|"APPLYING"|"APPLIED"|"REJECTED"|"OUTCOME_UNKNOWN";
export type AiDataResource = "operating_term"|"operating_term_week";

export interface AiDataProposalOperation {
  ref: string;
  resource: AiDataResource;
  op: "create";
  data: Record<string, unknown>;
}
export interface AiDataProposalInput {
  purpose: string;
  idempotencyKey: string;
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
  destinationTables: Array<{ table: string; creates: number }>;
}
interface NormalizedPlan { schemaVersion:"v1"; operations: NormalizedOperation[] }
type NormalizedOperation = NormalizedTermOperation|NormalizedTermWeekOperation;
interface NormalizedBase { ref:string; op:"create"; targetTable:"terms"|"term_weeks"; recordId:string }
interface NormalizedTermOperation extends NormalizedBase {
  resource:"operating_term"; targetTable:"terms";
  data:{centerId:string;code:string;displayName:string;startDate:string;endDate:string};
}
interface NormalizedTermWeekOperation extends NormalizedBase {
  resource:"operating_term_week"; targetTable:"term_weeks";
  data:{termId:string;code:string;ordinal:number;startDate:string;endDate:string;rhythmKey:string};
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

    const plan=normalizePlan(request.operations);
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
    return row?mapDetail(row):null;
  }

  async approveAndApply(id:string,expectedPlanHash:string,actorUserId:CanonicalId<"access_user">):Promise<AiDataChangeSetDetail>{
    const current=await this.require(id);
    if(current.status==="APPLIED")return current;
    if(current.status!=="PENDING_APPROVAL") conflict(`AI change set is not awaiting approval (status=${current.status})`);
    if(!/^[0-9a-f]{64}$/.test(expectedPlanHash)||current.planHash!==expectedPlanHash) conflict("AI change-set plan changed; review the current plan before approval");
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
      operationCount:current.plan.operations.length,records:current.plan.operations.map(op=>({ref:op.ref,resource:op.resource,targetTable:op.targetTable,recordId:op.recordId}))};
    try{
      const fence={changeSetId:current.id,attemptId,planHash:expectedPlanHash};
      const statements=[...current.plan.operations]
        .sort((a,b)=>(a.resource==="operating_term"?0:1)-(b.resource==="operating_term"?0:1))
        .map(op=>applyStatement(this.db,op,at,fence));
      statements.push(this.db.prepare(`UPDATE ai_change_sets SET status='APPLIED',applied_at=?,apply_receipt_json=?,updated_at=?,version=version+1
        WHERE id=? AND status='APPLYING' AND apply_attempt_id=? AND plan_hash=?`)
        .bind(at,JSON.stringify(receipt),at,current.id,attemptId,expectedPlanHash));
      const results=await this.db.batch(statements);
      const final=results[results.length-1];
      if(final?.meta.changes!==1)return this.reconcileInternal(current.id,actorUserId,"POST_BATCH_CAS_MISS");
      return this.require(current.id);
    }catch(cause){
      const reconciled=await this.reconcileInternal(current.id,actorUserId,"APPLY_EXCEPTION");
      if(reconciled.status==="APPLIED")return reconciled;
      if(reconciled.status==="PENDING_APPROVAL") conflict("Apply attempt produced no target rows; proposal returned to approval without automatic retry",cause);
      conflict("Apply outcome is uncertain and requires Founder reconciliation before any retry",cause);
    }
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

  async reconcile(id:string,actorUserId:CanonicalId<"access_user">):Promise<AiDataChangeSetDetail>{
    return this.reconcileInternal(parseCanonicalId<"ai_change_set">(id),actorUserId,"FOUNDER_RECONCILE");
  }
  private async reconcileInternal(id:string,actorUserId:CanonicalId<"access_user">,reason:string):Promise<AiDataChangeSetDetail>{
    const current=await this.require(id);
    if(current.status==="APPLIED")return current;
    if(current.status!=="APPLYING"&&current.status!=="OUTCOME_UNKNOWN") conflict("Only an in-flight or uncertain AI change set can be reconciled");
    const inspection=await inspectAppliedRecords(this.db,current.plan);
    const at=this.clock().toISOString();
    if(inspection.mismatched.length===0&&inspection.present.length===current.plan.operations.length){
      const receipt=current.applyReceipt??{
        attemptId:current.applyAttemptId,planHash:current.planHash,appliedByUserId:current.approvedByUserId,
        appliedAt:at,operationCount:current.plan.operations.length,
        records:current.plan.operations.map(op=>({ref:op.ref,resource:op.resource,targetTable:op.targetTable,recordId:op.recordId})),
        reconciled:true,
      };
      await this.db.prepare(`UPDATE ai_change_sets SET status='APPLIED',applied_at=COALESCE(applied_at,?),
        apply_receipt_json=?,reconcile_json=?,updated_at=?,version=version+1
        WHERE id=? AND status IN ('APPLYING','OUTCOME_UNKNOWN')`)
        .bind(at,JSON.stringify(receipt),JSON.stringify({reason,outcome:"ALL_EXPECTED_ROWS_PRESENT",inspectedAt:at,actorUserId}),at,current.id).run();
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
    const proposedTerms=new Map<string,NormalizedTermOperation>();
    for(const op of plan.operations)if(op.resource==="operating_term")proposedTerms.set(op.recordId,op);
    const seenTermKeys=new Set<string>(),seenWeekOrdinals=new Set<string>(),seenWeekCodes=new Set<string>();
    const proposedWeeks=new Map<string,NormalizedTermWeekOperation[]>();
    for(const op of plan.operations){
      if(op.resource==="operating_term"){
        const center=await this.db.prepare("SELECT 1 present FROM centers WHERE id=?").bind(op.data.centerId).first<{present:number}>();
        if(!center) invalid(`Center not found for ${op.ref}`);
        const key=`${op.data.centerId}::${op.data.code}`;
        if(seenTermKeys.has(key)) invalid(`Duplicate proposed Term code for ${op.ref}`);
        seenTermKeys.add(key);
        const existing=await this.db.prepare("SELECT 1 present FROM terms WHERE center_id=? AND code=? LIMIT 1").bind(op.data.centerId,op.data.code).first();
        if(existing) conflict(`Term code already exists for ${op.ref}`);
      }else{
        const term=proposedTerms.get(op.data.termId);
        let bounds:{startDate:string;endDate:string}|null=term?{startDate:term.data.startDate,endDate:term.data.endDate}:null;
        if(!bounds){
          const row=await this.db.prepare("SELECT start_date startDate,end_date endDate FROM terms WHERE id=?").bind(op.data.termId)
            .first<{startDate:string;endDate:string}>();
          if(!row)invalid(`Term not found for ${op.ref}`);
          bounds=row;
        }
        if(op.data.startDate<bounds.startDate||op.data.endDate>bounds.endDate)invalid(`TermWeek dates fall outside Term for ${op.ref}`);
        const ordinalKey=`${op.data.termId}::ordinal::${op.data.ordinal}`,codeKey=`${op.data.termId}::code::${op.data.code}`;
        if(seenWeekOrdinals.has(ordinalKey)||seenWeekCodes.has(codeKey))invalid(`Duplicate proposed TermWeek ordinal or code for ${op.ref}`);
        seenWeekOrdinals.add(ordinalKey);seenWeekCodes.add(codeKey);
        const siblings=proposedWeeks.get(op.data.termId)??[];
        if(siblings.some(other=>rangesOverlap(op.data.startDate,op.data.endDate,other.data.startDate,other.data.endDate)))invalid(`Proposed TermWeeks overlap for ${op.ref}`);
        siblings.push(op);proposedWeeks.set(op.data.termId,siblings);
        if(!term){
          const existing=await this.db.prepare(`SELECT 1 present FROM term_weeks WHERE term_id=?
            AND (ordinal=? OR code=? OR NOT (? < start_date OR ? > end_date)) LIMIT 1`)
            .bind(op.data.termId,op.data.ordinal,op.data.code,op.data.endDate,op.data.startDate).first();
          if(existing)conflict(`TermWeek conflicts with current data for ${op.ref}`);
        }
      }
    }
    return {valid:true,validatedAt:this.clock().toISOString(),operationCount:plan.operations.length,
      allowedOperations:["create"],destinationTables:previewPlan(plan).destinationTables};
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
  if(!Array.isArray(input.operations)||input.operations.length<1||input.operations.length>100)invalid("operations must contain 1-100 create operations");
  return{purpose,idempotencyKey,operations:input.operations.map((operation,index)=>proposalOperation(operation,index))};
}
function proposalOperation(operation:AiDataProposalOperation,index:number):AiDataProposalOperation{
  if(!operation||typeof operation!=="object")invalid(`Operation ${index+1} is invalid`);
  const ref=boundedText(operation.ref,`operations[${index}].ref`,80);
  if(!/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(ref))invalid(`Operation ref is invalid for ${ref}`);
  if(operation.op!=="create")invalid("AI Data v1 is create-only");
  if(operation.resource!=="operating_term"&&operation.resource!=="operating_term_week")invalid(`Unsupported AI Data resource: ${String(operation.resource)}`);
  if(!operation.data||typeof operation.data!=="object"||Array.isArray(operation.data))invalid(`Operation data is invalid for ${ref}`);
  return{ref,resource:operation.resource,op:"create",data:{...operation.data}};
}

function normalizePlan(operations:AiDataProposalOperation[]):NormalizedPlan{
  const refs=new Map<string,{resource:AiDataResource;recordId:string}>();
  for(const operation of operations){
    if(refs.has(operation.ref))invalid(`Duplicate operation ref: ${operation.ref}`);
    refs.set(operation.ref,{resource:operation.resource,recordId:createCanonicalId(operationTimeSeed(refs.size))});
  }
  const normalized=operations.map(operation=>{
    const identity=refs.get(operation.ref)!;
    if(operation.resource==="operating_term"){
      exactKeys(operation.data,["centerId","code","displayName","startDate","endDate"],operation.ref);
      return{
        ref:operation.ref,resource:"operating_term" as const,op:"create" as const,targetTable:"terms" as const,recordId:identity.recordId,
        data:{
          centerId:parseCanonicalId<"center">(stringValue(operation.data.centerId,`${operation.ref}.centerId`)),
          code:boundedText(operation.data.code,`${operation.ref}.code`,96),
          displayName:boundedText(operation.data.displayName,`${operation.ref}.displayName`,160),
          startDate:isoDate(operation.data.startDate,`${operation.ref}.startDate`),
          endDate:isoDate(operation.data.endDate,`${operation.ref}.endDate`),
        },
      };
    }
    exactKeys(operation.data,["termId","code","ordinal","startDate","endDate","rhythmKey"],operation.ref);
    const rawTerm=stringValue(operation.data.termId,`${operation.ref}.termId`);
    const local=rawTerm.startsWith("$")?refs.get(rawTerm.slice(1)):null;
    if(rawTerm.startsWith("$")&&(!local||local.resource!=="operating_term"))invalid(`Unknown or incompatible Term ref: ${rawTerm}`);
    return{
      ref:operation.ref,resource:"operating_term_week" as const,op:"create" as const,targetTable:"term_weeks" as const,recordId:identity.recordId,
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
  for(const operation of normalized)if(operation.data.startDate>operation.data.endDate)invalid(`Invalid date range for ${operation.ref}`);
  return{schemaVersion:"v1",operations:normalized};
}

function previewPlan(plan:NormalizedPlan):AiDataPreview{
  const counts=new Map<string,number>();
  for(const operation of plan.operations)counts.set(operation.targetTable,(counts.get(operation.targetTable)??0)+1);
  return{operationCount:plan.operations.length,destructiveOperationCount:0,
    destinationTables:[...counts.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([table,creates])=>({table,creates}))};
}
function applyStatement(db:D1Database,operation:NormalizedOperation,at:string,
  fence:{changeSetId:string;attemptId:string;planHash:string}):D1PreparedStatement{
  if(operation.resource==="operating_term"){
    return db.prepare(`INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ai_change_sets
        WHERE id=? AND status='APPLYING' AND apply_attempt_id=? AND plan_hash=?)`).bind(
      operation.recordId,operation.data.centerId,operation.data.code,operation.data.displayName,
      operation.data.startDate,operation.data.endDate,at,at,fence.changeSetId,fence.attemptId,fence.planHash);
  }
  return db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at)
    SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ai_change_sets
      WHERE id=? AND status='APPLYING' AND apply_attempt_id=? AND plan_hash=?)`).bind(
    operation.recordId,operation.data.termId,operation.data.code,operation.data.ordinal,operation.data.startDate,
    operation.data.endDate,operation.data.rhythmKey,at,at,fence.changeSetId,fence.attemptId,fence.planHash);
}
async function inspectAppliedRecords(db:D1Database,plan:NormalizedPlan):Promise<{present:string[];missing:string[];mismatched:string[]}>{
  const present:string[]=[],missing:string[]=[],mismatched:string[]=[];
  for(const operation of plan.operations){
    if(operation.resource==="operating_term"){
      const row=await db.prepare(`SELECT center_id centerId,code,display_name displayName,start_date startDate,end_date endDate
        FROM terms WHERE id=?`).bind(operation.recordId).first<Record<string,unknown>>();
      if(!row){missing.push(operation.ref);continue;}
      if(row.centerId===operation.data.centerId&&row.code===operation.data.code&&row.displayName===operation.data.displayName
        &&row.startDate===operation.data.startDate&&row.endDate===operation.data.endDate)present.push(operation.ref);
      else mismatched.push(operation.ref);
    }else{
      const row=await db.prepare(`SELECT term_id termId,code,ordinal,start_date startDate,end_date endDate,rhythm_key rhythmKey
        FROM term_weeks WHERE id=?`).bind(operation.recordId).first<Record<string,unknown>>();
      if(!row){missing.push(operation.ref);continue;}
      if(row.termId===operation.data.termId&&row.code===operation.data.code&&row.ordinal===operation.data.ordinal
        &&row.startDate===operation.data.startDate&&row.endDate===operation.data.endDate&&row.rhythmKey===operation.data.rhythmKey)present.push(operation.ref);
      else mismatched.push(operation.ref);
    }
  }
  return{present,missing,mismatched};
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
