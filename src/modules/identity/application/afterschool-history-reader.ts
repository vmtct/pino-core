// PAP-1885 · PNR-IDENTITY — internal read-only selected-Center audit projection.
// Not a transport or authorizer. Caller must verify current BO access and membership before AND after reading.
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

type Position = { time: string; id: string };
type HistoryRow = { id: string; occurred_at: string; actor_type: string; action: "identity.parent_pin_issued" | "identity.parent_pin_reset" };
function invalid(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid Afterschool history page", category: "validation", httpStatus: 400 });
}

export async function readAfterschoolHistoryPage(db: D1Database, input: {
  parentId: CanonicalId<"parent_user">;
  authorizedCenterId: CanonicalId<"center">;
  environment: string;
  limit?: number;
  // Internal validated cursor position only; never forward a client position directly.
  position?: Position;
}) {
  const parentId = parseCanonicalId<"parent_user">(input.parentId);
  const centerId = parseCanonicalId<"center">(input.authorizedCenterId);
  const limit = input.limit ?? 25;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !input.environment) invalid();
  const position = input.position;
  if (position) {
    parseCanonicalId(position.id);
    if (!Number.isFinite(Date.parse(position.time)) || new Date(position.time).toISOString() !== position.time) invalid();
  }
  // No raw payload, actor identity, phone, credential version, expiry, verifier,
  // unknown-Center history or foreign-Center counts leave this SELECT.
  const rows = (await db.prepare(`
    SELECT id, occurred_at, actor_type, action
    FROM audit_events
    WHERE subject_type = 'parent_pin_credential' AND subject_id = ?
      AND environment = ? AND outcome = 'succeeded'
      AND action IN ('identity.parent_pin_issued', 'identity.parent_pin_reset')
      AND CASE WHEN json_valid(payload_json) THEN
        CASE WHEN json_type(payload_json, '$.afterschoolCenterId') = 'text'
          THEN json_extract(payload_json, '$.afterschoolCenterId') = ?
          ELSE 0 END
        ELSE 0 END = 1
      AND (? IS NULL OR occurred_at < ? OR (occurred_at = ? AND id < ?))
    ORDER BY occurred_at DESC, id DESC LIMIT ?
  `).bind(parentId, input.environment, centerId, position?.time ?? null,
    position?.time ?? null, position?.time ?? null, position?.id ?? null, limit + 1).all<HistoryRow>()).results;
  const selected = rows.slice(0, limit);
  const last = selected.at(-1);
  return {
    events: selected.map(row => ({
      id: row.id,
      subject_type: "parent_pin_credential" as const,
      subject_id: parentId,
      occurred_at: row.occurred_at,
      actor_id: null,
      actor_label: row.actor_type === "user" ? "Nhân viên" : "Hệ thống",
      action: row.action === "identity.parent_pin_issued" ? "Cấp PIN" : "Cấp lại PIN",
      outcome: "succeeded" as const,
      field: null, before: null, after: null, description: null, redacted: true as const,
    })),
    nextPosition: rows.length > limit && last ? { time: last.occurred_at, id: last.id } : null,
  };
}
