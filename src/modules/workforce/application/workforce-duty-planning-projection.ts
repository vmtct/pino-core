import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type {
  StaffDutyBoardDeliveryContext,
  StaffDutyBoardDeliveryContextProvider,
} from "../../delivery/application/staff-duty-board-context-provider";
import type { SessionId } from "../../delivery/domain/session";
import type { RunningClassId } from "../../delivery/domain/topology";
import type { WorkforceOperationalSpaceTargetResolver } from "./operational-space-target-resolver";

export interface WorkforceDutyPlanningResponsibilitySession {
  id: CanonicalId<"session">;
  rootSessionId: CanonicalId<"session">;
  learningSpaceId: CanonicalId<"learning_space">;
  learningSpaceDisplayName: string;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
}

export interface WorkforceDutyPlanningResponsibility {
  id: CanonicalId<"running_class_responsibility">;
  shiftAssignmentId: CanonicalId<"shift_assignment">;
  staffMemberId: CanonicalId<"staff_member">;
  staffDisplayLabel: string;
  workDate: string;
  shift: {
    id: CanonicalId<"shift_template">;
    displayLabel: string;
    startLocalTime: string;
    endLocalTime: string;
  };
  roleType: "TEACHER" | "TEACHING_ASSISTANT";
  runningClass: { id: CanonicalId<"running_class">; displayName: string | null };
  sessions: WorkforceDutyPlanningResponsibilitySession[];
}

export interface WorkforceDutyPlanningSpaceSource {
  responsibilityId: CanonicalId<"running_class_responsibility">;
  roleType: "TEACHER" | "TEACHING_ASSISTANT";
  runningClassId: CanonicalId<"running_class">;
  runningClassDisplayName: string | null;
  rootSessionId: CanonicalId<"session">;
  sessionId: CanonicalId<"session">;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
}

export interface WorkforceDutyPlanningSpaceGroup {
  shiftAssignmentId: CanonicalId<"shift_assignment">;
  staffMemberId: CanonicalId<"staff_member">;
  staffDisplayLabel: string;
  workDate: string;
  space: { id: CanonicalId<"learning_space">; displayName: string };
  duties: Array<{
    dutyInstanceId: CanonicalId<"staff_duty_instance">;
    definitionRef: string;
    sources: WorkforceDutyPlanningSpaceSource[];
  }>;
}

export type WorkforceDutyPlanningWarning =
  | {
      code: "LEGACY_TEACHER_AUTHORITY_MISMATCH";
      workDate: string;
      runningClassId: CanonicalId<"running_class">;
      sessionId: CanonicalId<"session">;
      runningClassStaffMemberId: CanonicalId<"staff_member">;
      legacySessionStaffMemberId: CanonicalId<"staff_member">;
    }
  | {
      code: "HANDOFF_REPLACEMENT";
      workDate: string;
      shiftAssignmentId: CanonicalId<"shift_assignment">;
      replacesAssignmentId: CanonicalId<"shift_assignment">;
      staffMemberId: CanonicalId<"staff_member">;
    };

export interface WorkforceDutyPlanningProjection {
  responsibilities: WorkforceDutyPlanningResponsibility[];
  spaceGroups: WorkforceDutyPlanningSpaceGroup[];
  warnings: WorkforceDutyPlanningWarning[];
}

interface ResponsibilityRow {
  responsibility_id:string;shift_assignment_id:string;staff_member_id:string;staff_display_label:string;work_date:string;
  shift_template_id:string;shift_display_label:string;start_local_time:string;end_local_time:string;role_type:"TEACHER"|"TEACHING_ASSISTANT";
  running_class_id:string;
}
interface DutyRow {
  duty_instance_id:string;shift_assignment_id:string;staff_member_id:string;staff_display_label:string;work_date:string;definition_ref:string;
  learning_space_id:string;source_id:string|null;responsibility_id:string|null;role_type:"TEACHER"|"TEACHING_ASSISTANT"|null;
  running_class_id:string|null;root_session_id:string|null;session_id:string|null;
}
interface LegacyTeacherRow { work_date:string;session_id:string;legacy_session_staff_member_id:string }
interface HandoffRow { work_date:string;shift_assignment_id:string;replaces_assignment_id:string;staff_member_id:string }

