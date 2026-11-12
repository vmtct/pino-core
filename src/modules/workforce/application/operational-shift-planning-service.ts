import { StaffCenterAssignmentReader } from "../../access-control/application/staff-center-assignment";
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import type { OperationalResponsibilitySessionProvider, OperationalSessionRootContext } from "../../delivery/application/operational-session-context-provider";
import { validateIsoDate, type TermWeekId } from "../../operating-cycle/domain/operating-cycle";
import { SessionLearningOwnerService } from "../../participation/application/session-learning-owner-service";
import { OccurrenceResolver } from "../../delivery/application/occurrence-resolver";
import type { SessionLearningOwner } from "../../participation/domain/session-learning-owner";
import type { ActiveStaffProvider, WorkforceCommandReplay, WorkforceShiftAuthorizer } from "./shift-operations-service";
import { prepareCanonicalAssignmentCreate } from "./shift-assignment-write-authority";
import type { WorkforceWeekControlService, WorkforceWindowDecision } from "./workforce-week-control-service";
import { parseShiftCoverageSource, type ShiftAssignmentId, type ShiftCoverageMode, type ShiftTemplateId, type ShiftTimeBasis, type StaffShiftAssignment, type TermWeekContextProvider } from "../domain/shift-operations";
import type { LegacyTeacherSessionRolePlan, OperationalRolePlan, RunningClassOperationalResponsibility, RunningClassOperationalRolePlan, ShiftRoleAssignment, ShiftRoleAssignmentId, WorkforceTeachingSessionOption } from "../domain/shift-role-assignment";

interface TemplateRow { id:string; center_id:string; start_local_time:string; end_local_time:string; status:string }
interface SessionRow {
  id:string; center_id:string; path_program_id:string; running_class_id:string|null; operational_name:string|null;
  local_date:string; scheduled_starts_local:string; scheduled_ends_local:string; status:string;
}
/** PAP-1744: a verified recurring occurrence is NOT a persisted Session. */
interface ClassroomWorkRow {
  id:string|null; running_class_id:string|null; scheduled_starts_local:string; scheduled_ends_local:string;
  occurrenceKey?:string;
}
interface RoleRow {
  id:string; shift_assignment_id:string; role_type:"FRONT_DESK"|"SHIFT_LEADER"|"TEACHER"; target_type:"CENTER"|"SESSION"; target_id:string;
  status:"ACTIVE"|"CANCELLED"; version:number; assigned_by_user_id:string; assigned_at:string;
  cancelled_by_user_id:string|null; cancelled_at:string|null; cancellation_reason:string|null; created_at:string; updated_at:string;
}
interface RunningClassResponsibilityRow {
  id:string; shift_assignment_id:string; role_type:"TEACHER"|"TEACHING_ASSISTANT"; running_class_id:string;
  status:"ACTIVE"|"CANCELLED"; version:number; assigned_by_user_id:string; assigned_at:string;
  cancelled_by_user_id:string|null; cancelled_at:string|null; cancellation_reason:string|null; created_at:string; updated_at:string;
}
interface AssignmentRow {
  id:string; staff_member_id:string; center_id:string; work_date:string; shift_template_id:string; note?:string|null; time_basis:ShiftTimeBasis; coverage_mode:ShiftCoverageMode;
  effective_start_local:string|null; effective_end_local:string|null; coverage_source_json:string|null; coverage_decided_by_user_id:string|null; coverage_decided_at:string|null; term_week_id:string|null;
  status:"ACTIVE"|"CANCELLED"; assigned_by_user_id:string; assigned_at:string; cancelled_by_user_id:string|null;
  cancelled_at:string|null; cancellation_reason:string|null; replaces_assignment_id:string|null; created_at:string; updated_at:string;
}
interface ReceiptRow { request_fingerprint:string; result_json:string }
interface LegacyTeacherBridgeRow extends RoleRow { sessionContext: OperationalSessionRootContext }
interface LegacyTeacherBridgeReceipt { assignmentId:string; responsibilityIds:string[]; legacyRoleAssignmentIds:string[] }
interface LegacyTeacherBridgeMappingRow { responsibility_id:string; responsibility_status:"ACTIVE"|"CANCELLED" }

export interface LegacyTeacherResponsibilityBridgeResult {
  assignment: StaffShiftAssignment;
  responsibilities: RunningClassOperationalResponsibility[];
  legacyRoleAssignmentIds: ShiftRoleAssignmentId[];
}

export interface OperationalShiftPlanInput extends WorkforceCommandReplay {
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  shiftTemplateId: ShiftTemplateId;
  note?: string | null;
  timeBasis?: ShiftTimeBasis;
  coverageMode?: ShiftCoverageMode;
  customStartLocal?: string;
  customEndLocal?: string;
  termWeekId?: TermWeekId | null;
  replacesAssignmentId?: ShiftAssignmentId | null;
  roles: OperationalRolePlan[];
}

export interface OperationalShiftPlanResult {
  assignment: StaffShiftAssignment;
  roleAssignments: ShiftRoleAssignment[];
  runningClassResponsibilities: RunningClassOperationalResponsibility[];
  learningOwners: SessionLearningOwner[];
}

export class WorkforceOperationalShiftPlanningService {
  private readonly owners: SessionLearningOwnerService;
  private readonly occurrences: OccurrenceResolver;

  constructor(
    private readonly db: D1Database,
    private readonly authorizer: WorkforceShiftAuthorizer,
    private readonly termWeeks: TermWeekContextProvider,
    private readonly staff: ActiveStaffProvider,
    private readonly weekControl: Pick<WorkforceWeekControlService, "planning">,
    private readonly operationalSessions: Pick<OperationalResponsibilitySessionProvider, "resolveRootContextForSession">,
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.owners = new SessionLearningOwnerService(db, clock);
    this.occurrences = new OccurrenceResolver(db);
  }

  async listRoles(centerId: CenterId, startDate: string, endDate: string): Promise<ShiftRoleAssignment[]> {
    const rows = await this.db.prepare(`SELECT r.* FROM workforce_shift_role_assignments r
      JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id
      WHERE a.center_id=? AND a.work_date BETWEEN ? AND ? ORDER BY a.work_date,r.assigned_at,r.id`)
      .bind(centerId,startDate,endDate).all<RoleRow>();
    const leaders=await this.db.prepare(`SELECT l.id,l.shift_assignment_id,'SHIFT_LEADER' AS role_type,'CENTER' AS target_type,l.center_id AS target_id,l.status,l.version,l.assigned_by_user_id,l.assigned_at,l.cancelled_by_user_id,l.cancelled_at,l.cancellation_reason,l.created_at,l.updated_at FROM workforce_shift_leader_responsibilities l JOIN workforce_shift_assignments a ON a.id=l.shift_assignment_id WHERE a.center_id=? AND a.work_date BETWEEN ? AND ?`).bind(centerId,startDate,endDate).all<RoleRow>();
    return [...rows.results,...leaders.results].map(mapRole).sort((a,b)=>a.assignedAt.localeCompare(b.assignedAt)||a.id.localeCompare(b.id));
  }

