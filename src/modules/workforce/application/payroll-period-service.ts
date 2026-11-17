import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { validatePayrollPeriod, type PayrollPeriodInput } from "../domain/payroll-period";
import { observedFirst, type PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";
import { resolvePayrollVerifiedNames } from "./payroll-verified-name";

type PeriodId = CanonicalId<"payroll_period">;
type PeriodDates = Pick<PayrollPeriodInput,"startDate"|"endDate">;
type Row = {
  id: string; center_id: string; name: string; start_date: string; end_date: string;
  status: "ACTIVE" | "ARCHIVED"; version: number;
  created_at: string; updated_at: string | null; date_locked: number;
  created_by_user_id: string; updated_by_user_id: string | null;
};
export interface PayPeriod {
  id: PeriodId; centerId: CenterId; name: string; startDate: string; endDate: string;
  status: "ACTIVE" | "ARCHIVED"; version: number;
  dateLocked: boolean; createdAt: string; updatedAt: string | null;
}
export type BoPayPeriodRead=PayPeriod & {createdBy:string|null;updatedBy:string|null;canEdit:boolean};
export interface PayrollPeriodPage { data: BoPayPeriodRead[]; total: number; nextOffset: number | null; centerId:CenterId; canCreate:boolean }

const selectFields = "p.id,p.center_id,p.name,p.start_date,p.end_date,p.status,p.version," +
  "p.created_at,p.updated_at,p.created_by_user_id,p.updated_by_user_id,EXISTS(SELECT 1 FROM payroll_period_date_locks l WHERE l.period_id=p.id) date_locked";

export class PayrollPeriodService {
  constructor(
    private readonly db: D1Database,
    private readonly access: Pick<AccessService,"authorizeSurface"|"authorize">,
    private readonly clock: () => Date = () => new Date(),
    private readonly readSet?:PayrollSourceReadSet,
  ) {}

  async list(principal:AccessPrincipal, centerId:CenterId, limit=50, offset=0):Promise<PayrollPeriodPage> {
    await this.authorize(principal,centerId,false);
    if (!Number.isSafeInteger(limit) || limit<1 || limit>100 ||
        !Number.isSafeInteger(offset) || offset<0 || offset>1_000_000) invalid();
    const [rows,count]=await Promise.all([
      this.db.prepare("SELECT "+selectFields+" FROM payroll_periods p WHERE p.center_id=?"+
        " ORDER BY p.start_date DESC,p.id DESC LIMIT ? OFFSET ?").bind(centerId,limit,offset).all<Row>(),
      this.db.prepare("SELECT count(*) total FROM payroll_periods WHERE center_id=?")
        .bind(centerId).first<{total:number}>(),
    ]);
    const total=count?.total??0;
    const canCreate=await this.canManage(principal,centerId);
    return {data:await this.enrichRead(rows.results,canCreate),total,nextOffset:offset+limit<total?offset+limit:null,centerId,canCreate};
  }
  /** PAP-1959: enrich the external authorized GET, not internal settlement or command reads. */
  async getForBoRead(principal:AccessPrincipal,centerId:CenterId,id:PeriodId):Promise<BoPayPeriodRead> {
    await this.authorize(principal,centerId,false);
    const row=await this.db.prepare("SELECT "+selectFields+
      " FROM payroll_periods p WHERE p.center_id=? AND p.id=?").bind(centerId,id).first<Row>();
    if(!row) notFound();
    return (await this.enrichRead([row],await this.canManage(principal,centerId)))[0]!;
  }
  private async enrichRead(rows:readonly Row[],canManage:boolean):Promise<BoPayPeriodRead[]> {
    const {actors}=await resolvePayrollVerifiedNames(this.db,[],rows.flatMap(row=>[row.created_by_user_id,...(row.updated_by_user_id?[row.updated_by_user_id]:[])]));
    return rows.map(row=>({...project(row),createdBy:actors.get(row.created_by_user_id)??null,
      updatedBy:row.updated_by_user_id?actors.get(row.updated_by_user_id)??null:null,canEdit:canManage&&row.status==="ACTIVE"&&!row.date_locked}));
  }
  async get(principal:AccessPrincipal,centerId:CenterId,id:PeriodId):Promise<PayPeriod> {
    await this.authorize(principal,centerId,false);
    const row=await observedFirst<Row>(this.db,this.readSet,{sql:"SELECT "+selectFields+
      " FROM payroll_periods p WHERE p.center_id=? AND p.id=?",columns:["id","center_id","name","start_date","end_date","status","version","created_at","updated_at","created_by_user_id","updated_by_user_id","date_locked"]},[centerId,id]);
    if(!row) notFound();
    return project(row);
  }
  async create(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    raw:PeriodDates,idempotencyKey:string):Promise<PayPeriod> {
    await this.authorize(principal,centerId,true);
    const input=checkedInput(raw,await this.requireActiveCenter(centerId));
    if(typeof idempotencyKey!=="string" || !/^[a-zA-Z0-9._:-]{8,160}$/.test(idempotencyKey)) invalid();
    const existing=await this.byKey(centerId,idempotencyKey);
    if(existing) return samePayload(existing,input);
    const id=createCanonicalId<"payroll_period">(),now=this.clock().toISOString();
    const event=createAuditEvent(context,"PAYROLL_PERIOD_CREATED","payroll_period",id,
      {centerId,name:input.name,startDate:input.startDate,endDate:input.endDate},
      {type:"user",id:principal.userId},now);
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO payroll_periods"+
          "(id,center_id,name,start_date,end_date,status,version,created_idempotency_key,created_input_json,created_by_user_id,created_at)"+
          " VALUES(?,?,?,?,?,'ACTIVE',1,?,?,?,?)")
          .bind(id,centerId,input.name,input.startDate,input.endDate,idempotencyKey,JSON.stringify(input),principal.userId,now),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    } catch(cause) {
      const replay=await this.byKey(centerId,idempotencyKey);
      if(replay) return samePayload(replay,input);
      writeFailure(cause);
    }
    return this.get(principal,centerId,id);
  }
  async edit(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,id:PeriodId,
    raw:PeriodDates,expectedVersion:number):Promise<PayPeriod> {
    await this.authorize(principal,centerId,true);
    const input=checkedInput(raw,await this.requireActiveCenter(centerId));
    if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1) invalid();
    const previous=await this.get(principal,centerId,id);
    if(previous.status!=="ACTIVE" || previous.version!==expectedVersion) conflict();
    if(previous.dateLocked) conflict("PAYROLL_PERIOD_DATES_LOCKED");
    const mutationId=createCanonicalId<"payroll_period_mutation">(),now=this.clock().toISOString();
    const event=createAuditEvent(context,"PAYROLL_PERIOD_UPDATED","payroll_period",id,
      {centerId,oldVersion:expectedVersion,newVersion:expectedVersion+1,name:input.name,
       startDate:input.startDate,endDate:input.endDate},
      {type:"user",id:principal.userId},now);
    const update=this.db.prepare("UPDATE payroll_periods SET name=?,start_date=?,end_date=?,version=version+1,"+
          "updated_by_user_id=?,updated_at=?,last_edit_mutation_id=? "+
          "WHERE id=? AND center_id=? AND status='ACTIVE' AND version=? "+
          "AND NOT EXISTS (SELECT 1 FROM payroll_period_date_locks WHERE period_id=payroll_periods.id)")
          .bind(input.name,input.startDate,input.endDate,principal.userId,now,mutationId,id,centerId,expectedVersion);
    try {
      const result=await new D1AtomicWriter(this.db).commit([
        update,
        this.db.prepare("INSERT INTO audit_events"+
          "(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,"+
          "outcome,environment,payload_json,schema_version)"+
          " SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM payroll_periods"+
          " WHERE id=? AND center_id=? AND last_edit_mutation_id=?)")
          .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,
            event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),
            event.schemaVersion,id,centerId,mutationId),
      ]);
      if(Number(result[0]?.meta.changes??0)!==1) conflict();
    } catch(cause) {
      if(cause instanceof DomainError) throw cause;
      writeFailure(cause);
    }
    return this.get(principal,centerId,id);
  }
  /** PAP-1956: exact authorized subject timeline, never arbitrary audit JSON or directory access. */
  async history(principal:AccessPrincipal,centerId:CenterId,id:PeriodId,limit=50,offset=0){
    await this.get(principal,centerId,id);
    if(!Number.isSafeInteger(limit)||limit<1||limit>50||!Number.isSafeInteger(offset)||offset<0||offset>10000) invalid();
    const result=await this.db.prepare("SELECT id,occurred_at,action,actor_id FROM audit_events"+
      " WHERE subject_type='payroll_period' AND subject_id=? AND outcome='succeeded'"+
      " AND json_extract(payload_json,'$.centerId')=?"+
      " AND action IN ('PAYROLL_PERIOD_CREATED','PAYROLL_PERIOD_UPDATED','PAYROLL_PERIOD_CANCELLED')"+
      " ORDER BY occurred_at DESC,id DESC LIMIT ? OFFSET ?").bind(id,centerId,limit+1,offset)
      .all<{id:string;occurred_at:string;action:string;actor_id:string|null}>();
    const page=result.results.slice(0,limit);
    const {actors}=await resolvePayrollVerifiedNames(this.db,[],page.flatMap(r=>r.actor_id?[r.actor_id]:[]));
    return {centerId,periodId:id,offset,nextOffset:result.results.length>limit?offset+limit:null,
      events:page.map(r=>({id:r.id,occurredAt:r.occurred_at,action:r.action,actorName:r.actor_id?actors.get(r.actor_id)??null:null}))};
  }
  private async authorize(principal:AccessPrincipal,centerId:CenterId,mutate:boolean) {
    const scope={centerId};
    await this.access.authorizeSurface(principal,"BO",scope);
    await this.access.authorize(principal,"payroll.period.view",scope);
    if(mutate) await this.access.authorize(principal,"payroll.period.manage",scope);
  }
  /** PAP-1956: exact selected-Center authorization, never a browser role hint.
   * Only an explicit permission denial is converted to false; all other errors propagate. */
  private async canManage(principal:AccessPrincipal,centerId:CenterId):Promise<boolean> {
    try { await this.authorize(principal,centerId,true); }
    catch(cause) {
      if(cause instanceof DomainError&&cause.code===ErrorCode.AccessPermissionDenied&&cause.httpStatus===403)return false;
      throw cause;
    }
    const active=await this.db.prepare("SELECT 1 AS active FROM centers WHERE id=? AND status='active'")
      .bind(centerId).first<{active:number}>();
    return active?.active===1;
  }
  private async requireActiveCenter(centerId:CenterId) {
    const center=await this.db.prepare("SELECT display_name FROM centers WHERE id=? AND status='active'")
      .bind(centerId).first<{display_name:string}>();
    if(!center) notFound();
    return center.display_name;
  }
  private async byKey(centerId:CenterId,key:string):Promise<{period:PayPeriod;initialPayload:string}|null> {
    const row=await this.db.prepare("SELECT "+selectFields+",p.created_input_json"+
      " FROM payroll_periods p WHERE p.center_id=? AND p.created_idempotency_key=?")
      .bind(centerId,key).first<Row&{created_input_json:string}>();
    return row?{period:project(row),initialPayload:row.created_input_json}:null;
  }
}
function project(row:Row):PayPeriod {
  return {id:parseCanonicalId<"payroll_period">(row.id),centerId:parseCanonicalId<"center">(row.center_id),
    name:row.name,startDate:row.start_date,endDate:row.end_date,status:row.status,
    version:row.version,dateLocked:!!row.date_locked,createdAt:row.created_at,updatedAt:row.updated_at};
}
function checkedInput(input:PeriodDates,centerName:string):PayrollPeriodInput {
  if(!input || typeof input.startDate!=="string"||typeof input.endDate!=="string") invalid();
  try {return validatePayrollPeriod({...input,name:"Lương tháng "+Number(input.startDate.slice(5,7))+" - "+centerName});} catch {invalid();}
}
function samePayload(existing:{period:PayPeriod;initialPayload:string},input:PayrollPeriodInput):PayPeriod {
  const initial=JSON.parse(existing.initialPayload) as PeriodDates;
  if(initial.startDate!==input.startDate||initial.endDate!==input.endDate) conflict("PAYROLL_PERIOD_IDEMPOTENCY_MISMATCH");
  return existing.period;
}
function invalid():never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid payroll period input",category:"validation",httpStatus:400});
}
function notFound():never {
  throw new DomainError({code:ErrorCode.NotFound,message:"Payroll period not found",category:"not_found",httpStatus:404});
}
function conflict(message="PAYROLL_PERIOD_CONFLICT"):never {
  throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
function writeFailure(cause:unknown):never {
  const detail=String(cause);
  if(detail.includes("PAYROLL_PERIOD_OVERLAP")) conflict("PAYROLL_PERIOD_OVERLAP");
  if(detail.includes("PAYROLL_PERIOD_DATES_LOCKED")) conflict("PAYROLL_PERIOD_DATES_LOCKED");
  if(detail.includes("PAYROLL_PERIOD_IMMUTABLE")) conflict("PAYROLL_PERIOD_IMMUTABLE");
  if(detail.includes("UNIQUE constraint failed")) conflict();
  if(detail.includes("CHECK constraint failed")) invalid();
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Payroll period storage unavailable",category:"infrastructure",httpStatus:503});
}