export class WorkforceDutyPlanningProjectionService {
  constructor(
    private readonly db:D1Database,
    private readonly delivery:StaffDutyBoardDeliveryContextProvider,
    private readonly operationalSpaces:WorkforceOperationalSpaceTargetResolver,
  ) {}

  async project(input:{centerId:CenterId;startDate:string;endDate:string}):Promise<WorkforceDutyPlanningProjection>{
    const [responsibilityRows,dutyRows,legacyTeacherRows,handoffRows]=await Promise.all([
      this.db.prepare(`SELECT
        r.id responsibility_id,a.id shift_assignment_id,a.staff_member_id,sm.display_label staff_display_label,a.work_date,
        t.id shift_template_id,t.display_label shift_display_label,t.start_local_time,t.end_local_time,r.role_type,r.running_class_id
        FROM workforce_running_class_responsibilities r
        JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id
        JOIN workforce_shift_templates t ON t.id=a.shift_template_id
        JOIN workforce_staff_members sm ON sm.id=a.staff_member_id
        WHERE a.center_id=? AND a.work_date BETWEEN ? AND ? AND a.status='ACTIVE' AND r.status='ACTIVE'
        ORDER BY a.work_date,t.start_local_time,sm.display_label,r.id`)
        .bind(input.centerId,input.startDate,input.endDate).all<ResponsibilityRow>(),
      this.db.prepare(`SELECT
        d.id duty_instance_id,d.shift_assignment_id,d.staff_member_id,sm.display_label staff_display_label,d.work_date,d.definition_ref,
        d.target_id learning_space_id,src.id source_id,src.responsibility_id,r.role_type,
        src.running_class_id,src.root_session_id,src.session_id
        FROM workforce_staff_duty_instances d
        JOIN workforce_shift_assignments a ON a.id=d.shift_assignment_id
        JOIN workforce_staff_members sm ON sm.id=d.staff_member_id
        LEFT JOIN workforce_staff_duty_instance_sources src ON src.duty_instance_id=d.id
        LEFT JOIN workforce_running_class_responsibilities r ON r.id=src.responsibility_id
        WHERE d.center_id=? AND d.work_date BETWEEN ? AND ? AND a.status='ACTIVE'
        ORDER BY d.work_date,sm.display_label,d.id,src.id`)
        .bind(input.centerId,input.startDate,input.endDate).all<DutyRow>(),
      this.db.prepare(`SELECT a.work_date,legacy.target_id session_id,a.staff_member_id legacy_session_staff_member_id
        FROM workforce_shift_role_assignments legacy
        JOIN workforce_shift_assignments a ON a.id=legacy.shift_assignment_id
        WHERE legacy.role_type='TEACHER' AND legacy.target_type='SESSION' AND legacy.status='ACTIVE'
          AND a.center_id=? AND a.work_date BETWEEN ? AND ? AND a.status='ACTIVE'
        ORDER BY a.work_date,legacy.target_id,a.staff_member_id,legacy.id`)
        .bind(input.centerId,input.startDate,input.endDate).all<LegacyTeacherRow>(),
      this.db.prepare(`SELECT work_date,id shift_assignment_id,replaces_assignment_id,staff_member_id
        FROM workforce_shift_assignments
        WHERE center_id=? AND work_date BETWEEN ? AND ? AND status='ACTIVE' AND replaces_assignment_id IS NOT NULL
        ORDER BY work_date,id`)
        .bind(input.centerId,input.startDate,input.endDate).all<HandoffRow>(),
    ]);

    const normalizedResponsibilities=responsibilityRows.results.map((row)=>({
      row,
      runningClassId:parseCanonicalId<"running_class">(row.running_class_id),
    }));
    const normalizedDuties=dutyRows.results.map((row)=>({
      row,
      learningSpaceId:parseCanonicalId<"learning_space">(row.learning_space_id),
      runningClassId:row.running_class_id?parseCanonicalId<"running_class">(row.running_class_id) as RunningClassId:null,
      rootSessionId:row.root_session_id?parseCanonicalId<"session">(row.root_session_id) as SessionId:null,
      sessionId:row.session_id?parseCanonicalId<"session">(row.session_id) as SessionId:null,
    }));
    const legacySessionIds=legacyTeacherRows.results.map((row)=>parseCanonicalId<"session">(row.session_id) as SessionId);
    const operationalResolutions=await Promise.all(normalizedResponsibilities.map(({row})=>
      this.operationalSpaces.resolve(parseCanonicalId<"running_class_responsibility">(row.responsibility_id)),
    ));
    const operationalByResponsibility=new Map(operationalResolutions.map((resolution)=>[resolution.responsibilityId,resolution]));
    const operationalTargets=operationalResolutions.flatMap((resolution)=>resolution.targets);

    const [windowContext,explicitContext]=await Promise.all([
      this.delivery.resolvePlanningWindow({
        centerId:input.centerId,
        runningClassIds:normalizedResponsibilities.map(({runningClassId})=>runningClassId),
        startDate:input.startDate,
        endDate:input.endDate,
      }),
      this.delivery.resolve({
        learningSpaceIds:[
          ...normalizedDuties.map(({learningSpaceId})=>learningSpaceId),
          ...operationalTargets.map((target)=>target.learningSpaceId),
        ],
        runningClassIds:normalizedDuties.flatMap(({runningClassId})=>runningClassId?[runningClassId]:[]),
        sessionIds:[
          ...normalizedDuties.flatMap(({sessionId,rootSessionId})=>[...(sessionId?[sessionId]:[]),...(rootSessionId?[rootSessionId]:[])]),
          ...operationalTargets.map((target)=>target.sessionId),
          ...legacySessionIds,
        ],
      }),
    ]);
    const context=mergeContexts(windowContext,explicitContext);
    const spaces=new Map(context.learningSpaces.map((row)=>[row.id,row]));
    const runningClasses=new Map(context.runningClasses.map((row)=>[row.id,row]));
    const sessions=new Map(context.sessions.map((row)=>[row.id,row]));

    const responsibilities:WorkforceDutyPlanningResponsibility[]=normalizedResponsibilities.map(({row,runningClassId})=>{
      const runningClass=runningClasses.get(runningClassId);
      if(!runningClass) invalidProjection("RunningClass Delivery context is unavailable");
      const responsibilityId=parseCanonicalId<"running_class_responsibility">(row.responsibility_id);
      const resolution=operationalByResponsibility.get(responsibilityId);
      if(!resolution||resolution.runningClassId!==runningClassId) invalidProjection("Operational responsibility lineage is unavailable");
      const eligible=resolution.targets
        .map((target)=>{
          const learningSpace=spaces.get(target.learningSpaceId);
          if(!learningSpace) invalidProjection("Responsibility Session Space context is unavailable");
          return {
            id:target.sessionId,
            rootSessionId:target.rootSessionId,
            learningSpaceId:target.learningSpaceId,
            learningSpaceDisplayName:learningSpace.displayName,
            scheduledStartsLocal:target.scheduledStartsLocal,
            scheduledEndsLocal:target.scheduledEndsLocal,
          };
        })
        .sort((a,b)=>`${a.scheduledStartsLocal}:${a.id}`.localeCompare(`${b.scheduledStartsLocal}:${b.id}`));
      return {
        id:parseCanonicalId<"running_class_responsibility">(row.responsibility_id),
        shiftAssignmentId:parseCanonicalId<"shift_assignment">(row.shift_assignment_id),
        staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),
        staffDisplayLabel:row.staff_display_label,
        workDate:row.work_date,
        shift:{id:parseCanonicalId<"shift_template">(row.shift_template_id),displayLabel:row.shift_display_label,startLocalTime:row.start_local_time,endLocalTime:row.end_local_time},
        roleType:row.role_type,
        runningClass:{id:runningClassId,displayName:runningClass.operationalName||null},
        sessions:eligible,
      };
    });