  async listRunningClassResponsibilities(centerId: CenterId, startDate: string, endDate: string): Promise<RunningClassOperationalResponsibility[]> {
    const rows = await this.db.prepare(`SELECT r.* FROM workforce_running_class_responsibilities r
      JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id
      WHERE a.center_id=? AND a.work_date BETWEEN ? AND ? ORDER BY a.work_date,r.assigned_at,r.id`)
      .bind(centerId,startDate,endDate).all<RunningClassResponsibilityRow>();
    return rows.results.map(mapRunningClassResponsibility);
  }

  async listTeachingSessions(principal: AccessPrincipal, centerId: CenterId, startDate: string, endDate: string): Promise<WorkforceTeachingSessionOption[]> {
    const rows = await this.db.prepare(`SELECT s.id,s.center_id,s.path_program_id,s.running_class_id,rc.operational_name,
      s.local_date,s.scheduled_starts_local,s.scheduled_ends_local,s.status
      FROM sessions s LEFT JOIN running_classes rc ON rc.id=s.running_class_id
      WHERE s.center_id=? AND s.local_date BETWEEN ? AND ?
      ORDER BY s.local_date,s.scheduled_starts_local,s.id`).bind(centerId,startDate,endDate).all<SessionRow>();
    return Promise.all(rows.results.map(async row => ({
      id:parseCanonicalId<"session">(row.id),
      centerId:parseCanonicalId<"center">(row.center_id),
      runningClassId:row.running_class_id?parseCanonicalId<"running_class">(row.running_class_id):null,
      runningClassDisplayName:row.operational_name,
      localDate:row.local_date,
      scheduledStartsLocal:row.scheduled_starts_local,
      scheduledEndsLocal:row.scheduled_ends_local,
      status:row.status,
      learningOwner:await this.owners.get(parseCanonicalId<"session">(row.id)),
      canAssignLearningOwner:row.status!=="CANCELLED"&&await this.canAssignLearningOwner(principal,row),
    })));
  }

