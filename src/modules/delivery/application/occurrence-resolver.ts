import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { canonicalLocalDate, type CalendarExclusionReason, type CalendarExclusionScope, type MatchingCalendarExclusion } from "../domain/calendar-exclusion";
import { canonicalInstant, isoWeekday, localWindowToUtc, OCCURRENCE_RESOLVER_VERSION, REVISION_OCCURRENCE_RESOLVER_VERSION, type OperatingCycleContext, type ProjectedOccurrence } from "../domain/occurrence";
import type { BlockKind, DeliveryStatus, DeliveryTopology, RunningClassBlock, RunningClassId } from "../domain/topology";
import { deliveryNotFound } from "./delivery-support";
import {RunningClassRevisionReader} from "./running-class-revision-reader";

interface ClassContextRow{id:string;center_id:string;path_program_id:string;learning_space_id:string;weekday_iso:number;window_starts_local:string;window_ends_local:string;delivery_topology:DeliveryTopology;optimal_concurrent_capacity:number;hard_concurrent_capacity:number|null;learning_space_optimal_concurrent_capacity:number;learning_space_hard_concurrent_capacity:number|null;learning_space_status:DeliveryStatus;status:DeliveryStatus;version:number;time_zone:string}
interface BlockRow{id:string;running_class_id:string;block_kind:BlockKind;starts_offset_minutes:number;ends_offset_minutes:number;shared_block_key:string|null;label:string|null}
interface ExclusionRow{id:string;scope_type:CalendarExclusionScope["type"];reason:CalendarExclusionReason;reason_detail:string|null;version:number}
interface CycleRow{term_id:string;term_week_id:string;ordinal:number;rhythm_key:string}
export interface ResolveOccurrenceInput{runningClassId:RunningClassId;localDate:string;asOfEffectiveInstant:string;requestedResolverVersion?:string}

