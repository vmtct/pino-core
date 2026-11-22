/** PAP-2153 / PAP-8: selected-Center learner World subject, not staff eligibility. */
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export const eligibleAvatarWorldLearnerSql = [
  "SELECT sp.id AS student_profile_id, ps.person_id, ps.version AS self_version, a.version AS affiliation_version",
  "FROM pinoria_selfs ps JOIN person_student_profile_links link ON link.person_id=ps.person_id",
  "JOIN student_profile_identity_view sp ON sp.id=link.student_profile_id",
  "JOIN student_center_affiliations a ON a.student_profile_id=sp.id",
  "JOIN centers c ON c.id=a.center_id",
  "WHERE ps.id=? AND a.center_id=? AND ps.status='ACTIVE' AND sp.status='ACTIVE' AND c.status='active'"
].join(" ");

export async function resolveAvatarWorldLearner(db:D1Database,selfId:CanonicalId<"pinoria_self">,centerId:CanonicalId<"center">){
  const result=await db.prepare(eligibleAvatarWorldLearnerSql).bind(selfId,centerId).all<{student_profile_id:string;person_id:string;self_version:number;affiliation_version:number}>();
  if(result.results.length!==1)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Avatar has no eligible learner in the selected Center",category:"forbidden",httpStatus:403});
  const row=result.results[0]!;
  return {selfId,centerId,studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),personId:parseCanonicalId<"person">(row.person_id),selfVersion:row.self_version,affiliationVersion:row.affiliation_version};
}

export type AvatarWorldSubject=Awaited<ReturnType<typeof resolveAvatarWorldLearner>>;
const exactSubjectSql="EXISTS (SELECT 1 FROM ("+eligibleAvatarWorldLearnerSql+") AS current WHERE current.student_profile_id=? AND current.person_id=? AND current.self_version=? AND current.affiliation_version=?)";
function subjectBindings(s:AvatarWorldSubject){return [s.selfId,s.centerId,s.studentProfileId,s.personId,s.selfVersion,s.affiliationVersion] as const;}
export type WorldScopedCommandTarget=
 |{kind:"grant";worldId:CanonicalId<"pinoria_world">;expectedVersion:number}
 |{kind:"configure";instanceId:CanonicalId<"pinoria_world_instance">;expectedVersion:number};
/** Include both statements in the same D1 batch as the command AND audit append.
 * A false proof binds expected_version=0, rejected by the existing assertion CHECK.
 * No new assertion kind, schema, ACL grant or transport admission.
 */
export function prepareAvatarWorldScopeGuard(db:D1Database,subject:AvatarWorldSubject,target:WorldScopedCommandTarget,writeToken:string){
 if(!Number.isSafeInteger(target.expectedVersion)||target.expectedVersion<1)throw new DomainError({code:ErrorCode.InvalidInput,message:"Expected version is invalid",category:"validation",httpStatus:400});
 const grant=target.kind==="grant",id=grant?target.worldId:target.instanceId;
 const constraint=grant?
 "EXISTS(SELECT 1 FROM pinoria_worlds w WHERE w.id=? AND w.version=? AND w.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM pinoria_world_instances wi WHERE wi.student_profile_id=? AND wi.world_id=w.id AND wi.status<>'REVOKED'))":
 "EXISTS(SELECT 1 FROM pinoria_world_instances wi WHERE wi.id=? AND wi.version=? AND wi.student_profile_id=? AND wi.status<>'REVOKED')";
 const assertion=db.prepare("INSERT INTO pinoria_world_write_assertions(write_token,subject_kind,subject_id,expected_version) SELECT ?,?,?,CASE WHEN "+exactSubjectSql+" AND "+constraint+" THEN ? ELSE 0 END").bind(writeToken,grant?"WORLD_DELETE":"INSTANCE_ACTIVE",id,...subjectBindings(subject),id,target.expectedVersion,subject.studentProfileId,target.expectedVersion);
 const clear=db.prepare("DELETE FROM pinoria_world_write_assertions WHERE write_token=?").bind(writeToken);
 return [assertion,clear] as const;
}
