import type { ShiftAssignmentId, ShiftTimeBasis } from "../domain/shift-operations";

export interface EffectiveWorkWindow {
  startsLocal: string;
  endsLocal: string;
  sourceType: "SHIFT_TEMPLATE" | "SESSION";
  sourceIds: string[];
}

export interface EffectiveWorkProjection {
  assignmentId: ShiftAssignmentId;
  timeBasis: ShiftTimeBasis;
  windows: EffectiveWorkWindow[];
  reconciliationRequired: boolean;
}

interface AssignmentTimingRow {
  id:string; work_date:string; shift_template_id:string; time_basis:ShiftTimeBasis;
  start_local_time:string; end_local_time:string;
}
interface SessionTimingRow { id:string; scheduled_starts_local:string; scheduled_ends_local:string; status:string }

export class WorkforceEffectiveWorkWindowService {
  constructor(private readonly db:D1Database) {}

  async resolve(assignmentId:ShiftAssignmentId):Promise<EffectiveWorkProjection>{
    const assignment=await this.db.prepare(`SELECT a.id,a.work_date,a.shift_template_id,a.time_basis,t.start_local_time,t.end_local_time
      FROM workforce_shift_assignments a JOIN workforce_shift_templates t ON t.id=a.shift_template_id WHERE a.id=?`)
      .bind(assignmentId).first<AssignmentTimingRow>();
    if(!assignment)throw new Error("ShiftAssignment not found");
    if(assignment.time_basis==="SHIFT_TEMPLATE"){
      return{assignmentId,timeBasis:assignment.time_basis,windows:[{
        startsLocal:`${assignment.work_date}T${assignment.start_local_time}:00`,
        endsLocal:`${assignment.work_date}T${assignment.end_local_time}:00`,
        sourceType:"SHIFT_TEMPLATE",sourceIds:[assignment.shift_template_id],
      }],reconciliationRequired:false};
    }
    const sessions=(await this.db.prepare(`SELECT s.id,s.scheduled_starts_local,s.scheduled_ends_local,s.status
      FROM workforce_shift_role_assignments r JOIN sessions s ON s.id=r.target_id
      WHERE r.shift_assignment_id=? AND r.status='ACTIVE' AND r.role_type='TEACHER'
      ORDER BY s.scheduled_starts_local,s.scheduled_ends_local,s.id`).bind(assignmentId).all<SessionTimingRow>()).results;
    const projection=projectTeachingSessionWindows(sessions);
    return{assignmentId,timeBasis:assignment.time_basis,...projection};
  }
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

export function teachingSessionTimeBasisAllowed(input:{hasFrontDesk:boolean;teacherCount:number}):boolean{
  return !input.hasFrontDesk&&input.teacherCount>0;
}