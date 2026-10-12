import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { LearningSpaceId } from "../../delivery/domain/topology";
import type { ShiftAssignmentId } from "../domain/shift-operations";
import type { StaffDutyInstance, StaffDutyInstanceId, StaffDutyInstanceSource } from "../domain/staff-duty-instance";
import type { WorkforceOperationalSpaceTargetResolver, OperationalSpaceTargetProvenance } from "./operational-space-target-resolver";

interface AssignmentRow { id:string; staff_member_id:string; center_id:string; work_date:string; status:"ACTIVE"|"CANCELLED" }
interface ResponsibilityRow { id:string }
interface InstanceRow { id:string; shift_assignment_id:string; staff_member_id:string; center_id:string; work_date:string; definition_ref:string; target_type:"SPACE"; target_id:string; dedupe_scope:"SHIFT_SPACE"; created_by_user_id:string; created_at:string }
interface SourceRow { id:string; duty_instance_id:string; responsibility_id:string; running_class_id:string; root_session_id:string; session_id:string; learning_space_id:string; created_at:string }

export interface MaterializeShiftSpaceDutyInput {
  shiftAssignmentId: ShiftAssignmentId;
  definitionRef: string;
  actorUserId: CanonicalId<"access_user">;
}

export class StaffDutySpaceInstanceService {
  constructor(
    private readonly db:D1Database,
    private readonly resolver:WorkforceOperationalSpaceTargetResolver,
    private readonly clock:()=>Date=()=>new Date(),
  ) {}

  async materialize(context:RequestContext,input:MaterializeShiftSpaceDutyInput):Promise<StaffDutyInstance[]> {
    const definitionRef=definition(input.definitionRef);
    const assignment=await this.requireActiveAssignment(input.shiftAssignmentId);
    const responsibilityRows=(await this.db.prepare(`SELECT id FROM workforce_running_class_responsibilities WHERE shift_assignment_id=? AND status='ACTIVE' ORDER BY id`).bind(input.shiftAssignmentId).all<ResponsibilityRow>()).results;
    const targets:OperationalSpaceTargetProvenance[]=[];
    for(const row of responsibilityRows){
      const resolution=await this.resolver.resolve(parseCanonicalId<"running_class_responsibility">(row.id));
      targets.push(...resolution.targets);
    }
    const groups=groupBySpace(targets);
    const results:StaffDutyInstance[]=[];
    for(const [spaceId,contributors] of groups){
      results.push(await this.materializeSpace(context,assignment,definitionRef,spaceId,contributors,input.actorUserId));
    }
    return results.sort((a,b)=>a.targetId.localeCompare(b.targetId)||a.id.localeCompare(b.id));
  }

  async listForShift(shiftAssignmentId:ShiftAssignmentId,definitionRef?:string):Promise<StaffDutyInstance[]> {
    const rows=await this.db.prepare(`SELECT * FROM workforce_staff_duty_instances WHERE shift_assignment_id=? ${definitionRef?"AND definition_ref=?":""} ORDER BY definition_ref,target_id,id`)
      .bind(...(definitionRef?[shiftAssignmentId,definition(definitionRef)]:[shiftAssignmentId])).all<InstanceRow>();
    return Promise.all(rows.results.map(row=>this.mapInstance(row)));
  }

  private async materializeSpace(
    context:RequestContext,
    assignment:AssignmentRow,
    definitionRef:string,
    spaceId:LearningSpaceId,
    contributors:OperationalSpaceTargetProvenance[],
    actorUserId:CanonicalId<"access_user">,
  ):Promise<StaffDutyInstance>{
    let instance=await this.find(assignment.id,definitionRef,spaceId);
    if(!instance){
      const at=this.clock().toISOString(),id=createCanonicalId<"staff_duty_instance">(this.clock().valueOf());
      const instanceId=parseCanonicalId<"staff_duty_instance">(id);
      const event=createAuditEvent(context,"WORKFORCE_STAFF_DUTY_SPACE_INSTANCE_MATERIALIZED","staff_duty_instance",id,{
        shiftAssignmentId:assignment.id,definitionRef,targetType:"SPACE",targetId:spaceId,dedupeScope:"SHIFT_SPACE",
      },{type:"user",id:actorUserId},at);
      try{
        await new D1AtomicWriter(this.db).commit([
          this.db.prepare(`INSERT INTO workforce_staff_duty_instances(id,shift_assignment_id,staff_member_id,center_id,work_date,definition_ref,target_type,target_id,dedupe_scope,created_by_user_id,created_at) VALUES(?,?,?,?,?,?,'SPACE',?,'SHIFT_SPACE',?,?)`)
            .bind(id,assignment.id,assignment.staff_member_id,assignment.center_id,assignment.work_date,definitionRef,spaceId,actorUserId,at),
          ...this.prepareSourceStatements(instanceId,contributors,at),
          new AuditRepository(this.db).prepareAppend(event),
        ]);
      }catch(error){
        if(!String(error).includes("UNIQUE constraint failed"))throw error;
      }
      instance=await this.find(assignment.id,definitionRef,spaceId);
      if(!instance)conflict("DutyInstance materialization raced without a canonical winner");
      if(instance.id===id)return (await this.get(instanceId))!;
    }
    const instanceId=parseCanonicalId<"staff_duty_instance">(instance.id);
    await this.appendSources(instanceId,contributors);
    return (await this.get(instanceId))!;
  }