export class OccurrenceResolver{
  constructor(private readonly db:D1Database){}
  async resolve(input:ResolveOccurrenceInput):Promise<ProjectedOccurrence>{
    const localDate=canonicalLocalDate(input.localDate),asOf=canonicalInstant(input.asOfEffectiveInstant),resolverVersion=input.requestedResolverVersion??REVISION_OCCURRENCE_RESOLVER_VERSION;
    if(resolverVersion!==OCCURRENCE_RESOLVER_VERSION&&resolverVersion!==REVISION_OCCURRENCE_RESOLVER_VERSION)throw new DomainError({code:ErrorCode.InvalidInput,message:"Occurrence resolver version is unsupported",category:"validation",httpStatus:400});
    let row:ClassContextRow|null,revisionProvenance:{runningClassEffectiveAt?:string;dependencyContext?:"CURRENT_SPACE_BLOCK_CYCLE"}={};
    if(resolverVersion===REVISION_OCCURRENCE_RESOLVER_VERSION){
      const selection=await new RunningClassRevisionReader(this.db).select(input.runningClassId,asOf),rc=selection.snapshot;
      const dependencies=await this.db.prepare("SELECT c.time_zone,ls.optimal_concurrent_capacity learning_space_optimal_concurrent_capacity,ls.hard_concurrent_capacity learning_space_hard_concurrent_capacity,ls.status learning_space_status FROM centers c JOIN learning_spaces ls ON ls.center_id=c.id WHERE c.id=? AND ls.id=?").bind(rc.centerId,rc.learningSpaceId).first<Pick<ClassContextRow,"time_zone"|"learning_space_optimal_concurrent_capacity"|"learning_space_hard_concurrent_capacity"|"learning_space_status">>();
      if(!dependencies)throw new DomainError({code:ErrorCode.Conflict,message:"Running Class revision dependency context is unavailable",category:"conflict",httpStatus:409});
      row={...dependencies,id:rc.id,center_id:rc.centerId,path_program_id:rc.pathProgramId,learning_space_id:rc.learningSpaceId,weekday_iso:rc.weekdayIso,window_starts_local:rc.windowStartsLocal,window_ends_local:rc.windowEndsLocal,delivery_topology:rc.deliveryTopology,optimal_concurrent_capacity:rc.optimalConcurrentCapacity,hard_concurrent_capacity:rc.hardConcurrentCapacity,status:rc.status,version:rc.version};
      revisionProvenance={runningClassEffectiveAt:selection.effectiveAt,dependencyContext:"CURRENT_SPACE_BLOCK_CYCLE"};
    }else{
      row=await this.db.prepare(`SELECT rc.*,c.time_zone,ls.optimal_concurrent_capacity learning_space_optimal_concurrent_capacity,ls.hard_concurrent_capacity learning_space_hard_concurrent_capacity,ls.status learning_space_status FROM running_classes rc JOIN centers c ON c.id=rc.center_id JOIN learning_spaces ls ON ls.id=rc.learning_space_id WHERE rc.id=?`).bind(input.runningClassId).first<ClassContextRow>();
    }
    if(!row)deliveryNotFound("Running Class");
    const blocks=await this.blocks(input.runningClassId);
    if(resolverVersion===REVISION_OCCURRENCE_RESOLVER_VERSION){
      const minutes=(value:string)=>Number(value.slice(0,2))*60+Number(value.slice(3,5)),duration=minutes(row.window_ends_local)-minutes(row.window_starts_local);
      if(blocks.some(block=>block.startsOffsetMinutes<0||block.endsOffsetMinutes>duration||block.startsOffsetMinutes>=block.endsOffsetMinutes))throw new DomainError({code:ErrorCode.Conflict,message:"Current Running Class blocks are incompatible with the selected revision",category:"conflict",httpStatus:409});
    }
    const base={occurrenceKey:`${row.id}:${localDate}`,runningClassId:parseCanonicalId<"running_class">(row.id),localDate,centerId:parseCanonicalId<"center">(row.center_id),pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),learningSpaceId:parseCanonicalId<"learning_space">(row.learning_space_id),timeZone:row.time_zone,resolverVersion,runningClassVersion:row.version,weekdayIso:row.weekday_iso,deliveryTopology:row.delivery_topology,blocks,runningClassCapacity:{optimal:row.optimal_concurrent_capacity,hard:row.hard_concurrent_capacity},learningSpaceCapacity:{optimal:row.learning_space_optimal_concurrent_capacity,hard:row.learning_space_hard_concurrent_capacity},effectiveOverrides:[] as const};
    if(row.status!=="ACTIVE"||row.learning_space_status!=="ACTIVE"||isoWeekday(localDate)!==row.weekday_iso)return{...base,status:"NO_OCCURRENCE",localInterval:null,utcInterval:null,matchingExclusions:[],operatingCycle:await this.operatingCycle(row.center_id,localDate),provenance:{runningClassVersion:row.version,calendarVersions:[],resolverVersion,...revisionProvenance}};
    const interval=localWindowToUtc(localDate,row.window_starts_local,row.window_ends_local,row.time_zone),matchingExclusions=await this.exclusions(row,localDate,asOf),operatingCycle=await this.operatingCycle(row.center_id,localDate);
    return{...base,status:matchingExclusions.length>0?"EXCLUDED":"PROJECTED",...interval,matchingExclusions,operatingCycle,provenance:{runningClassVersion:row.version,calendarVersions:matchingExclusions.map(item=>`${item.id}:${item.version}`),resolverVersion,...revisionProvenance}};
  }
  private async blocks(runningClassId:RunningClassId):Promise<RunningClassBlock[]>{const rows=await this.db.prepare(`SELECT * FROM running_class_blocks WHERE running_class_id=? ORDER BY starts_offset_minutes,id`).bind(runningClassId).all<BlockRow>();return rows.results.map(row=>({id:parseCanonicalId<"running_class_block">(row.id),runningClassId:parseCanonicalId<"running_class">(row.running_class_id),blockKind:row.block_kind,startsOffsetMinutes:row.starts_offset_minutes,endsOffsetMinutes:row.ends_offset_minutes,sharedBlockKey:row.shared_block_key,label:row.label}));}
  private async exclusions(runningClass:ClassContextRow,localDate:string,asOf:string):Promise<MatchingCalendarExclusion[]>{const rows=await this.db.prepare(`SELECT id,scope_type,reason,reason_detail,version FROM calendar_exclusions WHERE center_id=? AND starts_on_local_date<=? AND ends_before_local_date>? AND created_at<=? AND (archived_at IS NULL OR archived_at>?) AND (scope_type='HOUSE' OR (scope_type='PATH' AND path_program_id=?) OR (scope_type='RUNNING_CLASS' AND running_class_id=?)) ORDER BY scope_type,id`).bind(runningClass.center_id,localDate,localDate,asOf,asOf,runningClass.path_program_id,runningClass.id).all<ExclusionRow>();return rows.results.map(row=>({id:parseCanonicalId<"calendar_exclusion">(row.id),scopeType:row.scope_type,reason:row.reason,reasonDetail:row.reason_detail,version:row.version}));}
  private async operatingCycle(centerId:string,localDate:string):Promise<OperatingCycleContext|null>{const row=await this.db.prepare(`SELECT t.id term_id,w.id term_week_id,w.ordinal,w.rhythm_key FROM terms t JOIN term_weeks w ON w.term_id=t.id WHERE t.scope_type='CENTER' AND t.center_id=? AND w.start_date<=? AND w.end_date>=? ORDER BY t.id,w.id LIMIT 1`).bind(centerId,localDate,localDate).first<CycleRow>();return row?{termId:parseCanonicalId<"term">(row.term_id),termWeekId:parseCanonicalId<"term_week">(row.term_week_id),termWeekOrdinal:row.ordinal,rhythmKey:row.rhythm_key}:null;}
}
