import type {RequestContext} from '../../../app/request-context';
import {parseCanonicalId} from '../../../platform/ids/canonical-id';
import {StaffMissionAssignmentError} from '../domain/staff-mission-assignment';

// Identity and affiliation evidence only. The caller must independently authorize the
// operation and Center policy; neither an active link nor membership is an ACL grant.
const query=`SELECT u.id actor_id,s.id staff_id,l.person_id,c.id center_id,
 m.id membership_id,m.version membership_version
 FROM access_users u JOIN workforce_staff_members s ON s.id=u.staff_member_id
 JOIN person_staff_member_links l ON l.staff_member_id=s.id
 JOIN persons p ON p.id=l.person_id
 JOIN centers c ON c.id=? AND c.status='active'
 LEFT JOIN workforce_staff_center_memberships m ON m.staff_member_id=s.id AND m.center_id=c.id AND m.status='ACTIVE'
 WHERE u.id=? AND u.status='active' AND s.status='active'`;
interface Row {actor_id:string;staff_id:string;person_id:string;center_id:string;membership_id:string|null;membership_version:number|null}
const fail=():never=>{throw new StaffMissionAssignmentError('STAFF_MISSION_IDENTITY_PROOF_UNAVAILABLE');};

export async function prepareStaffMissionIdentityCommitProof(db:D1Database,ctx:RequestContext,input:{
 centerId:string;expectedStaffId:string;expectedPersonId:string;
}){
 if(ctx.actor?.actorType!=='user'||ctx.actor.support)return fail();
 const actor=parseCanonicalId<'access_user'>(ctx.actor.actorId);
 const center=parseCanonicalId<'center'>(input.centerId);
 const staff=parseCanonicalId<'staff_member'>(input.expectedStaffId);
 const person=parseCanonicalId<'person'>(input.expectedPersonId);
 const args=[center,actor];
 const result=await db.prepare(query).bind(...args).all<Row>();
 if(result.results.length!==1)return fail();
 const row=result.results[0]!;
 if(row.actor_id!==actor||row.center_id!==center||row.staff_id!==staff||row.person_id!==person)return fail();
 if(row.membership_id===null?row.membership_version!==null:
   (!Number.isSafeInteger(row.membership_version)||row.membership_version!<1))return fail();
 const membershipId=row.membership_id===null?null:parseCanonicalId<'staff_center_membership'>(row.membership_id);
 const assertion=db.prepare(`WITH observed AS (${query})
 SELECT CASE WHEN (SELECT COUNT(*) FROM observed)=1 AND EXISTS(
 SELECT 1 FROM observed WHERE actor_id=? AND staff_id=? AND person_id=? AND center_id=?
 AND membership_id IS ? AND membership_version IS ?)
 THEN 1 ELSE json_extract('!','$') END AS identity_guard_ok`)
 .bind(...args,actor,staff,person,center,membershipId,row.membership_version);
 return {actorId:actor,staffMemberId:staff,personId:person,centerId:center,
   affiliation:membershipId===null?null:{id:membershipId,version:row.membership_version!},assertion};
}
