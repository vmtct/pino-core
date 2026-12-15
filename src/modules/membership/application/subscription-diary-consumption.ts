import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type DiaryConsumptionProjection =
  | {status:"AVAILABLE";subscriptionId:CanonicalId<"subscription">;consumedSessions:number;unallocated:number;ambiguous:number;provenance:"PATH_DIARY_HISTORICAL_ENROLLMENT"}
  | {status:"UNAVAILABLE";subscriptionId:CanonicalId<"subscription">;reason:"SERVICE_START_UNKNOWN"};

// PAP-1351: one read-only snapshot, no Session, unit ledger, lifecycle
// mutation, billing or Diary writer dependency. Caller must authorize the
// exact durable Center and Path before invoking this candidate projection.
// Only aggregate diagnostics for the selected student's Center/Path leave SQL.
export async function readDiaryConsumption(db:D1Database,subscriptionId:CanonicalId<"subscription">,centerId:CanonicalId<"center">):Promise<DiaryConsumptionProjection>{
  const row=await db.prepare(`
    WITH owner AS (
      SELECT id,center_id,student_profile_id,path_program_id,service_starts_on
      FROM subscriptions WHERE id=? AND center_id=?
    ), diary_scope AS (
      SELECT d.id,d.student_id,d.center_id,d.path_key,d.running_class_id,
        d.teaching_context_key,substr(d.teaching_context_key,-10) AS teaching_date
      FROM learning_path_diaries d JOIN owner o
        ON d.student_id=o.student_profile_id AND d.center_id=o.center_id
        AND d.path_key=o.path_program_id
      WHERE d.status IN ('REGISTERED','CLOSED')
    ), valid_diaries AS (
      SELECT d.* FROM diary_scope d JOIN running_classes rc ON rc.id=d.running_class_id
      WHERE rc.center_id=d.center_id AND rc.path_program_id=d.path_key
        AND d.teaching_context_key=rc.id||':'||d.teaching_date
        AND d.teaching_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
        AND date(d.teaching_date,'+0 days')=d.teaching_date
    ), matches AS (
      SELECT DISTINCT d.id AS diary_id,s.id AS subscription_id
      FROM valid_diaries d JOIN subscriptions s
        ON s.center_id=d.center_id AND s.student_profile_id=d.student_id
        AND s.path_program_id=d.path_key
      JOIN enrollments e ON e.subscription_id=s.id AND e.running_class_id=d.running_class_id
      WHERE s.service_starts_on IS NOT NULL
        AND d.teaching_date>=s.service_starts_on
        AND e.effective_from_local_date<=d.teaching_date
        AND (e.effective_until_exclusive_local_date IS NULL OR d.teaching_date<e.effective_until_exclusive_local_date)
    ), classified AS (
      SELECT d.id,count(m.subscription_id) AS match_count,
        max(CASE WHEN m.subscription_id=o.id THEN 1 ELSE 0 END) AS matches_owner
      FROM diary_scope d CROSS JOIN owner o LEFT JOIN matches m ON m.diary_id=d.id
      GROUP BY d.id
    )
    SELECT o.service_starts_on,
      (SELECT count(*) FROM classified WHERE match_count=1 AND matches_owner=1) AS consumed,
      (SELECT count(*) FROM classified WHERE match_count=0) AS unallocated,
      (SELECT count(*) FROM classified WHERE match_count>1 AND matches_owner=1) AS ambiguous
    FROM owner o`).bind(subscriptionId,centerId).first<{service_starts_on:string|null;consumed:number;unallocated:number;ambiguous:number}>();
  if(!row)throw new DomainError({code:ErrorCode.NotFound,message:"Subscription not found in selected Center",category:"not_found",httpStatus:404});
  if(row.service_starts_on===null)return{status:"UNAVAILABLE",subscriptionId,reason:"SERVICE_START_UNKNOWN"};
  return{status:"AVAILABLE",subscriptionId,consumedSessions:row.consumed,unallocated:row.unallocated,ambiguous:row.ambiguous,provenance:"PATH_DIARY_HISTORICAL_ENROLLMENT"};
}