  async bridgeLegacyTeacherResponsibilities(
    context:RequestContext,
    principal:AccessPrincipal,
    assignmentId:ShiftAssignmentId,
    replay:WorkforceCommandReplay,
  ):Promise<LegacyTeacherResponsibilityBridgeResult>{
    validateReplay(replay);
    const assignment=await this.requireAssignment(assignmentId);
    if(assignment.status!=="ACTIVE")conflict("Cancelled ShiftAssignment cannot migrate legacy Teacher responsibility");
    await this.requireBo(principal,"workforce.assignment.assign",assignment.centerId);
    const scope="workforce.operational_shift.bridge_legacy_teacher";
    const prior=await this.replay<LegacyTeacherBridgeReceipt>(scope,replay);
    if(prior){
      if(prior.assignmentId!==assignmentId)idempotencyConflict();
      return this.legacyBridgeResult(prior);
    }
    const template=await this.requireTemplateContext(assignment.centerId,assignment.shiftTemplateId);
    const legacyRoleRows=(await this.db.prepare(`SELECT * FROM workforce_shift_role_assignments
      WHERE shift_assignment_id=? AND status='ACTIVE' AND role_type='TEACHER' AND target_type='SESSION'
      ORDER BY assigned_at,id`).bind(assignmentId).all<RoleRow>()).results;
    if(!legacyRoleRows.length)conflict("No active legacy Teacher Session responsibility is available to bridge");
    const legacyRows:LegacyTeacherBridgeRow[]=[];
    const byRunningClass=new Map<string,LegacyTeacherBridgeRow[]>();
    for(const role of legacyRoleRows){
      const sessionContext=await this.operationalSessions.resolveRootContextForSession(parseCanonicalId<"session">(role.target_id));
      if(!sessionContext)notFound("Legacy Teacher Session lineage was not found");
      if(!sessionContext.runningClassId)conflict("Legacy Teacher Session lineage has no canonical RunningClass");
      if(sessionContext.centerId!==assignment.centerId||sessionContext.localDate!==assignment.workDate)conflict("Legacy Teacher Session does not match the ShiftAssignment Center and work date");
      if(sessionContext.status==="CANCELLED")conflict("Cancelled legacy Teacher Session cannot migrate");
      const starts=sessionContext.scheduledStartsLocal.slice(11,16),ends=sessionContext.scheduledEndsLocal.slice(11,16);
      if(starts<template.start_local_time||ends>template.end_local_time)conflict("Legacy Teacher Session is outside the ShiftTemplate context");
      if(assignment.effectiveStartLocal&&(sessionContext.scheduledStartsLocal<assignment.effectiveStartLocal||sessionContext.scheduledEndsLocal>assignment.effectiveEndLocal!))conflict("Legacy Teacher Session is outside finalized assignment coverage");
      const row={...role,sessionContext};legacyRows.push(row);
      const key=sessionContext.runningClassId;const group=byRunningClass.get(key)??[];group.push(row);byRunningClass.set(key,group);
    }

    const at=this.clock().toISOString();
    const targetByRunningClass=new Map<string,RunningClassResponsibilityRow>();
    const newResponsibilities:RunningClassResponsibilityRow[]=[];
    let sequence=0;
    for(const runningClassId of [...byRunningClass.keys()].sort()){
      const otherLegacyRows=(await this.db.prepare(`SELECT legacy.* FROM workforce_shift_role_assignments legacy
        JOIN workforce_shift_assignments other_assignment ON other_assignment.id=legacy.shift_assignment_id
        WHERE legacy.status='ACTIVE' AND legacy.role_type='TEACHER' AND legacy.target_type='SESSION'
          AND other_assignment.status='ACTIVE' AND other_assignment.id<>?
          AND other_assignment.center_id=? AND other_assignment.work_date=?
        ORDER BY legacy.assigned_at,legacy.id`).bind(assignmentId,assignment.centerId,assignment.workDate).all<RoleRow>()).results;
      for(const other of otherLegacyRows){
        const otherContext=await this.operationalSessions.resolveRootContextForSession(parseCanonicalId<"session">(other.target_id));
        if(otherContext?.runningClassId===runningClassId)conflict("Legacy Teacher authority conflicts with another active ShiftAssignment for the RunningClass");
      }
      const current=(await this.db.prepare(`SELECT r.* FROM workforce_running_class_responsibilities r
        JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id
        WHERE r.status='ACTIVE' AND r.role_type='TEACHER' AND r.running_class_id=?
          AND a.status='ACTIVE' AND a.center_id=? AND a.work_date=? ORDER BY r.assigned_at,r.id`)
        .bind(runningClassId,assignment.centerId,assignment.workDate).all<RunningClassResponsibilityRow>()).results;
      if(current.some(row=>row.shift_assignment_id!==assignmentId))conflict("Canonical Teacher responsibility conflicts with another active ShiftAssignment for the RunningClass");
      if(current.length>1)conflict("Canonical Teacher responsibility is ambiguous for the RunningClass");
      const existing=current[0];
      if(existing){targetByRunningClass.set(runningClassId,existing);continue;}
      const created:RunningClassResponsibilityRow={
        id:createCanonicalId<"running_class_responsibility">(this.clock().valueOf()+(++sequence)),
        shift_assignment_id:assignmentId,role_type:"TEACHER",running_class_id:runningClassId,status:"ACTIVE",version:1,
        assigned_by_user_id:principal.userId,assigned_at:at,cancelled_by_user_id:null,cancelled_at:null,cancellation_reason:null,created_at:at,updated_at:at,
      };
      targetByRunningClass.set(runningClassId,created);newResponsibilities.push(created);
    }

    const mappingStatements:D1PreparedStatement[]=[];
    const mappedLegacyIds:string[]=[];
    for(const row of legacyRows){
      const responsibility=targetByRunningClass.get(row.sessionContext.runningClassId!)!;
      const mapped=await this.db.prepare(`SELECT source.responsibility_id,responsibility.status responsibility_status
        FROM workforce_running_class_responsibility_legacy_sources source
        JOIN workforce_running_class_responsibilities responsibility ON responsibility.id=source.responsibility_id
        WHERE source.legacy_role_assignment_id=?`).bind(row.id).first<LegacyTeacherBridgeMappingRow>();
      if(mapped){
        if(mapped.responsibility_id!==responsibility.id||mapped.responsibility_status!=="ACTIVE")conflict("Legacy Teacher bridge provenance conflicts with canonical responsibility state");
        mappedLegacyIds.push(row.id);continue;
      }
      mappingStatements.push(
        this.db.prepare(`INSERT INTO workforce_running_class_responsibility_legacy_sources(legacy_role_assignment_id,responsibility_id,migrated_by_user_id,migrated_at) VALUES(?,?,?,?)`).bind(row.id,responsibility.id,principal.userId,at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_LEGACY_TEACHER_RESPONSIBILITY_BRIDGED","shift_role_assignment",parseCanonicalId<"shift_role_assignment">(row.id),{
          shiftAssignmentId:assignmentId,runningClassId:row.sessionContext.runningClassId,rootSessionId:row.sessionContext.rootSessionId,responsibilityId:responsibility.id,
        },{type:"user",id:principal.userId},at)),
      );
      mappedLegacyIds.push(row.id);
    }
    const responsibilityIds=[...targetByRunningClass.values()].map(row=>row.id).sort();
    const receipt:LegacyTeacherBridgeReceipt={assignmentId,responsibilityIds,legacyRoleAssignmentIds:[...mappedLegacyIds].sort()};
    const statements:D1PreparedStatement[]=[
      ...newResponsibilities.flatMap(row=>[
        this.db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,? ,?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`).bind(row.id,row.shift_assignment_id,row.role_type,row.running_class_id,row.assigned_by_user_id,row.assigned_at,row.created_at,row.updated_at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_ASSIGNED","running_class_responsibility",parseCanonicalId<"running_class_responsibility">(row.id),{shiftAssignmentId:assignmentId,roleType:"TEACHER",runningClassId:row.running_class_id,compatibilityBridge:"LEGACY_TEACHER_SESSION"},{type:"user",id:principal.userId},at)),
      ]),
      ...mappingStatements,
      this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`)
        .bind(createCanonicalId<"command_receipt">(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,assignmentId,JSON.stringify(receipt),at),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}
    catch(error){
      const raced=await this.replay<LegacyTeacherBridgeReceipt>(scope,replay);
      if(raced)return this.legacyBridgeResult(raced);
      mapWriteError(error);
    }
    return this.legacyBridgeResult(receipt);
  }

  async plan(context: RequestContext, principal: AccessPrincipal, input: OperationalShiftPlanInput): Promise<OperationalShiftPlanResult> {
    validateReplay(input);
    validateIsoDate(input.workDate, "workDate");
    const note=normalizeShiftAssignmentNote(input.note);
    await this.requireBo(principal,"workforce.assignment.assign",input.centerId);
    await new StaffCenterAssignmentReader(this.db).require(input.staffMemberId,input.centerId,this.clock().toISOString());
    const staffProof=await this.staff.getAccessProof(input.staffMemberId);
    if(!staffProof.active) forbidden("StaffMember is inactive");

    const roles=normalizeRoles(input.roles);
    if(!roles.length) invalid("At least one operational role is required");
    const legacyRoles=roles.filter(isLegacyRole);
    const runningClassRoles=roles.filter(isRunningClassRole);
    const teacherCount=legacyRoles.filter(role=>role.roleType==="TEACHER").length;
    const legacyTeachingTime=input.coverageMode===undefined&&input.timeBasis==="TEACHING_SESSIONS";
    if(legacyTeachingTime&&teacherCount===0) invalid("Theo giờ lớp requires at least one Teacher responsibility");
    if(input.coverageMode&&input.timeBasis==="TEACHING_SESSIONS"&&input.coverageMode!=="CLASSROOM_TIME") invalid("Legacy teaching time basis conflicts with coverage mode");
    const template=await this.requireTemplate(input.centerId,input.shiftTemplateId);
    const governedWeekId=await this.resolvePlanningWeek(input.centerId,input.workDate,input.termWeekId??null);
    let planningWindow:WorkforceWindowDecision|null=null;
    if(governedWeekId){
      planningWindow=await this.weekControl.planning(input.centerId,governedWeekId,this.clock().toISOString());
      if(planningWindow.state!=="OPEN") planningLocked(planningWindow.reason);
    }
    const fence=planningWindow&&governedWeekId?weekControlGuard(input.centerId,governedWeekId,planningWindow):undefined;
    const legacySessionRows=await this.validateTeacherSessions(principal,input,template,legacyRoles);
    await this.validateRunningClasses(input,template,runningClassRoles);
    const coverage=legacyTeachingTime
      ? { coverageMode:"CLASSROOM_TIME" as const, effectiveStartLocal:null, effectiveEndLocal:null, coverageSource:{sourceType:"LEGACY_TEACHING_SESSIONS",sessionIds:[...legacySessionRows.keys()]}, timeBasis:"TEACHING_SESSIONS" as const }
      : await this.resolveCoverage(input,template,legacyRoles,runningClassRoles,legacySessionRows);

    const scope="workforce.operational_shift.plan";
    const prior=await this.replay(scope,input);
    if(prior){
      const assignmentId=parseCanonicalId<"shift_assignment">(prior.assignmentId);
      return {
        assignment:await this.requireAssignment(assignmentId),
        roleAssignments:await this.rolesForAssignment(assignmentId),
        runningClassResponsibilities:await this.runningClassResponsibilitiesForAssignment(assignmentId),
        learningOwners:await this.learningOwnersForPlan(legacyRoles),
      };
    }

    const assignmentId=createCanonicalId<"shift_assignment">(this.clock().valueOf());
    const at=this.clock().toISOString();
    const assignmentCreate={...input,note,...(governedWeekId?{termWeekId:governedWeekId}:{}),...coverage,coverageDecidedByUserId:principal.userId,coverageDecidedAt:at};
    const roleRecords=legacyRoles.filter(role=>role.roleType!=="SHIFT_LEADER").map((role,index)=>roleRecord(assignmentId,input,role,principal.userId,at,index));
    const runningClassRecords=runningClassRoles.map((role,index)=>runningClassResponsibilityRecord(assignmentId,role,principal.userId,at,roleRecords.length+index));
    const ownerPreparations:Array<{
      owner:SessionLearningOwner;
      statements:D1PreparedStatement[];
      commandIdempotencyKeyHash:string;
      requestFingerprint:string;
    }>=[];
    for(const role of legacyRoles){
      if(role.roleType!=="TEACHER"||!role.makeLearningOwner)continue;
      const commandIdempotencyKeyHash=await sha256(`${input.idempotencyKeyHash}:owner:${role.sessionId}`);
      const requestFingerprint=await sha256(JSON.stringify({
        assignmentId,sessionId:role.sessionId,staffMemberId:input.staffMemberId,
        expectedVersion:role.expectedLearningOwnerVersion??null,reason:role.learningOwnerHandoffReason??null,
      }));
      const preparation=await this.owners.prepareAssign(context,role.sessionId,{
        staffMemberId:input.staffMemberId,
        actorUserId:principal.userId,
        ...(role.expectedLearningOwnerVersion===undefined?{}:{expectedVersion:role.expectedLearningOwnerVersion}),
        reason:role.learningOwnerHandoffReason??null,
        idempotencyKeyHash:commandIdempotencyKeyHash,
        requestFingerprint,
      });
      ownerPreparations.push({...preparation,commandIdempotencyKeyHash,requestFingerprint});
    }
    const ownerAssertions=ownerPreparations.map(({owner,commandIdempotencyKeyHash,requestFingerprint})=>({
      sessionId:owner.sessionId,staffMemberId:owner.staffMemberId,version:owner.version,
      commandIdempotencyKeyHash,requestFingerprint,
    }));
    const statements=[
      ...prepareCanonicalAssignmentCreate(this.db,context,principal,assignmentId,assignmentCreate,at,fence),
      ...roleRecords.flatMap(role=>[
        this.db.prepare(`INSERT INTO workforce_shift_role_assignments(id,shift_assignment_id,role_type,target_type,target_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at)
          VALUES(?,?,?,?,?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`).bind(role.id,role.shiftAssignmentId,role.roleType,role.targetType,role.targetId,principal.userId,at,at,at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_SHIFT_ROLE_ASSIGNED","shift_role_assignment",role.id,{
          shiftAssignmentId:assignmentId,roleType:role.roleType,targetType:role.targetType,targetId:role.targetId,
        },{type:"user",id:principal.userId},at)),
      ]),
      ...(legacyRoles.some(role=>role.roleType==="SHIFT_LEADER")?(()=>{
        const leaderId=createCanonicalId<"shift_role_assignment">(Date.parse(at)+roleRecords.length+1);
        return [
          this.db.prepare(`INSERT INTO workforce_shift_leader_responsibilities(id,shift_assignment_id,center_id,shift_template_id,work_date,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,?,?,?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`).bind(leaderId,assignmentId,input.centerId,input.shiftTemplateId,input.workDate,principal.userId,at,at,at),
          new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_SHIFT_LEADER_ASSIGNED","shift_role_assignment",leaderId,{shiftAssignmentId:assignmentId,centerId:input.centerId,shiftTemplateId:input.shiftTemplateId,workDate:input.workDate},{type:"user",id:principal.userId},at)),
        ];
      })():[]),
      ...runningClassRecords.flatMap(role=>[
        this.db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at)
          VALUES(?,?,?,?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`).bind(role.id,role.shiftAssignmentId,role.roleType,role.runningClassId,principal.userId,at,at,at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_ASSIGNED","running_class_responsibility",role.id,{
          shiftAssignmentId:assignmentId,roleType:role.roleType,runningClassId:role.runningClassId,
        },{type:"user",id:principal.userId},at)),
      ]),
      ...ownerPreparations.flatMap(({statements:ownerStatements})=>ownerStatements),
      this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
        VALUES(?,?,?,?,?,?,?)`).bind(
          createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,assignmentId,
          JSON.stringify({assignmentId,ownerAssertions}),at,
        ),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}
    catch(error){
      const raced=await this.replay(scope,input);
      if(raced){
        const racedId=parseCanonicalId<"shift_assignment">(raced.assignmentId);
        return {
          assignment:await this.requireAssignment(racedId),
          roleAssignments:await this.rolesForAssignment(racedId),
          runningClassResponsibilities:await this.runningClassResponsibilitiesForAssignment(racedId),
          learningOwners:await this.learningOwnersForPlan(legacyRoles),
        };
      }
      if(governedWeekId&&planningWindow){
        const latest=await this.weekControl.planning(input.centerId,governedWeekId,this.clock().toISOString());
        if(latest.state!=="OPEN") planningLocked(latest.reason);
        if(latest.controlVersion!==planningWindow.controlVersion) conflict("Workforce planning changed while the operational assignment was being finalized");
      }
      mapWriteError(error);
    }
    return {
      assignment:await this.requireAssignment(assignmentId),
      roleAssignments:await this.rolesForAssignment(assignmentId),
      runningClassResponsibilities:await this.runningClassResponsibilitiesForAssignment(assignmentId),
      learningOwners:ownerPreparations.map(({owner})=>owner),
    };
  }

  private async resolveCoverage(
    input:OperationalShiftPlanInput,
    template:TemplateRow,
    legacyRoles:Array<{roleType:"FRONT_DESK"|"SHIFT_LEADER"}|LegacyTeacherSessionRolePlan>,
    runningClassRoles:RunningClassOperationalRolePlan[],
    legacySessions:Map<string,SessionRow>,
  ):Promise<{coverageMode:ShiftCoverageMode;effectiveStartLocal:string|null;effectiveEndLocal:string|null;coverageSource:Readonly<Record<string,unknown>>|null;timeBasis:ShiftTimeBasis}>{
    const mode=input.coverageMode??"FULL_SHIFT";
    const fullStart=`${input.workDate}T${template.start_local_time}`;
    const fullEnd=`${input.workDate}T${template.end_local_time}`;
    const classroomSessions=await this.classroomSessions(input,template,runningClassRoles,legacySessions);
    if(mode==="FULL_SHIFT"){
      if(input.customStartLocal!==undefined||input.customEndLocal!==undefined) invalid("Custom time range is only valid for CUSTOM_RANGE");
      return{coverageMode:mode,effectiveStartLocal:fullStart,effectiveEndLocal:fullEnd,coverageSource:{sourceType:"SHIFT_TEMPLATE",shiftTemplateId:input.shiftTemplateId},timeBasis:"SHIFT_TEMPLATE"};
    }
    if(mode==="CLASSROOM_TIME"){
      // Existing D1 salary/coverage contract requires persisted Session IDs.
      // A projected occurrence cannot masquerade as a Session; use MANAGER_CUSTOM
      // for precise classroom hours or FULL_SHIFT, both with existing DB guards.
      if(classroomSessions.some(row=>row.occurrenceKey)) conflict("Session-free CLASSROOM_TIME requires a persisted Session; use CUSTOM_RANGE or FULL_SHIFT");
      // Front Desk may coexist with classroom-based coverage when an eligible classroom obligation exists.
      if(!classroomSessions.length) invalid("Classroom time requires at least one Teacher/Teaching Assistant classroom obligation");
      return{coverageMode:mode,effectiveStartLocal:classroomSessions[0]!.scheduled_starts_local,effectiveEndLocal:classroomSessions.reduce((latest,row)=>row.scheduled_ends_local>latest?row.scheduled_ends_local:latest,classroomSessions[0]!.scheduled_ends_local),coverageSource:{sourceType:"SESSION_SET",sessionIds:classroomSessions.flatMap(row=>row.id?[row.id]:[]),runningClassIds:[...new Set(classroomSessions.flatMap(row=>row.running_class_id?[row.running_class_id]:[]))]},timeBasis:"SHIFT_TEMPLATE"};
    }
    const startTime=localTime(input.customStartLocal,"customStartLocal"),endTime=localTime(input.customEndLocal,"customEndLocal");
    if(endTime<=startTime) invalid("Custom time range end must be after start");
    if(startTime<template.start_local_time||endTime>template.end_local_time) conflict("Custom time range must be fully contained by the selected ShiftTemplate");
    const start=`${input.workDate}T${startTime}`,end=`${input.workDate}T${endTime}`;
    const clipped=classroomSessions.find(row=>row.scheduled_starts_local<start||row.scheduled_ends_local>end);
    if(clipped) conflict("Custom time range must cover every assigned classroom obligation");
    return{coverageMode:mode,effectiveStartLocal:start,effectiveEndLocal:end,coverageSource:{sourceType:"MANAGER_CUSTOM",sessionIds:classroomSessions.flatMap(row=>row.id?[row.id]:[]),occurrenceKeys:classroomSessions.flatMap(row=>row.occurrenceKey?[row.occurrenceKey]:[]),runningClassIds:[...new Set(classroomSessions.flatMap(row=>row.running_class_id?[row.running_class_id]:[]))]},timeBasis:"SHIFT_TEMPLATE"};
  }

  /** Keep persisted Session lineage unchanged; admit a projected occurrence only
   * when NO Session exists for that RunningClass/date (cancelled Sessions fail closed).
   */
  private async classroomSessions(
    input:OperationalShiftPlanInput,template:TemplateRow,
    runningClassRoles:RunningClassOperationalRolePlan[],legacySessions:Map<string,SessionRow>,
  ):Promise<ClassroomWorkRow[]>{
    const byId=new Map<string,ClassroomWorkRow>(legacySessions);
    for(const runningClassId of new Set(runningClassRoles.map(role=>role.runningClassId))){
      const rows=(await this.db.prepare(`SELECT s.id,s.center_id,s.path_program_id,s.running_class_id,rc.operational_name,s.local_date,s.scheduled_starts_local,s.scheduled_ends_local,s.status
        FROM sessions s LEFT JOIN running_classes rc ON rc.id=s.running_class_id
        WHERE s.running_class_id=? AND s.center_id=? AND s.local_date=? AND s.status<>'CANCELLED'
          AND substr(s.scheduled_starts_local,12,5)>=? AND substr(s.scheduled_ends_local,12,5)<=?
        ORDER BY s.scheduled_starts_local,s.scheduled_ends_local,s.id`).bind(runningClassId,input.centerId,input.workDate,template.start_local_time,template.end_local_time).all<SessionRow>()).results;
      if(rows.length){for(const row of rows)byId.set(row.id,row);continue;}
      await this.assertNoPersistedClassSession(runningClassId,input.workDate);
      const occurrence=await this.projectedClassroom(input,template,runningClassId);
      byId.set("occurrence:"+occurrence.occurrenceKey,occurrence);
    }
    return [...byId.values()].sort((a,b)=>a.scheduled_starts_local.localeCompare(b.scheduled_starts_local)||a.scheduled_ends_local.localeCompare(b.scheduled_ends_local)||String(a.id??a.occurrenceKey).localeCompare(String(b.id??b.occurrenceKey)));
  }

  private async assertNoPersistedClassSession(runningClassId:string,localDate:string):Promise<void>{
    // A cancelled or out-of-shift materialized Session cannot be bypassed.
    const prior=await this.db.prepare("SELECT id FROM sessions WHERE running_class_id=? AND local_date=? LIMIT 1")
      .bind(runningClassId,localDate).first<{id:string}>();
    if(prior)conflict("Materialized RunningClass Session is not eligible for the selected Shift");
  }

  private async projectedClassroom(
    input:OperationalShiftPlanInput,template:TemplateRow,runningClassId:CanonicalId<"running_class">,
  ):Promise<ClassroomWorkRow & {occurrenceKey:string}>{
    // Shared canonical resolver enforces active class/space, weekday and
    // HOUSE/PATH/RUNNING_CLASS calendar exclusions without inventing a Session.
    const occurrence=await this.occurrences.resolve({
      runningClassId,localDate:input.workDate,asOfEffectiveInstant:this.clock().toISOString(),
    });
    const interval=occurrence.localInterval;
    if(occurrence.status!=="PROJECTED"||occurrence.centerId!==input.centerId||
       occurrence.runningClassId!==runningClassId||occurrence.localDate!==input.workDate||
       occurrence.occurrenceKey!==runningClassId+":"+input.workDate||!interval||
       interval.startsAt.slice(11,16)<template.start_local_time||
       interval.endsAt.slice(11,16)>template.end_local_time)
      conflict("RunningClass has no eligible Session or PROJECTED occurrence inside the Shift context");
    return {id:null,running_class_id:runningClassId,occurrenceKey:occurrence.occurrenceKey,
      scheduled_starts_local:interval.startsAt,scheduled_ends_local:interval.endsAt};
  }

  private async validateTeacherSessions(principal:AccessPrincipal,input:OperationalShiftPlanInput,template:TemplateRow,roles:Array<{roleType:"FRONT_DESK"|"SHIFT_LEADER"}|LegacyTeacherSessionRolePlan>):Promise<Map<string,SessionRow>>{
    const result=new Map<string,SessionRow>();
    for(const role of roles){
      if(role.roleType!=="TEACHER")continue;
      const row=await this.db.prepare(`SELECT s.id,s.center_id,s.path_program_id,s.running_class_id,rc.operational_name,s.local_date,s.scheduled_starts_local,s.scheduled_ends_local,s.status
        FROM sessions s LEFT JOIN running_classes rc ON rc.id=s.running_class_id WHERE s.id=?`).bind(role.sessionId).first<SessionRow>();
      if(!row)notFound("Session was not found");
      if(row.center_id!==input.centerId||row.local_date!==input.workDate)conflict("Teacher Session must match the Shift Center and work date");
      if(row.status==="CANCELLED")conflict("Cancelled Session cannot be assigned");
      const start=row.scheduled_starts_local.slice(11,16),end=row.scheduled_ends_local.slice(11,16);
      if(start<template.start_local_time||end>template.end_local_time)conflict("Teacher Session must be fully contained by the selected ShiftTemplate");
      if(role.makeLearningOwner){
        await this.authorizer.authorize(principal,"session.learning_owner.manage",sessionAccessResource(row));
      }
      result.set(role.sessionId,row);
    }
    return result;
  }

  private async validateRunningClasses(input:OperationalShiftPlanInput,template:TemplateRow,roles:RunningClassOperationalRolePlan[]):Promise<void>{
    for(const role of roles){
      const row=await this.db.prepare(`SELECT s.running_class_id,count(*) eligible_count
        FROM sessions s WHERE s.running_class_id=? AND s.center_id=? AND s.local_date=? AND s.status<>'CANCELLED'
          AND substr(s.scheduled_starts_local,12,5)>=? AND substr(s.scheduled_ends_local,12,5)<=?
        GROUP BY s.running_class_id`).bind(role.runningClassId,input.centerId,input.workDate,template.start_local_time,template.end_local_time)
        .first<{running_class_id:string;eligible_count:number}>();
      if(row&&Number(row.eligible_count)>=1)continue;
      await this.assertNoPersistedClassSession(role.runningClassId,input.workDate);
      await this.projectedClassroom(input,template,role.runningClassId);
    }
  }

  private async resolvePlanningWeek(centerId:CenterId,workDate:string,explicit:TermWeekId|null):Promise<TermWeekId|null>{
    if(explicit){
      const week=await this.termWeeks.getTermWeekContext(explicit);
      if(!week) notFound("TermWeek was not found");
      if((week.scopeType!=="GLOBAL"&&week.centerId!==centerId)||workDate<week.startDate||workDate>week.endDate) conflict("TermWeek must contain the selected work date");
      return explicit;
    }
    const rows=await this.db.prepare(`SELECT w.id FROM term_weeks w JOIN terms t ON t.id=w.term_id WHERE (t.scope_type='GLOBAL' OR t.center_id=?) AND ? BETWEEN w.start_date AND w.end_date ORDER BY w.start_date,w.id LIMIT 2`).bind(centerId,workDate).all<{id:string}>();
    if(rows.results.length>1) conflict("Work date resolves to more than one TermWeek");
    return rows.results[0]?parseCanonicalId<"term-week">(rows.results[0].id):null;
  }

  private async requireTemplate(centerId:CenterId,id:ShiftTemplateId):Promise<TemplateRow>{
    const row=await this.requireTemplateContext(centerId,id);
    if(row.status!=="ACTIVE")conflict("ShiftTemplate is inactive");
    return row;
  }
  private async requireTemplateContext(centerId:CenterId,id:ShiftTemplateId):Promise<TemplateRow>{
    const row=await this.db.prepare(`SELECT id,center_id,start_local_time,end_local_time,status FROM workforce_shift_templates WHERE id=? AND (scope_type='GLOBAL' OR center_id=?)`).bind(id,centerId).first<TemplateRow>();
    if(!row)notFound("ShiftTemplate was not found");
    return row;
  }
  private async requireAssignment(id:ShiftAssignmentId):Promise<StaffShiftAssignment>{
    const row=await this.db.prepare(`SELECT * FROM workforce_shift_assignments WHERE id=?`).bind(id).first<AssignmentRow>();
    if(!row)notFound("ShiftAssignment was not found");
    return mapAssignment(row);
  }
  private async rolesForAssignment(id:ShiftAssignmentId):Promise<ShiftRoleAssignment[]>{
    const rows=await this.db.prepare(`SELECT * FROM workforce_shift_role_assignments WHERE shift_assignment_id=? ORDER BY assigned_at,id`).bind(id).all<RoleRow>();
    const leaders=await this.db.prepare(`SELECT id,shift_assignment_id,'SHIFT_LEADER' AS role_type,'CENTER' AS target_type,center_id AS target_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at FROM workforce_shift_leader_responsibilities WHERE shift_assignment_id=?`).bind(id).all<RoleRow>();
    return [...rows.results,...leaders.results].map(mapRole).sort((a,b)=>a.assignedAt.localeCompare(b.assignedAt)||a.id.localeCompare(b.id));
  }
  private async runningClassResponsibilitiesForAssignment(id:ShiftAssignmentId):Promise<RunningClassOperationalResponsibility[]>{
    const rows=await this.db.prepare(`SELECT * FROM workforce_running_class_responsibilities WHERE shift_assignment_id=? ORDER BY assigned_at,id`).bind(id).all<RunningClassResponsibilityRow>();
    return rows.results.map(mapRunningClassResponsibility);
  }
  private async replay<T extends {assignmentId:string}={assignmentId:string}>(scope:string,input:WorkforceCommandReplay):Promise<T|null>{
    const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,input.idempotencyKeyHash).first<ReceiptRow>();
    if(!row)return null;
    if(row.request_fingerprint!==input.requestFingerprint)idempotencyConflict();
    return JSON.parse(row.result_json) as T;
  }
  private async legacyBridgeResult(receipt:LegacyTeacherBridgeReceipt):Promise<LegacyTeacherResponsibilityBridgeResult>{
    const responsibilities:RunningClassOperationalResponsibility[]=[];
    for(const id of receipt.responsibilityIds){
      const row=await this.db.prepare(`SELECT * FROM workforce_running_class_responsibilities WHERE id=?`).bind(id).first<RunningClassResponsibilityRow>();
      if(!row)conflict("Legacy Teacher bridge responsibility is missing");
      responsibilities.push(mapRunningClassResponsibility(row));
    }
    return{
      assignment:await this.requireAssignment(parseCanonicalId<"shift_assignment">(receipt.assignmentId)),
      responsibilities:responsibilities.sort((a,b)=>a.runningClassId.localeCompare(b.runningClassId)||a.id.localeCompare(b.id)),
      legacyRoleAssignmentIds:receipt.legacyRoleAssignmentIds.map(id=>parseCanonicalId<"shift_role_assignment">(id)).sort(),
    };
  }
  private async learningOwnersForPlan(roles:Array<{roleType:"FRONT_DESK"|"SHIFT_LEADER"}|LegacyTeacherSessionRolePlan>):Promise<SessionLearningOwner[]>{
    const owners=await Promise.all(roles.flatMap(role=>role.roleType==="TEACHER"&&role.makeLearningOwner?[this.owners.get(role.sessionId)]:[]));
    return owners.filter((owner):owner is SessionLearningOwner=>owner!==null);
  }
  private async canAssignLearningOwner(principal:AccessPrincipal,row:SessionRow):Promise<boolean>{
    try{
      await this.authorizer.authorize(principal,"session.learning_owner.manage",sessionAccessResource(row));
      return true;
    }catch(error){
      if(error instanceof DomainError&&error.httpStatus===403)return false;
      throw error;
    }
  }
  private async requireBo(principal:AccessPrincipal,permission:string,centerId:CenterId){const resource={centerId};await this.authorizer.authorizeSurface(principal,"BO",resource);await this.authorizer.authorize(principal,permission,resource);}
}

