import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant} from "../domain/occurrence";
import type {DeliveryStatus,DeliveryTopology,RunningClass,RunningClassId} from "../domain/topology";
import {deliveryNotFound} from "./delivery-support";

interface RevisionRow {
 running_class_id:string;version:number;current_version:number;effective_at:string;origin:"BASELINE"|"CREATE"|"UPDATE";
 center_id:string;path_program_id:string;learning_space_id:string;operational_name:string;weekday_iso:number;
 window_starts_local:string;window_ends_local:string;delivery_topology:DeliveryTopology;default_participation_minutes:number|null;
 optimal_concurrent_capacity:number;hard_concurrent_capacity:number|null;status:DeliveryStatus;
}
export interface RunningClassRevisionSelection {
 snapshot:RunningClass;
 effectiveAt:string;
 origin:RevisionRow["origin"];
 currentVersion:number;
}

/** PAP-2225: selects only recorded Running Class truth, not historical Space/Block/Cycle state. */
export class RunningClassRevisionReader {
 constructor(private readonly db:D1Database){}
 async select(runningClassId:RunningClassId,asOfEffectiveInstant:string):Promise<RunningClassRevisionSelection>{
  const asOf=canonicalInstant(asOfEffectiveInstant);
  const row=await this.db.prepare(`SELECT r.*,rc.version current_version
   FROM running_class_revisions r JOIN running_classes rc ON rc.id=r.running_class_id
   WHERE r.running_class_id=? AND r.effective_at<=?
   ORDER BY r.effective_at DESC,r.version DESC LIMIT 1`).bind(runningClassId,asOf).first<RevisionRow>();
  if(!row){
   const current=await this.db.prepare("SELECT id FROM running_classes WHERE id=?").bind(runningClassId).first();
   if(!current)deliveryNotFound("Running Class");
   throw new DomainError({code:ErrorCode.Conflict,message:"Running Class revision is not available at the requested effective instant",category:"conflict",httpStatus:409,details:{reason:"RUNNING_CLASS_HISTORY_UNAVAILABLE"}});
  }
  return {
   snapshot:{id:parseCanonicalId<"running_class">(row.running_class_id),version:row.version,
    centerId:parseCanonicalId<"center">(row.center_id),pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),
    learningSpaceId:parseCanonicalId<"learning_space">(row.learning_space_id),operationalName:row.operational_name,
    weekdayIso:row.weekday_iso,windowStartsLocal:row.window_starts_local,windowEndsLocal:row.window_ends_local,
    deliveryTopology:row.delivery_topology,defaultParticipationMinutes:row.default_participation_minutes,
    optimalConcurrentCapacity:row.optimal_concurrent_capacity,hardConcurrentCapacity:row.hard_concurrent_capacity,status:row.status},
   effectiveAt:row.effective_at,origin:row.origin,currentVersion:row.current_version
  };
 }
}