    const groupMap=new Map<string,WorkforceDutyPlanningSpaceGroup>();
    const dutyMap=new Map<string,WorkforceDutyPlanningSpaceGroup["duties"][number]>();
    for(const {row,learningSpaceId,runningClassId,sessionId} of normalizedDuties){
      const space=spaces.get(learningSpaceId);
      if(!space) invalidProjection("Duty Space Delivery context is unavailable");
      const groupKey=`${row.shift_assignment_id}:${row.learning_space_id}`;
      let group=groupMap.get(groupKey);
      if(!group){
        group={
          shiftAssignmentId:parseCanonicalId<"shift_assignment">(row.shift_assignment_id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),
          staffDisplayLabel:row.staff_display_label,workDate:row.work_date,
          space:{id:learningSpaceId,displayName:space.displayName},duties:[],
        };
        groupMap.set(groupKey,group);
      }
      let duty=dutyMap.get(row.duty_instance_id);
      if(!duty){
        duty={dutyInstanceId:parseCanonicalId<"staff_duty_instance">(row.duty_instance_id),definitionRef:row.definition_ref,sources:[]};
        dutyMap.set(row.duty_instance_id,duty);group.duties.push(duty);
      }
      if(row.source_id&&row.responsibility_id&&row.role_type&&runningClassId&&row.root_session_id&&sessionId){
        const runningClass=runningClasses.get(runningClassId),session=sessions.get(sessionId);
        if(!runningClass||!session) invalidProjection("Duty source Delivery provenance is unavailable");
        duty.sources.push({
          responsibilityId:parseCanonicalId<"running_class_responsibility">(row.responsibility_id),roleType:row.role_type,
          runningClassId,runningClassDisplayName:runningClass.operationalName||null,
          rootSessionId:parseCanonicalId<"session">(row.root_session_id),sessionId,
          scheduledStartsLocal:session.scheduledStartsLocal,scheduledEndsLocal:session.scheduledEndsLocal,
        });
      }
    }

