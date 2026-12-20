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
