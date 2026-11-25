import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {createCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {validateCapacity,type DeliveryStatus,type LearningSpace,type LearningSpaceId} from "../domain/topology";
import {mapDeliveryConfigurationError} from "./delivery-configuration-support";
import {learningSpaceReferenceCountSql,learningSpaceTvReferenceCountSql} from "./learning-space-references";
import {readSpaceReceipt,spaceReceiptStatements,type LearningSpaceReplay} from "./learning-space-command-receipt";
import {conditionalDeliveryAudit,deliveryAudit,deliveryNotFound,deliveryStale} from "./delivery-support";

interface SpaceRow{id:string;center_id:string;code:string;display_name:string;optimal_concurrent_capacity:number;hard_concurrent_capacity:number|null;status:DeliveryStatus;version:number}
export interface LearningSpaceInput{centerId:CanonicalId<"center">;code:string;displayName:string;optimalConcurrentCapacity:number;hardConcurrentCapacity?:number|null;status?:DeliveryStatus}
export class LearningSpaceService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async create(context:RequestContext,input:LearningSpaceInput,replay?:LearningSpaceReplay):Promise<LearningSpace>{
    const value=normalize(input);
    if(replay&&replay.centerId!==value.centerId)invalid();
    const prior=await readSpaceReceipt(this.db,context,replay,"create");if(prior)return prior;
    const id=createCanonicalId<"learning_space">(this.clock().valueOf()),at=this.clock().toISOString(),result:LearningSpace={id,...value,version:1};
    try{
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?)`).bind(id,value.centerId,value.code,value.displayName,value.optimalConcurrentCapacity,value.hardConcurrentCapacity,value.status,at,at),
        new AuditRepository(this.db).prepareAppend(deliveryAudit(context,"delivery.learning_space_created","learning_space",id,{centerId:value.centerId},at)),
        ...spaceReceiptStatements(this.db,context,replay,"create",result,at),
      ]);return result;
    }catch(error){
      const concurrent=await readSpaceReceipt(this.db,context,replay,"create");if(concurrent)return concurrent;
      mapDeliveryConfigurationError(error);
    }
  }
  async get(id:LearningSpaceId):Promise<LearningSpace|null>{const row=await this.db.prepare(`SELECT * FROM learning_spaces WHERE id=?`).bind(id).first<SpaceRow>();return row?map(row):null;}
  async update(context:RequestContext,id:LearningSpaceId,input:LearningSpaceInput&{expectedVersion:number},replay?:LearningSpaceReplay):Promise<LearningSpace>{
    const prior=await readSpaceReceipt(this.db,context,replay,"update");if(prior)return prior;
    const current=await this.get(id);
    if(!current||current.version!==input.expectedVersion){
      const concurrent=await readSpaceReceipt(this.db,context,replay,"update");if(concurrent)return concurrent;
      if(!current)deliveryNotFound("Learning Space");deliveryStale("Learning Space");
    }
    const value=normalize(input);
    if(replay&&(replay.centerId!==current.centerId||value.centerId!==current.centerId))invalid();
    const at=this.clock().toISOString(),event=deliveryAudit(context,"delivery.learning_space_updated","learning_space",id,{beforeVersion:current.version,status:value.status},at);
    const result:LearningSpace={id,...value,version:input.expectedVersion+1};
    let changed=0;
    try{
      const results=await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE learning_spaces AS s SET center_id=?,code=?,display_name=?,optimal_concurrent_capacity=?,hard_concurrent_capacity=?,status=?,version=version+1,updated_at=? WHERE id=? AND version=? AND (?='ACTIVE' OR NOT EXISTS(SELECT 1 FROM running_classes WHERE learning_space_id=? AND status='ACTIVE')) AND (?=0 OR s.code=? OR ${learningSpaceTvReferenceCountSql}=0)`).bind(value.centerId,value.code,value.displayName,value.optimalConcurrentCapacity,value.hardConcurrentCapacity,value.status,at,id,input.expectedVersion,value.status,id,replay?1:0,value.code),
        conditionalDeliveryAudit(this.db,event,"changes()=1",[]),
        ...spaceReceiptStatements(this.db,context,replay,"update",result,at),
      ]);changed=Number(results[0]?.meta.changes??0);
    }catch(error){
      const concurrent=await readSpaceReceipt(this.db,context,replay,"update");if(concurrent)return concurrent;
      mapDeliveryConfigurationError(error);
    }
    if(changed!==1){
      const concurrent=await readSpaceReceipt(this.db,context,replay,"update");if(concurrent)return concurrent;
      if(replay&&current.code!==value.code){
        const blocked=await this.db.prepare(`SELECT 1 present FROM learning_spaces s WHERE s.id=? AND s.version=? AND ${learningSpaceTvReferenceCountSql}>0`).bind(id,input.expectedVersion).first();
        if(blocked)throw new DomainError({code:ErrorCode.Conflict,message:"DELIVERY_LEARNING_SPACE_CODE_REFERENCED",category:"conflict",httpStatus:409});
      }
      deliveryStale("Learning Space");
    }
    if(replay)return result;
    const updated=await this.get(id);if(!updated||updated.version!==input.expectedVersion+1||updated.status!==value.status)deliveryStale("Learning Space");return updated;
  }

  /** HO-only caller must authorize the real Founder and current Center before invocation. */
  async deleteUnused(context:RequestContext,id:LearningSpaceId,expectedVersion:number,replay?:LearningSpaceReplay):Promise<{id:LearningSpaceId;deleted:true}>{
    if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)invalid();
    const prior=await readSpaceReceipt(this.db,context,replay,"delete");if(prior)return prior;
    const current=await this.get(id);
    if(!current||current.version!==expectedVersion){
      const concurrent=await readSpaceReceipt(this.db,context,replay,"delete");if(concurrent)return concurrent;
      if(!current)deliveryNotFound("Learning Space");deliveryStale("Learning Space");
    }
    if(replay&&replay.centerId!==current.centerId)invalid();
    const at=this.clock().toISOString(),event=deliveryAudit(context,"delivery.learning_space_deleted","learning_space",id,{centerId:current.centerId,code:current.code,beforeVersion:expectedVersion},at);
    const result={id,deleted:true as const};
    let changed:number;
    try{
      const results=await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`DELETE FROM learning_spaces AS s WHERE s.id=? AND s.version=? AND ${learningSpaceReferenceCountSql}=0`).bind(id,expectedVersion),
        conditionalDeliveryAudit(this.db,event,"changes()=1",[]),
        ...spaceReceiptStatements(this.db,context,replay,"delete",result,at),
      ]);
      changed=Number(results[0]?.meta.changes??0);
    }catch(error){
      const concurrent=await readSpaceReceipt(this.db,context,replay,"delete");if(concurrent)return concurrent;
      if(String(error).includes("FOREIGN KEY"))throw new DomainError({code:ErrorCode.Conflict,message:"DELIVERY_LEARNING_SPACE_REFERENCED",category:"conflict",httpStatus:409,cause:error});
      mapDeliveryConfigurationError(error);
    }
    if(changed!==1){
      const concurrent=await readSpaceReceipt(this.db,context,replay,"delete");if(concurrent)return concurrent;
      const latest=await this.get(id);if(!latest||latest.version!==expectedVersion)deliveryStale("Learning Space");
      throw new DomainError({code:ErrorCode.Conflict,message:"DELIVERY_LEARNING_SPACE_REFERENCED",category:"conflict",httpStatus:409});
    }
    return result;
  }
  async transitionStatus(context:RequestContext,id:LearningSpaceId,input:{status:Exclude<DeliveryStatus,"ACTIVE">;expectedVersion:number}):Promise<LearningSpace>{
    const current=await this.get(id);if(!current)deliveryNotFound("Learning Space");if(current.version!==input.expectedVersion)deliveryStale("Learning Space");
    if(current.status===input.status)return current;
    const activeClass=await this.db.prepare("SELECT id FROM running_classes WHERE learning_space_id=? AND status='ACTIVE' LIMIT 1").bind(id).first<{id:string}>();
    if(activeClass)throw new DomainError({code:ErrorCode.Conflict,message:"DELIVERY_LEARNING_SPACE_IN_USE: deactivate or archive active Running Classes first",category:"conflict",httpStatus:409});
    return this.update(context,id,{centerId:current.centerId,code:current.code,displayName:current.displayName,optimalConcurrentCapacity:current.optimalConcurrentCapacity,hardConcurrentCapacity:current.hardConcurrentCapacity,status:input.status,expectedVersion:input.expectedVersion});
  }
}
function normalize(input:LearningSpaceInput):Omit<LearningSpace,"id"|"version">{const code=input.code.trim().toLowerCase(),displayName=input.displayName.trim(),hard=input.hardConcurrentCapacity??null;if(!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(code)||displayName.length===0||displayName.length>200)invalid();validateCapacity(input.optimalConcurrentCapacity,hard);return{centerId:input.centerId,code,displayName,optimalConcurrentCapacity:input.optimalConcurrentCapacity,hardConcurrentCapacity:hard,status:input.status??"ACTIVE"};}
function map(row:SpaceRow):LearningSpace{return{id:parseCanonicalId<"learning_space">(row.id),centerId:parseCanonicalId<"center">(row.center_id),code:row.code,displayName:row.display_name,optimalConcurrentCapacity:row.optimal_concurrent_capacity,hardConcurrentCapacity:row.hard_concurrent_capacity,status:row.status,version:row.version};}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Learning Space input is invalid",category:"validation",httpStatus:400});}
