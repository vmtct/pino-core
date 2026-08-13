import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PINO_TIMEZONE, validateLocalSchedule } from "../domain/schedule";

export interface RunningClassInput {
  name: string;
  pathProgramId: CanonicalId<"path_program">;
  recurrenceWeekday: number;
  startLocalTime: string;
  endLocalTime: string;
  defaultCapacity: number;
  status?: "active" | "inactive" | "archived";
}

export interface RunningClassRecord extends RunningClassInput {
  id: CanonicalId<"running_class">;
  timezone: typeof PINO_TIMEZONE;
  status: "active" | "inactive" | "archived";
}

interface RunningClassRow { id:string;operational_name:string;path_program_id:string;recurrence_weekday:number;start_local_time:string;end_local_time:string;default_capacity:number;status:RunningClassRecord["status"] }

export class RunningClassService {
  constructor(private readonly db: D1Database) {}

  async create(context: RequestContext, input: RunningClassInput, now = new Date()): Promise<CanonicalId<"running_class">> {
    validate(input);
    const id = createCanonicalId<"running_class">();
    const at = now.toISOString();
    const duration = minutes(input.endLocalTime) - minutes(input.startLocalTime);
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO running_classes(id,operational_name,recurrence_rule,timezone,default_duration_minutes,status,created_at,updated_at,path_program_id,recurrence_weekday,start_local_time,end_local_time,default_capacity) VALUES(?,?,'FREQ=WEEKLY','Asia/Ho_Chi_Minh',?,?,?,?,?,?,?,?,?)`)
        .bind(id,input.name.trim(),duration,input.status??"active",at,at,input.pathProgramId,input.recurrenceWeekday,input.startLocalTime,input.endLocalTime,input.defaultCapacity),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"delivery.running_class_created","running_class",id,{pathProgramId:input.pathProgramId},undefined,at)),
    ]);
    return id;
  }

  async update(context: RequestContext, id: CanonicalId<"running_class">, input: RunningClassInput, now = new Date()): Promise<void> {
    validate(input);
    const existing=await this.get(id);if(!existing)throw notFound();
    if(existing.pathProgramId!==input.pathProgramId)throw new DomainError({code:ErrorCode.SessionPathMismatch,message:"Running Class Path is immutable",category:"validation",httpStatus:400});
    const at = now.toISOString();
    const duration = minutes(input.endLocalTime) - minutes(input.startLocalTime);
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE running_classes SET operational_name=?,path_program_id=?,recurrence_weekday=?,start_local_time=?,end_local_time=?,default_capacity=?,default_duration_minutes=?,status=?,version=version+1,updated_at=? WHERE id=?`)
        .bind(input.name.trim(),input.pathProgramId,input.recurrenceWeekday,input.startLocalTime,input.endLocalTime,input.defaultCapacity,duration,input.status??"active",at,id),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"delivery.running_class_updated","running_class",id,{pathProgramId:input.pathProgramId},undefined,at)),
    ]);
  }

  async get(id: CanonicalId<"running_class">): Promise<RunningClassRecord | null> {
    const row = await this.db.prepare(`SELECT id,operational_name,path_program_id,recurrence_weekday,start_local_time,end_local_time,default_capacity,status FROM running_classes WHERE id=?`).bind(id).first<RunningClassRow>();
    return row ? map(row) : null;
  }

  async list(pathProgramId?: CanonicalId<"path_program">): Promise<RunningClassRecord[]> {
    const statement = pathProgramId
      ? this.db.prepare(`SELECT id,operational_name,path_program_id,recurrence_weekday,start_local_time,end_local_time,default_capacity,status FROM running_classes WHERE path_program_id=? ORDER BY operational_name,id`).bind(pathProgramId)
      : this.db.prepare(`SELECT id,operational_name,path_program_id,recurrence_weekday,start_local_time,end_local_time,default_capacity,status FROM running_classes WHERE path_program_id IS NOT NULL AND recurrence_weekday IS NOT NULL ORDER BY operational_name,id`);
    const rows = await statement.all<RunningClassRow>();
    return rows.results.map(map);
  }
}

function validate(input: RunningClassInput): void {
  validateLocalSchedule(input.startLocalTime,input.endLocalTime,input.defaultCapacity);
  if (!Number.isInteger(input.recurrenceWeekday) || input.recurrenceWeekday < 0 || input.recurrenceWeekday > 6 || !input.name.trim()) {
    throw new DomainError({code:ErrorCode.RunningClassInvalidSchedule,message:"The Running Class schedule is invalid",category:"validation",httpStatus:400});
  }
}
function minutes(value:string):number { const [hours,mins]=value.split(":").map(Number);return hours!*60+mins!; }
function map(row:RunningClassRow):RunningClassRecord { return {id:parseCanonicalId<"running_class">(row.id),name:row.operational_name,pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),timezone:PINO_TIMEZONE,recurrenceWeekday:row.recurrence_weekday,startLocalTime:row.start_local_time,endLocalTime:row.end_local_time,defaultCapacity:row.default_capacity,status:row.status}; }
function notFound():DomainError{return new DomainError({code:ErrorCode.NotFound,message:"Running Class not found",category:"not_found",httpStatus:404});}