function sessionAccessResource(row:SessionRow):AccessResourceContext{
  return{
    centerId:parseCanonicalId<"center">(row.center_id),
    pathId:parseCanonicalId<"path_program">(row.path_program_id),
    ...(row.running_class_id?{runningClassId:parseCanonicalId<"running_class">(row.running_class_id)}:{}),
  };
}

function normalizeRoles(input:OperationalRolePlan[]):OperationalRolePlan[]{
  const seen=new Set<string>(),result:OperationalRolePlan[]=[];
  for(const role of input){
    const key=(role.roleType==="FRONT_DESK"||role.roleType==="SHIFT_LEADER")?role.roleType:isRunningClassRole(role)?`${role.roleType}:RUNNING_CLASS:${role.runningClassId}`:"sessionId" in role?`TEACHER:SESSION:${role.sessionId}`:role.roleType;
    if(seen.has(key))invalid("Duplicate operational role assignment");
    seen.add(key);result.push(role);
  }
  return result;
}
function isRunningClassRole(role:OperationalRolePlan):role is RunningClassOperationalRolePlan{return "runningClassId" in role;}
function isLegacyRole(role:OperationalRolePlan):role is {roleType:"FRONT_DESK"|"SHIFT_LEADER"}|LegacyTeacherSessionRolePlan{return !isRunningClassRole(role);}
function isCenterRole(role:{roleType:"FRONT_DESK"|"SHIFT_LEADER"}|LegacyTeacherSessionRolePlan):role is {roleType:"FRONT_DESK"|"SHIFT_LEADER"}{return role.roleType==="FRONT_DESK"||role.roleType==="SHIFT_LEADER";}
function roleRecord(assignmentId:ShiftAssignmentId,input:OperationalShiftPlanInput,role:{roleType:"FRONT_DESK"|"SHIFT_LEADER"}|LegacyTeacherSessionRolePlan,userId:CanonicalId<"access_user">,at:string,index:number):ShiftRoleAssignment{
  const targetType=(role.roleType==="FRONT_DESK"||role.roleType==="SHIFT_LEADER")?"CENTER":"SESSION";
  const targetId=isCenterRole(role)?input.centerId:role.sessionId;
  return {id:createCanonicalId<"shift_role_assignment">(Date.parse(at)+index+1),shiftAssignmentId:assignmentId,roleType:role.roleType,targetType,targetId,status:"ACTIVE",version:1,assignedByUserId:userId,assignedAt:at,cancelledByUserId:null,cancelledAt:null,cancellationReason:null,createdAt:at,updatedAt:at};
}
function runningClassResponsibilityRecord(assignmentId:ShiftAssignmentId,role:RunningClassOperationalRolePlan,userId:CanonicalId<"access_user">,at:string,index:number):RunningClassOperationalResponsibility{return{id:createCanonicalId<"running_class_responsibility">(Date.parse(at)+index+1),shiftAssignmentId:assignmentId,roleType:role.roleType,runningClassId:role.runningClassId,status:"ACTIVE",version:1,assignedByUserId:userId,assignedAt:at,cancelledByUserId:null,cancelledAt:null,cancellationReason:null,createdAt:at,updatedAt:at};}
function mapRole(row:RoleRow):ShiftRoleAssignment{return{id:parseCanonicalId<"shift_role_assignment">(row.id),shiftAssignmentId:parseCanonicalId<"shift_assignment">(row.shift_assignment_id),roleType:row.role_type,targetType:row.target_type,targetId:parseCanonicalId(row.target_id),status:row.status,version:row.version,assignedByUserId:parseCanonicalId<"access_user">(row.assigned_by_user_id),assignedAt:row.assigned_at,cancelledByUserId:row.cancelled_by_user_id?parseCanonicalId<"access_user">(row.cancelled_by_user_id):null,cancelledAt:row.cancelled_at,cancellationReason:row.cancellation_reason,createdAt:row.created_at,updatedAt:row.updated_at};}
function mapRunningClassResponsibility(row:RunningClassResponsibilityRow):RunningClassOperationalResponsibility{return{id:parseCanonicalId<"running_class_responsibility">(row.id),shiftAssignmentId:parseCanonicalId<"shift_assignment">(row.shift_assignment_id),roleType:row.role_type,runningClassId:parseCanonicalId<"running_class">(row.running_class_id),status:row.status,version:row.version,assignedByUserId:parseCanonicalId<"access_user">(row.assigned_by_user_id),assignedAt:row.assigned_at,cancelledByUserId:row.cancelled_by_user_id?parseCanonicalId<"access_user">(row.cancelled_by_user_id):null,cancelledAt:row.cancelled_at,cancellationReason:row.cancellation_reason,createdAt:row.created_at,updatedAt:row.updated_at};}
function mapAssignment(row:AssignmentRow):StaffShiftAssignment{return{id:parseCanonicalId<"shift_assignment">(row.id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),centerId:parseCanonicalId<"center">(row.center_id),workDate:row.work_date,shiftTemplateId:parseCanonicalId<"shift_template">(row.shift_template_id),note:row.note??null,timeBasis:row.time_basis??"SHIFT_TEMPLATE",coverageMode:row.coverage_mode??(row.time_basis==="TEACHING_SESSIONS"?"CLASSROOM_TIME":"FULL_SHIFT"),effectiveStartLocal:row.effective_start_local??null,effectiveEndLocal:row.effective_end_local??null,coverageSource:parseShiftCoverageSource(row.coverage_source_json),coverageDecidedByUserId:row.coverage_decided_by_user_id?parseCanonicalId<"access_user">(row.coverage_decided_by_user_id):null,coverageDecidedAt:row.coverage_decided_at??null,termWeekId:row.term_week_id?parseCanonicalId<"term-week">(row.term_week_id):null,status:row.status,assignedByUserId:parseCanonicalId<"access_user">(row.assigned_by_user_id),assignedAt:row.assigned_at,cancelledByUserId:row.cancelled_by_user_id?parseCanonicalId<"access_user">(row.cancelled_by_user_id):null,cancelledAt:row.cancelled_at,cancellationReason:row.cancellation_reason,replacesAssignmentId:row.replaces_assignment_id?parseCanonicalId<"shift_assignment">(row.replaces_assignment_id):null,createdAt:row.created_at,updatedAt:row.updated_at};}
function localTime(value:unknown,name:string):string{if(typeof value!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))invalid(`${name} must be HH:mm`);return value;}
function validateReplay(input:WorkforceCommandReplay){if(!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(input.requestFingerprint))invalid("Invalid command replay evidence");}
function mapWriteError(error:unknown):never{const value=String(error);if(value.includes("WORKFORCE_SHIFT_LEADER_CONTEXT_INVALID"))conflict("Shift Leader context changed; reload planning and retry");if(value.includes("WORKFORCE_LEGACY_TEACHER_BRIDGE_CONTEXT_INVALID"))conflict("Legacy Teacher bridge context changed; reload planning and retry");if(value.includes("WORKFORCE_TEACHING_TIME_BASIS_FRONT_DESK_FORBIDDEN")||value.includes("WORKFORCE_FRONT_DESK_REQUIRES_SHIFT_TEMPLATE_TIME"))conflict("Front Desk responsibility requires ShiftTemplate time");if(value.includes("WORKFORCE_TEACHING_TIME_BASIS_TEACHER_REQUIRED"))conflict("Teaching Session time requires at least one Teacher Session");if(value.includes("WORKFORCE_ASSIGNMENT_OVERLAP"))conflict("Staff already has an overlapping active ShiftAssignment");if(value.includes("WORKFORCE_SHIFT_ROLE_SESSION_INVALID"))conflict("Teacher Session is outside the Shift context");if(value.includes("WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_CONTEXT_INVALID"))conflict("RunningClass is outside the Shift context");if(value.includes("WORKFORCE_RUNNING_CLASS_TEACHER_CONFLICT"))conflict("RunningClass already has an active Teacher responsibility for this work date");if(value.includes("WORKFORCE_SHIFT_OWNER_RECONCILIATION_FAILED"))conflict("Learning Owner changed concurrently; reload planning and retry");if(value.includes("UNIQUE constraint failed: workforce_shift_leader_responsibilities.center_id"))conflict("Exactly one active Shift Leader is allowed per Center, Shift Template and work date");if(value.includes("UNIQUE constraint failed"))conflict("Operational Shift plan conflicts with current state");throw error;}
function weekControlGuard(centerId:CenterId,termWeekId:TermWeekId,decision:WorkforceWindowDecision):{sql:string;args:unknown[]}{
  const version=decision.controlVersion;
  return{sql:"NOT EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=? AND registration_locked=1) AND ((?=0 AND NOT EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=?)) OR EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=?))",args:[termWeekId,version,centerId,termWeekId,centerId,termWeekId,version]};
}
function planningLocked(reason?:string):never{throw new DomainError({code:ErrorCode.Conflict,message:"Workforce planning is locked for this TermWeek",category:"conflict",httpStatus:409,...(reason?{details:{reason}}:{})});}
function normalizeShiftAssignmentNote(value:unknown):string|null{if(value===undefined||value===null)return null;if(typeof value!=="string")invalid("Note ca làm must be a string");const note=value.trim();if(note.length>500)invalid("Note ca làm must be at most 500 characters");return note||null;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function forbidden(message:string):never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message,category:"forbidden",httpStatus:403});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function idempotencyConflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Idempotency key was already used with a different request",category:"conflict",httpStatus:409});}
async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
