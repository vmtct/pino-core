import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type DiaryConsumptionProjection = {
  status: "AVAILABLE";
  subscriptionId: CanonicalId<"subscription">;
  purchasedSessions: number | null;
  consumedSessions: number;
  remainingSessions: number | null;
  overage: boolean | null;
  provenance: "DIRECT_DIARY_LINK";
};

// PAP-1351 Subscription consumption. BO authorizes the selling Center and Path.
// Only totals leave this read, including lessons taught at another Center.
export async function readDiaryConsumption(
  db: D1Database,
  subscriptionId: CanonicalId<"subscription">,
  centerId: CanonicalId<"center">
): Promise<DiaryConsumptionProjection> {
  const row = await db.prepare(`
    SELECT purchased_sessions, consumed_sessions, remaining_sessions, overage
    FROM subscription_diary_usage WHERE id=? AND center_id=?
  `).bind(subscriptionId, centerId).first<{
    purchased_sessions: number | null;
    consumed_sessions: number;
    remaining_sessions: number | null;
    overage: number | null;
  }>();
  if (!row) throw new DomainError({code:ErrorCode.NotFound,message:"Subscription not found in selected Center",category:"not_found",httpStatus:404});
  return {
    status: "AVAILABLE",
    subscriptionId,
    purchasedSessions: row.purchased_sessions,
    consumedSessions: row.consumed_sessions,
    remainingSessions: row.remaining_sessions,
    overage: row.overage === null ? null : row.overage === 1,
    provenance: "DIRECT_DIARY_LINK"
  };
}

// Source previews are narrower than the all-Center count. Do not project notes or media.
export async function readDiarySources(
  db:D1Database, subscriptionId:CanonicalId<"subscription">, centerId:CanonicalId<"center">,
  canReadClass:(classId:string)=>Promise<boolean>
){
  const {results}=await db.prepare(`
    SELECT d.id,substr(d.teaching_context_key,-10) AS day,d.status,d.running_class_id
    FROM learning_path_diaries d JOIN subscriptions s ON s.id=d.subscription_id
    WHERE s.id=? AND s.center_id=? AND d.center_id=s.center_id
      AND d.student_id=s.student_profile_id AND d.path_key=s.path_program_id
      AND d.status IN ('REGISTERED','CLOSED') AND d.running_class_id IS NOT NULL
      AND d.teaching_context_key=d.running_class_id||':'||substr(d.teaching_context_key,-10)
    ORDER BY day DESC,d.id DESC LIMIT 30
  `).bind(subscriptionId,centerId).all<{id:string;day:string;status:string;running_class_id:string}>();
  const grants=new Map<string,boolean>();
  const sources:{id:string;day:string;status:string}[]=[];
  for(const row of results){
    const key=row.running_class_id;
    if(!grants.has(key))grants.set(key,await canReadClass(key));
    if(grants.get(key))sources.push({id:row.id,day:row.day,status:row.status});
  }
  return sources;
}