  private prepareSourceStatements(instanceId:StaffDutyInstanceId,contributors:OperationalSpaceTargetProvenance[],at:string):D1PreparedStatement[]{
    const ordered=[...contributors].sort(compareContributor);
    return ordered.map((source,index)=>{
      const id=createCanonicalId<"staff_duty_instance_source">(this.clock().valueOf()+index+1);
      return this.db.prepare(`INSERT OR IGNORE INTO workforce_staff_duty_instance_sources(id,duty_instance_id,responsibility_id,running_class_id,root_session_id,session_id,learning_space_id,created_at) VALUES(?,?,?,?,?,?,?,?)`)
        .bind(id,instanceId,source.responsibilityId,source.runningClassId,source.rootSessionId,source.sessionId,source.learningSpaceId,at);
    });
  }

  private async appendSources(instanceId:StaffDutyInstanceId,contributors:OperationalSpaceTargetProvenance[]):Promise<void>{
    const statements=this.prepareSourceStatements(instanceId,contributors,this.clock().toISOString());
    if(statements.length===0)return;
    await new D1AtomicWriter(this.db).commit(statements);
  }
  private async requireActiveAssignment(id:ShiftAssignmentId):Promise<AssignmentRow>{
    const row=await this.db.prepare(`SELECT id,staff_member_id,center_id,work_date,status FROM workforce_shift_assignments WHERE id=?`).bind(id).first<AssignmentRow>();
    if(!row)notFound("ShiftAssignment was not found");
    if(row.status!=="ACTIVE")conflict("Cancelled ShiftAssignment cannot materialize DutyInstance");
    return row;
  }

  private async find(shiftAssignmentId:string,definitionRef:string,targetId:LearningSpaceId):Promise<InstanceRow|null>{
    return this.db.prepare(`SELECT * FROM workforce_staff_duty_instances WHERE shift_assignment_id=? AND definition_ref=? AND target_type='SPACE' AND target_id=?`).bind(shiftAssignmentId,definitionRef,targetId).first<InstanceRow>();
  }

  private async get(id:StaffDutyInstanceId):Promise<StaffDutyInstance|null>{
    const row=await this.db.prepare(`SELECT * FROM workforce_staff_duty_instances WHERE id=?`).bind(id).first<InstanceRow>();
    return row?this.mapInstance(row):null;
  }

  private async mapInstance(row:InstanceRow):Promise<StaffDutyInstance>{
    const sourceRows=await this.db.prepare(`SELECT * FROM workforce_staff_duty_instance_sources WHERE duty_instance_id=? ORDER BY running_class_id,session_id,responsibility_id`).bind(row.id).all<SourceRow>();
    return{
      id:parseCanonicalId<"staff_duty_instance">(row.id),shiftAssignmentId:parseCanonicalId<"shift_assignment">(row.shift_assignment_id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),centerId:parseCanonicalId<"center">(row.center_id),workDate:row.work_date,definitionRef:row.definition_ref,targetType:row.target_type,targetId:parseCanonicalId<"learning_space">(row.target_id),dedupeScope:row.dedupe_scope,createdByUserId:parseCanonicalId<"access_user">(row.created_by_user_id),createdAt:row.created_at,sources:sourceRows.results.map(mapSource),
    };
  }
}

function groupBySpace(targets:OperationalSpaceTargetProvenance[]):Map<LearningSpaceId,OperationalSpaceTargetProvenance[]>{
  const groups=new Map<LearningSpaceId,OperationalSpaceTargetProvenance[]>();
  for(const target of [...targets].sort(compareContributor)){
    const group=groups.get(target.learningSpaceId)??[];group.push(target);groups.set(target.learningSpaceId,group);
  }
  return new Map([...groups.entries()].sort(([a],[b])=>a.localeCompare(b)));
}
function compareContributor(a:OperationalSpaceTargetProvenance,b:OperationalSpaceTargetProvenance):number{return a.learningSpaceId.localeCompare(b.learningSpaceId)||a.runningClassId.localeCompare(b.runningClassId)||a.sessionId.localeCompare(b.sessionId)||a.responsibilityId.localeCompare(b.responsibilityId);}
function mapSource(row:SourceRow):StaffDutyInstanceSource{return{id:parseCanonicalId<"staff_duty_instance_source">(row.id),dutyInstanceId:parseCanonicalId<"staff_duty_instance">(row.duty_instance_id),responsibilityId:parseCanonicalId<"running_class_responsibility">(row.responsibility_id),runningClassId:parseCanonicalId<"running_class">(row.running_class_id),rootSessionId:parseCanonicalId<"session">(row.root_session_id),sessionId:parseCanonicalId<"session">(row.session_id),learningSpaceId:parseCanonicalId<"learning_space">(row.learning_space_id),createdAt:row.created_at};}
function definition(value:string):string{const next=value.trim();if(next.length<1||next.length>160)throw new DomainError({code:ErrorCode.InvalidInput,message:"Duty definition reference is invalid",category:"validation",httpStatus:400});return next;}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
