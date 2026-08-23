import { CapacityProjectionService } from "../../delivery/application/capacity-projection-service";
import { assertAdmissible, type CapacityDecision, type DatedOccupancyDemand } from "../../delivery/domain/capacity";
import type { SessionId } from "../../delivery/domain/session";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { ParticipationInterval } from "../domain/dated-reservation";

interface DemandRow{session_id:string;running_class_id:string|null;learning_space_id:string|null;starts_at_epoch:number;ends_at_epoch:number}
export class DatedReservationCapacityService{
  private readonly projection:CapacityProjectionService;
  constructor(private readonly db:D1Database){this.projection=new CapacityProjectionService(db);}
  async evaluate(sessionId:SessionId,interval:ParticipationInterval):Promise<CapacityDecision>{const rows=(await this.db.prepare(`SELECT session_id,running_class_id,learning_space_id,starts_at_epoch,ends_at_epoch FROM dated_physical_demands WHERE starts_at_epoch<unixepoch(?) AND unixepoch(?)<ends_at_epoch`).bind(interval.endsAt,interval.startsAt).all<DemandRow>()).results,demands:DatedOccupancyDemand[]=rows.map(row=>({sessionId:parseCanonicalId<"session">(row.session_id),runningClassId:row.running_class_id?parseCanonicalId<"running_class">(row.running_class_id):null,learningSpaceId:row.learning_space_id?parseCanonicalId<"learning_space">(row.learning_space_id):null,interval:{startsAt:new Date(Number(row.starts_at_epoch)*1000).toISOString(),endsAt:new Date(Number(row.ends_at_epoch)*1000).toISOString()}})),result=await this.projection.evaluateMaterializedSession({sessionId,existingDemands:demands,candidate:{interval}});assertAdmissible(result.decision);return result.decision;}
  async listExpectedDemand(sessionId:SessionId):Promise<{type:string;id:CanonicalId;interval:ParticipationInterval}[]>{const rows=(await this.db.prepare(`SELECT demand_type,demand_id,starts_at_epoch,ends_at_epoch FROM dated_physical_demands WHERE session_id=? ORDER BY starts_at_epoch,demand_type,demand_id`).bind(sessionId).all<{demand_type:string;demand_id:string;starts_at_epoch:number;ends_at_epoch:number}>()).results;return rows.map(row=>({type:row.demand_type,id:row.demand_id as CanonicalId,interval:{startsAt:new Date(Number(row.starts_at_epoch)*1000).toISOString(),endsAt:new Date(Number(row.ends_at_epoch)*1000).toISOString()}}));}
}
