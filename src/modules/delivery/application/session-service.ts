import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { resolvePinoOccurrence } from "../domain/schedule";

type Offer = "explore" | "trial_premium" | "premium_home";
interface RunningClassSource {path_program_id:string;recurrence_weekdays_json:string;start_local_time:string|null;end_local_time:string|null;default_capacity:number|null;status:string}
interface SyllabusSource {path_program_id:string;publication_status:string}

export interface MaterializeSessionInput {
  runningClassId: CanonicalId<"running_class">;
  syllabusId: CanonicalId<"syllabus">;
  localDate: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  capacityOverride?: number | null;
  deliveryKind?: "open_studio" | "scheduled_learning";
  flexibleHome?: boolean;
  offers?: Offer[];
  status?: "draft" | "open";
}

export class SessionService {
  constructor(private readonly db:D1Database){}

  async materializeOccurrence(context:RequestContext,input:MaterializeSessionInput,now=new Date()):Promise<CanonicalId<"session">>{
    const running=await this.db.prepare(`SELECT rc.path_program_id,rc.start_local_time,rc.end_local_time,rc.default_capacity,rc.status,COALESCE((SELECT json_group_array(weekday) FROM (SELECT weekday FROM running_class_weekdays WHERE running_class_id=rc.id ORDER BY weekday)),'[]') recurrence_weekdays_json FROM running_classes rc WHERE rc.id=?`).bind(input.runningClassId).first<RunningClassSource>();
    const syllabus=await this.db.prepare(`SELECT path_program_id,publication_status FROM syllabi WHERE id=?`).bind(input.syllabusId).first<SyllabusSource>();
    const recurrenceWeekdays=running?JSON.parse(running.recurrence_weekdays_json) as number[]:[];
    if(!running||running.status!=="active"||running.path_program_id===null||recurrenceWeekdays.length===0||running.start_local_time===null||running.end_local_time===null||running.default_capacity===null||!syllabus)throw sourceUnavailable();
    if(running.path_program_id!==syllabus.path_program_id)throw pathMismatch();
    const resolved=resolvePinoOccurrence(input.localDate,running.start_local_time,running.end_local_time);
    if(!recurrenceWeekdays.includes(resolved.weekday))throw weekdayMismatch();
    if(input.capacityOverride!==undefined&&input.capacityOverride!==null&&(!Number.isInteger(input.capacityOverride)||input.capacityOverride<=0))throw invalid();
    return this.insertSession(context,{runningClassId:input.runningClassId,pathProgramId:running.path_program_id as CanonicalId<"path_program">,syllabusId:input.syllabusId,localDate:input.localDate,deliveryKind:input.deliveryKind??"open_studio",flexibleHome:input.flexibleHome??false,offers:input.offers??["explore"],startsAt:resolved.startsAt,endsAt:resolved.endsAt,bookingOpensAt:input.bookingOpensAt,bookingClosesAt:input.bookingClosesAt,capacity:running.default_capacity,capacityOverride:input.capacityOverride??null,status:input.status??"draft"},now);
  }

  async createSession(context:RequestContext,input:{runningClassId?:CanonicalId<"running_class">;pathProgramId?:CanonicalId<"path_program">;syllabusId?:CanonicalId<"syllabus">;localDate?:string;deliveryKind?:"open_studio"|"scheduled_learning";flexibleHome?:boolean;offers?:Offer[];startsAt:string;endsAt:string;bookingOpensAt:string;bookingClosesAt:string;capacity:number;capacityOverride?:number|null;status?:"draft"|"open"},now=new Date()):Promise<CanonicalId<"session">>{
    return this.insertSession(context,{...input,deliveryKind:input.deliveryKind??"open_studio",flexibleHome:input.flexibleHome??false,offers:input.offers??["explore"],capacityOverride:input.capacityOverride??null,status:input.status??"draft"},now);
  }

  async updateCapacity(context:RequestContext,id:CanonicalId<"session">,capacity:number,now=new Date()):Promise<void>{
    const row=await this.db.prepare(`SELECT running_class_id FROM sessions WHERE id=?`).bind(id).first<{running_class_id:string|null}>();if(!row)throw sourceUnavailable();
    const at=now.toISOString();const statement=row.running_class_id?this.db.prepare(`UPDATE sessions SET capacity_override=?,version=version+1,updated_at=? WHERE id=?`).bind(capacity,at,id):this.db.prepare(`UPDATE sessions SET capacity=?,version=version+1,updated_at=? WHERE id=?`).bind(capacity,at,id);
    await new D1AtomicWriter(this.db).commit([statement,new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"delivery.session_capacity_updated","session",id,{capacity},undefined,at))]);
  }

  private async insertSession(context:RequestContext,input:{runningClassId?:CanonicalId<"running_class">;pathProgramId?:CanonicalId<"path_program">;syllabusId?:CanonicalId<"syllabus">;localDate?:string;deliveryKind:"open_studio"|"scheduled_learning";flexibleHome:boolean;offers:Offer[];startsAt:string;endsAt:string;bookingOpensAt:string;bookingClosesAt:string;capacity:number;capacityOverride:number|null;status:"draft"|"open"},now:Date):Promise<CanonicalId<"session">>{
    const id=createCanonicalId<"session">();const at=now.toISOString();const statements:D1PreparedStatement[]=[this.db.prepare(`INSERT INTO sessions(id,running_class_id,path_program_id,delivery_kind,flexible_home,starts_at,ends_at,booking_opens_at,booking_closes_at,capacity,status,created_at,updated_at,syllabus_id,local_date,capacity_override) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,input.runningClassId??null,input.pathProgramId??null,input.deliveryKind,input.flexibleHome?1:0,input.startsAt,input.endsAt,input.bookingOpensAt,input.bookingClosesAt,input.capacity,input.status,at,at,input.syllabusId??null,input.localDate??null,input.capacityOverride)];
    for(const offer of input.offers)statements.push(this.db.prepare(`INSERT INTO session_access_offers(session_id,offer_type,created_at) VALUES(?,?,?)`).bind(id,offer,at));
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"delivery.session_created","session",id,{capacity:input.capacityOverride??input.capacity,offers:input.offers,syllabusId:input.syllabusId??null},undefined,at)));
    await new D1AtomicWriter(this.db).commit(statements);return id;
  }
}

function invalid():DomainError{return new DomainError({code:ErrorCode.InvalidInput,message:"The Session data is invalid",category:"validation",httpStatus:400});}
function sourceUnavailable():DomainError{return new DomainError({code:ErrorCode.SessionSourceUnavailable,message:"Running Class or Syllabus is unavailable",category:"not_found",httpStatus:404});}
function pathMismatch():DomainError{return new DomainError({code:ErrorCode.SessionPathMismatch,message:"Running Class and Syllabus Paths must match",category:"validation",httpStatus:400});}
function weekdayMismatch():DomainError{return new DomainError({code:ErrorCode.SessionWeekdayMismatch,message:"Session date does not match the Running Class weekday",category:"validation",httpStatus:400});}
