import {parseCanonicalId,type CanonicalId} from '../../../platform/ids/canonical-id';
import {StaffMissionAssignmentError} from '../domain/staff-mission-assignment';

const fail=(code:string):never=>{throw new StaffMissionAssignmentError(code);};
const maxRows=500;
const sourceSql=`SELECT s.id session_id,s.staff_member_id,s.center_id,s.work_date,s.assignment_id,
 s.status,s.check_in_at,s.check_out_at,s.close_mutation_id,
 c.id correction_id,c.corrected_check_in_at,c.corrected_check_out_at,c.supersedes_correction_id,
 c.created_by_user_id correction_actor_id,c.created_at correction_created_at
 FROM workforce_timekeeping_sessions s
 LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=s.id
  AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id)
 WHERE s.staff_member_id=? AND s.center_id=? AND s.work_date BETWEEN ? AND ?
 ORDER BY s.id,c.id LIMIT ${maxRows+1}`;
const columns=['session_id','staff_member_id','center_id','work_date','assignment_id','status','check_in_at','check_out_at',
 'close_mutation_id','correction_id','corrected_check_in_at','corrected_check_out_at','supersedes_correction_id','correction_actor_id','correction_created_at'] as const;
type SourceRow=Record<typeof columns[number],string|null>;
function validDate(value:string){
 return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&
  new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
}
function instant(value:string|null){
 if(value===null||!Number.isFinite(Date.parse(value)))return fail('STAFF_MISSION_TIMEKEEPING_INVALID');
 return Date.parse(value);
}

/** Internal source evidence only. Not a public endpoint or permission grant.
 * Date and Center bounds must be supplied by an approved eligibility policy.
 * CLOSED is not itself proof of approved/paid work; no approved-hours total is inferred.
 * The returned assertion is required in the same atomic batch as any consumer write. */
export async function readStaffMissionTimekeepingEvidence(db:D1Database,scope:{
 staffMemberId:CanonicalId<'staff_member'>;centerId:CanonicalId<'center'>;fromDate:string;throughDate:string
}){
 const staff=parseCanonicalId<'staff_member'>(scope.staffMemberId),center=parseCanonicalId<'center'>(scope.centerId);
 if(!validDate(scope.fromDate)||!validDate(scope.throughDate)||scope.fromDate>scope.throughDate)
   return fail('STAFF_MISSION_TIMEKEEPING_SCOPE_INVALID');
 const args=[staff,center,scope.fromDate,scope.throughDate];
 const result=await db.prepare(sourceSql).bind(...args).all<SourceRow>();
 const rows=result.results;
 if(rows.length>maxRows)return fail('STAFF_MISSION_TIMEKEEPING_TOO_MANY_ROWS');
 const seen=new Set<string>();
 const evidence=rows.map(row=>{
   if(row.staff_member_id!==staff||row.center_id!==center||row.session_id===null||seen.has(row.session_id)||
      row.work_date===null||!validDate(row.work_date)||row.work_date<scope.fromDate||row.work_date>scope.throughDate)
     return fail('STAFF_MISSION_TIMEKEEPING_SOURCE_AMBIGUOUS');
   seen.add(row.session_id);
   const start=instant(row.check_in_at);
   if(row.status==='OPEN'){
     if(row.check_out_at!==null||row.close_mutation_id!==null||row.correction_id!==null)
       return fail('STAFF_MISSION_TIMEKEEPING_INVALID');
     return {sessionId:row.session_id,status:'OPEN' as const,workDate:row.work_date,recordedStart:row.check_in_at,
       recordedEnd:null,effectiveStart:row.check_in_at,effectiveEnd:null,correctionId:null};
   }
   if(row.status!=='CLOSED'||row.close_mutation_id===null||instant(row.check_out_at)<=start)
     return fail('STAFF_MISSION_TIMEKEEPING_INVALID');
   if(row.correction_id!==null&&(row.correction_actor_id===null||row.correction_created_at===null||
      instant(row.corrected_check_out_at)<=instant(row.corrected_check_in_at)))
     return fail('STAFF_MISSION_TIMEKEEPING_CORRECTION_INVALID');
   if(row.correction_id===null&&(row.corrected_check_in_at!==null||row.corrected_check_out_at!==null||
      row.supersedes_correction_id!==null||row.correction_actor_id!==null||row.correction_created_at!==null))
     return fail('STAFF_MISSION_TIMEKEEPING_CORRECTION_INVALID');
   return {sessionId:row.session_id,status:'CLOSED' as const,workDate:row.work_date,
     recordedStart:row.check_in_at,recordedEnd:row.check_out_at,
     effectiveStart:row.corrected_check_in_at??row.check_in_at,effectiveEnd:row.corrected_check_out_at??row.check_out_at,
     correctionId:row.correction_id};
 });
 // Compare every observed source column in deterministic order, not a client hash or
 // a duration-only snapshot. Any new session, closure or correction head invalidates it.
 const expected=JSON.stringify(rows.map(row=>columns.map(key=>row[key])));
 const assertion=db.prepare(`WITH observed AS (${sourceSql}),
 actual AS (SELECT json_group_array(json_array(${columns.join(',')})) AS rows_json FROM observed)
 SELECT CASE WHEN rows_json=json(?) THEN 1 ELSE json_extract('!','$') END AS guard_ok FROM actual`)
   .bind(...args,expected);
 return {evidence,assertion};
}
