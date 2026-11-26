import type {RequestContext} from "../../../app/request-context";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {createCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {validateCapacity,validateTopology,type DeliveryStatus,type DeliveryTopology,type LearningSpaceId,type RunningClass,type RunningClassId} from "../domain/topology";
import {mapDeliveryConfigurationError} from "./delivery-configuration-support";
import {conditionalDeliveryAudit,deliveryAudit,deliveryNotFound,deliveryStale} from "./delivery-support";

interface ClassRow{id:string;center_id:string;path_program_id:string;learning_space_id:string;operational_name:string;weekday_iso:number;window_starts_local:string;window_ends_local:string;delivery_topology:DeliveryTopology;default_participation_minutes:number|null;optimal_concurrent_capacity:number;hard_concurrent_capacity:number|null;status:DeliveryStatus;version:number}
export interface RunningClassInput{centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">;learningSpaceId:LearningSpaceId;operationalName:string;weekdayIso:number;windowStartsLocal:string;windowEndsLocal:string;deliveryTopology:DeliveryTopology;defaultParticipationMinutes?:number|null;optimalConcurrentCapacity:number;hardConcurrentCapacity?:number|null;status?:DeliveryStatus}

const INLINE_FIELDS=["operationalName","weekdayIso","windowStartsLocal","windowEndsLocal","optimalConcurrentCapacity","hardConcurrentCapacity","defaultParticipationMinutes","status","pathProgramId","learningSpaceId"] as const;
export type RunningClassInlineUpdate=Partial<Pick<RunningClass,typeof INLINE_FIELDS[number]>>&{expectedVersion:number};
const CREATE_SCOPE="delivery.running_class.create";
export interface RunningClassCreateReplay{idempotencyKeyHash:string;requestFingerprint:string}
function createActor(context:RequestContext,replay:RunningClassCreateReplay,input:RunningClassInput):string{
  if(!/^[0-9a-f]{64}$/.test(replay.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(replay.requestFingerprint)||input.status!=="INACTIVE")invalid();
  const actor=context.actor;
  if(actor?.actorType!=="user"||actor.support||!actor.subject)throw new DomainError({code:ErrorCode.InvalidInput,message:"Running Class create requires an authenticated direct actor",category:"validation",httpStatus:400});
  return JSON.stringify([actor.actorId,actor.subject]);
}

export class RunningClassService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  // PAP-1042: the BO create contract opts into a durable, actor-bound receipt.
  // Existing internal callers retain their current behavior until explicitly migrated.
  async create(context:RequestContext,input:RunningClassInput,replay?:RunningClassCreateReplay):Promise<RunningClass>{
    const value=normalize(input);
    const actor=replay?createActor(context,replay,input):null;
    if(replay&&actor){const prior=await this.createReplay(replay,actor,value);if(prior)return prior;}
    const id=createCanonicalId<"running_class">(this.clock().valueOf()),at=this.clock().toISOString();
    const result:RunningClass={id,...value,version:1};
    const event=deliveryAudit(context,"delivery.running_class_created","running_class",id,{centerId:value.centerId,pathProgramId:value.pathProgramId,topology:value.deliveryTopology},at);
    const guard=replay?"EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active') AND EXISTS(SELECT 1 FROM path_programs WHERE id=? AND status='ACTIVE') AND EXISTS(SELECT 1 FROM learning_spaces WHERE id=? AND center_id=? AND status='ACTIVE')":"(?<>'ACTIVE' OR EXISTS(SELECT 1 FROM learning_spaces WHERE id=? AND status='ACTIVE'))";
    const bindings=replay?[value.centerId,value.pathProgramId,value.learningSpaceId,value.centerId]:[value.status,value.learningSpaceId];
    const statements=[
      this.db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,? WHERE ${guard}`).bind(id,value.centerId,value.pathProgramId,value.learningSpaceId,value.operationalName,value.weekdayIso,value.windowStartsLocal,value.windowEndsLocal,value.deliveryTopology,value.defaultParticipationMinutes,value.optimalConcurrentCapacity,value.hardConcurrentCapacity,value.status,at,at,...bindings),
      this.db.prepare("SELECT changes() affected"),
      conditionalDeliveryAudit(this.db,event,"changes()=1",[]),
    ];
    if(replay&&actor)statements.push(this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1 AND EXISTS(SELECT 1 FROM audit_events WHERE id=? AND subject_id=?)").bind(createCanonicalId<"command_receipt">(),CREATE_SCOPE,replay.idempotencyKeyHash,replay.requestFingerprint,id,JSON.stringify({actor,result}),at,event.id,id));
    let changed=0;
    try{
      const results=await new D1AtomicWriter(this.db).commit(statements);
      changed=Number((results[1]?.results[0] as {affected?:number}|undefined)?.affected??0);
    }catch(error){
      if(replay&&actor){const prior=await this.createReplay(replay,actor,value);if(prior)return prior;}
      mapDeliveryConfigurationError(error);
    }
    if(replay&&actor){
      const prior=await this.createReplay(replay,actor,value);
      if(prior)return prior;
      throw new DomainError({code:ErrorCode.Conflict,message:"Running Class requires an active Center, Path and same-Center active Learning Space",category:"conflict",httpStatus:409});
    }
    if(changed!==1)inactiveLearningSpace();
    return result;
  }
  private async createReplay(replay:RunningClassCreateReplay,actor:string,value:Omit<RunningClass,"id"|"version">):Promise<RunningClass|null>{
    const row=await this.db.prepare("SELECT request_fingerprint,subject_id,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(CREATE_SCOPE,replay.idempotencyKeyHash).first<{request_fingerprint:string;subject_id:string;result_json:string}>();
    if(!row)return null;
    const stored=JSON.parse(row.result_json) as {actor:string;result:RunningClass};
    const {id,version,...storedValue}=stored.result;
    if(row.request_fingerprint!==replay.requestFingerprint||stored.actor!==actor||id!==row.subject_id||version!==1||JSON.stringify(storedValue)!==JSON.stringify(value)){
      throw new DomainError({code:ErrorCode.Conflict,message:"Running Class create attempt conflicts with an existing receipt",category:"conflict",httpStatus:409});
    }
    return stored.result;
  }
  async get(id:RunningClassId):Promise<RunningClass|null>{const row=await this.db.prepare(`SELECT * FROM running_classes WHERE id=?`).bind(id).first<ClassRow>();return row?map(row):null;}
  async updateInline(context:RequestContext,id:RunningClassId,input:RunningClassInlineUpdate):Promise<RunningClass>{
    const keys=Object.keys(input);
    if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||keys.length<2||keys.some(key=>key!=="expectedVersion"&&!INLINE_FIELDS.some(field=>field===key)))invalid();
    if(context.actor?.actorType!=="user"||context.actor.support||!context.actor.subject)invalid();
    const current=await this.get(id);
    if(!current)deliveryNotFound("Running Class");
    if(current.version!==input.expectedVersion)deliveryStale("Running Class");
    const merged={...current,...input,centerId:current.centerId,deliveryTopology:current.deliveryTopology};
    const value=normalize(merged);
    if(!["ACTIVE","INACTIVE","ARCHIVED"].includes(value.status))invalid();
    if(INLINE_FIELDS.every(field=>value[field]===current[field]))invalid();
    return this.update(context,id,merged,true);
  }

  async update(context:RequestContext,id:RunningClassId,input:RunningClassInput&{expectedVersion:number},inline=false):Promise<RunningClass>{
    const current=await this.get(id);
    if(!current)deliveryNotFound("Running Class");
    if(current.version!==input.expectedVersion)deliveryStale("Running Class");
    const value=normalize(input),at=this.clock().toISOString();
    if(inline&&(current.centerId!==value.centerId||current.deliveryTopology!==value.deliveryTopology||current.status==="ARCHIVED"))deliveryStale("Running Class");
    const event=deliveryAudit(context,"delivery.running_class_updated","running_class",id,inline?{centerId:value.centerId,beforeCenterId:current.centerId,beforeVersion:current.version,afterVersion:current.version+1,before:Object.fromEntries(INLINE_FIELDS.map(field=>[field,current[field]])),after:Object.fromEntries(INLINE_FIELDS.map(field=>[field,value[field]])),effectiveAt:at,scope:"RECURRING_INTENT_ONLY"}:{centerId:value.centerId,beforeCenterId:current.centerId,beforeVersion:current.version,topology:value.deliveryTopology,status:value.status},at);
    const guard=inline?"EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active') AND EXISTS(SELECT 1 FROM path_programs WHERE id=? AND status='ACTIVE') AND EXISTS(SELECT 1 FROM learning_spaces WHERE id=? AND center_id=? AND status='ACTIVE')":"(?<>'ACTIVE' OR EXISTS(SELECT 1 FROM learning_spaces WHERE id=? AND status='ACTIVE'))";
    const bindings=inline?[value.centerId,value.pathProgramId,value.learningSpaceId,value.centerId]:[value.status,value.learningSpaceId];
    let changed=0;
    try{
      const results=await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE running_classes SET center_id=?,path_program_id=?,learning_space_id=?,operational_name=?,weekday_iso=?,window_starts_local=?,window_ends_local=?,delivery_topology=?,default_participation_minutes=?,optimal_concurrent_capacity=?,hard_concurrent_capacity=?,status=?,version=version+1,updated_at=? WHERE id=? AND version=? AND ${guard}`).bind(value.centerId,value.pathProgramId,value.learningSpaceId,value.operationalName,value.weekdayIso,value.windowStartsLocal,value.windowEndsLocal,value.deliveryTopology,value.defaultParticipationMinutes,value.optimalConcurrentCapacity,value.hardConcurrentCapacity,value.status,at,id,input.expectedVersion,...bindings),
        this.db.prepare("SELECT changes() affected"),
        conditionalDeliveryAudit(this.db,event,"changes()=1",[]),
      ]);
      changed=Number((results[1]?.results[0] as {affected?:number}|undefined)?.affected??0);
    }catch(error){mapDeliveryConfigurationError(error);}
    if(changed!==1)deliveryStale("Running Class");
    if(inline)return{id,...value,version:current.version+1};
    const updated=await this.get(id);
    if(!updated||updated.version!==input.expectedVersion+1||updated.status!==value.status)deliveryStale("Running Class");
    return updated;
  }

  async transitionStatus(context:RequestContext,id:RunningClassId,input:{status:Exclude<DeliveryStatus,"ACTIVE">;expectedVersion:number}):Promise<RunningClass>{
    const current=await this.get(id);if(!current)deliveryNotFound("Running Class");if(current.version!==input.expectedVersion)deliveryStale("Running Class");
    if(current.status===input.status)return current;
    return this.update(context,id,{centerId:current.centerId,pathProgramId:current.pathProgramId,learningSpaceId:current.learningSpaceId,operationalName:current.operationalName,weekdayIso:current.weekdayIso,windowStartsLocal:current.windowStartsLocal,windowEndsLocal:current.windowEndsLocal,deliveryTopology:current.deliveryTopology,defaultParticipationMinutes:current.defaultParticipationMinutes,optimalConcurrentCapacity:current.optimalConcurrentCapacity,hardConcurrentCapacity:current.hardConcurrentCapacity,status:input.status,expectedVersion:input.expectedVersion});
  }
}
function normalize(input:RunningClassInput):Omit<RunningClass,"id"|"version">{const operationalName=input.operationalName.trim(),hard=input.hardConcurrentCapacity??null,defaultMinutes=input.defaultParticipationMinutes??null;if(operationalName.length===0||operationalName.length>200||!Number.isInteger(input.weekdayIso)||input.weekdayIso<1||input.weekdayIso>7)invalid();validateTopology(input.deliveryTopology,input.windowStartsLocal,input.windowEndsLocal,defaultMinutes);validateCapacity(input.optimalConcurrentCapacity,hard);return{centerId:input.centerId,pathProgramId:input.pathProgramId,learningSpaceId:input.learningSpaceId,operationalName,weekdayIso:input.weekdayIso,windowStartsLocal:input.windowStartsLocal,windowEndsLocal:input.windowEndsLocal,deliveryTopology:input.deliveryTopology,defaultParticipationMinutes:defaultMinutes,optimalConcurrentCapacity:input.optimalConcurrentCapacity,hardConcurrentCapacity:hard,status:input.status??"ACTIVE"};}
function map(row:ClassRow):RunningClass{return{id:parseCanonicalId<"running_class">(row.id),centerId:parseCanonicalId<"center">(row.center_id),pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),learningSpaceId:parseCanonicalId<"learning_space">(row.learning_space_id),operationalName:row.operational_name,weekdayIso:row.weekday_iso,windowStartsLocal:row.window_starts_local,windowEndsLocal:row.window_ends_local,deliveryTopology:row.delivery_topology,defaultParticipationMinutes:row.default_participation_minutes,optimalConcurrentCapacity:row.optimal_concurrent_capacity,hardConcurrentCapacity:row.hard_concurrent_capacity,status:row.status,version:row.version};}
function inactiveLearningSpace():never{throw new DomainError({code:ErrorCode.Conflict,message:"Learning Space is neutralized and cannot accept new active Running Class operations",category:"conflict",httpStatus:409});}
function invalid():never{throw new DomainError({code:ErrorCode.DeliveryRunningClassInvalidSchedule,message:"Running Class schedule is invalid",category:"validation",httpStatus:400});}
