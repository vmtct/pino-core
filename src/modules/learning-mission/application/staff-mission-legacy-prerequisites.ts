import {parseCanonicalId,type CanonicalId} from '../../../platform/ids/canonical-id';
import {StaffMissionAssignmentError} from '../domain/staff-mission-assignment';

const fail=(code:string):never=>{throw new StaffMissionAssignmentError(code);};
const columns=['version_id','module_id','module_status','version_status','version_code','published_at',
 'assignment_id','assignment_staff_id','assignment_status','completed_at','qualification_id','qualification_staff_id',
 'qualification_code','qualification_status','granted_at','expires_at','revoked_at','granted_by_user_id'] as const;
type Row=Record<typeof columns[number],string|null>;
const query=`SELECT v.id version_id,m.id module_id,m.status module_status,v.status version_status,
 v.qualification_code version_code,v.published_at,a.id assignment_id,a.staff_member_id assignment_staff_id,
 a.status assignment_status,a.completed_at,q.id qualification_id,q.staff_member_id qualification_staff_id,
 q.qualification_code,q.status qualification_status,q.granted_at,q.expires_at,q.revoked_at,q.granted_by_user_id
 FROM workforce_training_module_versions v JOIN workforce_training_modules m ON m.id=v.module_id
 LEFT JOIN workforce_training_assignments a ON a.module_version_id=v.id AND a.staff_member_id=?
 LEFT JOIN workforce_staff_qualifications q ON q.source_assignment_id=a.id
 WHERE v.id IN (SELECT value FROM json_each(?)) ORDER BY v.id,a.id,q.id`;
function date(value:string|null):number{
 if(value===null||!Number.isFinite(Date.parse(value)))return fail('STAFF_MISSION_PREREQUISITE_PROVENANCE_INVALID');
 return Date.parse(value);
}

/** Internal legacy evidence reader only. Required module-version IDs must originate
 * in an explicit, approved Mission-to-legacy mapping; never from code/name inference
 * or client claims. No Center eligibility, external awards or new Mission qualification
 * issuance is implied. The caller must include assertion in the atomic write. */
export async function readStaffMissionLegacyPrerequisites(db:D1Database,input:{
 staffMemberId:CanonicalId<'staff_member'>;
 requiredLegacyVersionIds:readonly CanonicalId<'workforce_training_module_version'>[];
},clock:()=>Date=()=>new Date()){
 const staff=parseCanonicalId<'staff_member'>(input.staffMemberId);
 if(!Array.isArray(input.requiredLegacyVersionIds)||input.requiredLegacyVersionIds.length>30)
   return fail('STAFF_MISSION_PREREQUISITE_POLICY_INVALID');
 const raw:readonly unknown[]=input.requiredLegacyVersionIds;
 const ids=raw.map(v=>{
   if(typeof v!=='string')return fail('STAFF_MISSION_PREREQUISITE_POLICY_INVALID');
   return parseCanonicalId<'workforce_training_module_version'>(v);
 }).sort();
 if(new Set(ids).size!==ids.length)return fail('STAFF_MISSION_PREREQUISITE_POLICY_INVALID');
 const now=clock().getTime();
 if(!Number.isFinite(now))return fail('STAFF_MISSION_PREREQUISITE_CLOCK_INVALID');
 const args=[staff,JSON.stringify(ids)];
 const result=await db.prepare(query).bind(...args).all<Row>();
 const rows=result.results;
 if(rows.length!==ids.length)return fail('STAFF_MISSION_PREREQUISITE_SOURCE_MISSING');
 const evidence=rows.map((row,index)=>{
   if(row.version_id!==ids[index]||row.module_status!=='PUBLISHED'||row.version_status!=='PUBLISHED'||
      row.assignment_staff_id!==staff||row.qualification_staff_id!==staff||row.assignment_status!=='COMPLETED'||
      row.qualification_status!=='ACTIVE'||row.revoked_at!==null||!row.version_code||
      row.version_code!==row.qualification_code||!row.assignment_id||!row.qualification_id||!row.granted_by_user_id)
     return fail('STAFF_MISSION_PREREQUISITE_REQUIRED');
   const published=date(row.published_at),completed=date(row.completed_at),granted=date(row.granted_at);
   if(published>completed||completed>granted||granted>now||
      (row.expires_at!==null&&date(row.expires_at)<=now))
     return fail('STAFF_MISSION_PREREQUISITE_EXPIRED_OR_INVALID');
   return {legacyModuleVersionId:row.version_id,sourceAssignmentId:row.assignment_id,qualificationId:row.qualification_id,
     qualificationCode:row.qualification_code,grantedAt:row.granted_at,expiresAt:row.expires_at};
 });
 const expected=JSON.stringify(rows.map(row=>columns.map(key=>row[key])));
 const assertion=db.prepare(`WITH observed AS (${query}),
 actual AS (SELECT json_group_array(json_array(${columns.join(',')})) AS rows_json FROM observed)
 SELECT CASE WHEN rows_json=json(?) AND NOT EXISTS(
 SELECT 1 FROM observed WHERE expires_at IS NOT NULL AND
 (julianday(expires_at) IS NULL OR julianday(expires_at)<=julianday('now')))
 THEN 1 ELSE json_extract('!','$') END AS guard_ok FROM actual`).bind(...args,expected);
 return {evidence,assertion};
}