    const legacyBySession=new Map<string,LegacyTeacherRow[]>();
    for(const row of legacyTeacherRows.results){
      const rows=legacyBySession.get(row.session_id)??[];rows.push(row);legacyBySession.set(row.session_id,rows);
    }
    const mismatchWarnings:WorkforceDutyPlanningWarning[]=[];
    const mismatchKeys=new Set<string>();
    for(const {row,runningClassId} of normalizedResponsibilities){
      if(row.role_type!=="TEACHER") continue;
      for(const session of context.sessions){
        if(session.runningClassId!==runningClassId||session.localDate!==row.work_date||session.status==="CANCELLED") continue;
        for(const legacy of legacyBySession.get(session.id)??[]){
          if(legacy.work_date!==row.work_date||legacy.legacy_session_staff_member_id===row.staff_member_id) continue;
          const key=`${row.work_date}:${runningClassId}:${session.id}:${row.staff_member_id}:${legacy.legacy_session_staff_member_id}`;
          if(mismatchKeys.has(key)) continue;mismatchKeys.add(key);
          mismatchWarnings.push({
            code:"LEGACY_TEACHER_AUTHORITY_MISMATCH",workDate:row.work_date,runningClassId,sessionId:session.id,
            runningClassStaffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),
            legacySessionStaffMemberId:parseCanonicalId<"staff_member">(legacy.legacy_session_staff_member_id),
          });
        }
      }
    }
    const warnings:WorkforceDutyPlanningWarning[]=[
      ...mismatchWarnings,
      ...handoffRows.results.map((row)=>({
        code:"HANDOFF_REPLACEMENT" as const,workDate:row.work_date,shiftAssignmentId:parseCanonicalId<"shift_assignment">(row.shift_assignment_id),
        replacesAssignmentId:parseCanonicalId<"shift_assignment">(row.replaces_assignment_id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),
      })),
    ];
    return{responsibilities,spaceGroups:[...groupMap.values()],warnings};
  }
}

function mergeContexts(...contexts:StaffDutyBoardDeliveryContext[]):StaffDutyBoardDeliveryContext{
  return{
    learningSpaces:mergeById(contexts.flatMap((context)=>context.learningSpaces)),
    runningClasses:mergeById(contexts.flatMap((context)=>context.runningClasses)),
    sessions:mergeById(contexts.flatMap((context)=>context.sessions)),
  };
}
function mergeById<T extends {id:string}>(values:readonly T[]):T[]{return [...new Map(values.map((value)=>[value.id,value])).values()];}
function invalidProjection(message:string):never{
  throw new DomainError({code:ErrorCode.WorkforceTimekeepingConflict,message,category:"conflict",httpStatus:409});
}
