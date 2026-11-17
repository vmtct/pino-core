import { observedAll, observedFirst, type PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";
import { parseShiftCoverageSource, type ShiftAssignmentId, type ShiftCoverageMode, type ShiftTimeBasis } from "../domain/shift-operations";

export interface EffectiveWorkWindow {
  startsLocal: string;
  endsLocal: string;
  sourceType: "SHIFT_TEMPLATE" | "SESSION" | "CUSTOM_RANGE";
  sourceIds: string[];
}

export interface EffectiveWorkProjection {
  assignmentId: ShiftAssignmentId;
  timeBasis: ShiftTimeBasis;
  coverageMode: ShiftCoverageMode;
  windows: EffectiveWorkWindow[];
  reconciliationRequired: boolean;
}

export interface AssignmentTimingRow {
  id:string; work_date:string; shift_template_id:string; time_basis:ShiftTimeBasis; coverage_mode:ShiftCoverageMode;
  effective_start_local:string|null; effective_end_local:string|null; coverage_source_json:string|null;
  start_local_time:string; end_local_time:string;
}
export interface SessionTimingRow { id:string; scheduled_starts_local:string; scheduled_ends_local:string; status:string }

export class WorkforceEffectiveWorkWindowService {
  constructor(private readonly db:D1Database,private readonly readSet?:PayrollSourceReadSet) {}

  async resolve(assignmentId:ShiftAssignmentId):Promise<EffectiveWorkProjection>{
    const assignment=await observedFirst<AssignmentTimingRow>(this.db,this.readSet,{sql:`SELECT a.id,a.work_date,a.shift_template_id,a.time_basis,a.coverage_mode,a.effective_start_local,a.effective_end_local,a.coverage_source_json,t.start_local_time,t.end_local_time
      FROM workforce_shift_assignments a JOIN workforce_shift_templates t ON t.id=a.shift_template_id WHERE a.id=?`,columns:["id","work_date","shift_template_id","time_basis","coverage_mode","effective_start_local","effective_end_local","coverage_source_json","start_local_time","end_local_time"]},[assignmentId]);
    if(!assignment)throw new Error("ShiftAssignment not found");
    if((assignment.effective_start_local&&assignment.effective_end_local)||assignment.time_basis==="SHIFT_TEMPLATE")return projectEffectiveWorkWindow(assignmentId,assignment,[]);
    const sessions=(await observedAll<SessionTimingRow>(this.db,this.readSet,{sql:`SELECT s.id,s.scheduled_starts_local,s.scheduled_ends_local,s.status
      FROM workforce_shift_role_assignments r JOIN sessions s ON s.id=r.target_id
      WHERE r.shift_assignment_id=? AND r.status='ACTIVE' AND r.role_type='TEACHER'
      ORDER BY s.scheduled_starts_local,s.scheduled_ends_local,s.id`,columns:["id","scheduled_starts_local","scheduled_ends_local","status"]},[assignmentId])).results;
    return projectEffectiveWorkWindow(assignmentId,assignment,sessions);
  }
}

/** Shared deterministic window projection for single-day and range reads. */
export function projectEffectiveWorkWindow(assignmentId:ShiftAssignmentId,assignment:AssignmentTimingRow,sessions:readonly SessionTimingRow[]):EffectiveWorkProjection{
  if(assignment.effective_start_local&&assignment.effective_end_local){
    const source=coverageSourceIds(assignment.coverage_source_json);
    return{assignmentId,timeBasis:assignment.time_basis,coverageMode:assignment.coverage_mode,windows:[{
      startsLocal:assignment.effective_start_local,endsLocal:assignment.effective_end_local,
      sourceType:assignment.coverage_mode==="CUSTOM_RANGE"?"CUSTOM_RANGE":assignment.coverage_mode==="CLASSROOM_TIME"?"SESSION":"SHIFT_TEMPLATE",
      sourceIds:source.length?source:[assignment.shift_template_id],
    }],reconciliationRequired:false};
  }
  if(assignment.time_basis==="SHIFT_TEMPLATE"){
    return{assignmentId,timeBasis:assignment.time_basis,coverageMode:assignment.coverage_mode??"FULL_SHIFT",windows:[{
      startsLocal:`${assignment.work_date}T${assignment.start_local_time}:00`,
      endsLocal:`${assignment.work_date}T${assignment.end_local_time}:00`,
      sourceType:"SHIFT_TEMPLATE",sourceIds:[assignment.shift_template_id],
    }],reconciliationRequired:false};
  }
  return{assignmentId,timeBasis:assignment.time_basis,coverageMode:assignment.coverage_mode??"CLASSROOM_TIME",...projectTeachingSessionWindows(sessions)};
}

export function projectTeachingSessionWindows(
  sessions: ReadonlyArray<{ id:string; scheduled_starts_local:string; scheduled_ends_local:string; status:string }>,
): Pick<EffectiveWorkProjection,"windows"|"reconciliationRequired"> {
  const activeSessions=sessions.filter((session)=>session.status!=="CANCELLED");
  const windows=coalesceTeachingWindows(activeSessions.map((session)=>({
    startsLocal:session.scheduled_starts_local,
    endsLocal:session.scheduled_ends_local,
    sourceType:"SESSION" as const,
    sourceIds:[session.id],
  })));
  return{
    windows,
    reconciliationRequired:windows.length===0||sessions.some((session)=>session.status==="CANCELLED"),
  };
}

export function coalesceTeachingWindows(input:EffectiveWorkWindow[]):EffectiveWorkWindow[]{
  const sorted=[...input].sort((a,b)=>a.startsLocal.localeCompare(b.startsLocal)||a.endsLocal.localeCompare(b.endsLocal));
  const output:EffectiveWorkWindow[]=[];
  for(const item of sorted){
    if(item.endsLocal<item.startsLocal)throw new Error("Effective work window end precedes start");
    const previous=output.at(-1);
    if(previous&&item.startsLocal<=previous.endsLocal){
      previous.endsLocal=previous.endsLocal>=item.endsLocal?previous.endsLocal:item.endsLocal;
      previous.sourceIds=[...new Set([...previous.sourceIds,...item.sourceIds])];
      continue;
    }
    output.push({...item,sourceIds:[...item.sourceIds]});
  }
  return output;
}

function coverageSourceIds(raw: string | null): string[] {
  const source = parseShiftCoverageSource(raw);
  if (!source) return [];
  const sessionIds = Array.isArray(source.sessionIds)
    ? source.sessionIds.filter((id): id is string => typeof id === "string")
    : [];
  const shiftTemplateIds = typeof source.shiftTemplateId === "string" ? [source.shiftTemplateId] : [];
  return [...new Set([...sessionIds, ...shiftTemplateIds])];
}

export function teachingSessionTimeBasisAllowed(input:{hasFrontDesk:boolean;teacherCount:number}):boolean{
  return !input.hasFrontDesk&&input.teacherCount>0;
}
