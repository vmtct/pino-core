import { DomainError } from "../errors/domain-error";
import { ErrorCode } from "../errors/error-codes";
import { isCanonicalId } from "../ids/canonical-id";

/** PAP-1206 + PAP-1208 / Epic PAP-1188. Only a redacted, authorized projection. */
export type MissionHistorySubject = "learning_mission" | "student_mission_assignment";
export interface MissionHistoryInput {
  subject: MissionHistorySubject;
  id: string;
  limit: number;
  cursor: string | null;
}
interface Position { at: string; id: string }
interface Cursor { v: 1; binding: string; pos: Position; expires: number }
interface AuditRow { id: string; occurred_at: string; action: string; outcome: string }

const ACTION: Readonly<Record<string, string>> = {
  "learning.mission_created": "Tạo Mission",
  "learning.mission_updated": "Cập nhật Mission",
  "learning.student_mission_assigned": "Giao nhiệm vụ",
  "learning.student_mission_updated": "Cập nhật giao nhiệm vụ",
  "learning.student_mission_cancelled": "Hủy giao nhiệm vụ",
};
// PAP-1816 / Epic PAP-1676: C1 Complete/Reopen also write audit_events for
// the Assignment subject. Validate their Center proof, but reserve rendering
// those events for the independent C1 Completion History reader.
const ASSIGNMENT_ACTIONS = [
  "learning.student_mission_assigned", "learning.student_mission_updated", "learning.student_mission_cancelled",
] as const;
const C1_ACTIONS = ["learning.student_mission_complete", "learning.student_mission_reopen"] as const;
const VISIBLE_BY_SUBJECT: Record<MissionHistorySubject, readonly string[]> = {
  learning_mission: ["learning.mission_created", "learning.mission_updated"],
  student_mission_assignment: ASSIGNMENT_ACTIONS,
};
const BY_SUBJECT: Record<MissionHistorySubject, readonly string[]> = {
  learning_mission: VISIBLE_BY_SUBJECT.learning_mission,
  student_mission_assignment: [...ASSIGNMENT_ACTIONS, ...C1_ACTIONS],
};
const error = (status: 400 | 409 | 500, message: string): never => {
  throw new DomainError({
    code: status === 400 ? ErrorCode.InvalidInput : status === 409 ? ErrorCode.Conflict : ErrorCode.Internal,
    category: status === 400 ? "validation" : status === 409 ? "conflict" : "internal",
    httpStatus: status, message,
  });
};
export function parseMissionHistoryQuery(q: URLSearchParams, withCenter = false) {
  const allowed = withCenter ? ["centerId", "limit", "cursor"] : ["limit", "cursor"];
  if ([...q.keys()].some(k => !allowed.includes(k) || q.getAll(k).length !== 1)) error(400, "Invalid history query");
  const limit = q.has("limit") ? Number(q.get("limit")) : 20;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) error(400, "Invalid history page size");
  const cursor = q.get("cursor");
  if (cursor !== null && (!/^[A-Za-z0-9_-]{20,2048}$/.test(cursor))) error(400, "Invalid history cursor");
  return { limit, cursor };
}

/**
 * Safe shared implementation, separate Founder and Center transport authorities.
 * Never return payload_json, actor identities, request_id or before/after values.
 */
export class MissionHistoryReader {
  constructor(private readonly db: D1Database, private readonly secret: string, private readonly environment: string) {}

  async page(input: MissionHistoryInput, actorBinding: string, centerId: string | null) {
    if (!isCanonicalId(input.id) || !BY_SUBJECT[input.subject] || !actorBinding) error(400, "Invalid history subject");
    if (input.subject === "student_mission_assignment" && (!centerId || !isCanonicalId(centerId))) error(400, "Center proof is required");
    if (input.subject === "learning_mission" && centerId !== null) error(400, "Global Mission history cannot take a Center");
    if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 50) error(400, "Invalid page size");
    const binding = JSON.stringify(["mission-history-v1", this.environment, input.subject, input.id, centerId, actorBinding]);
    const key = await this.key();
    const position = input.cursor ? await this.decode(input.cursor, binding, key) : null;
    const known = BY_SUBJECT[input.subject];
    const allowed = known.map(() => "?").join(",");
    // Verify ALL events before paging or searching; never leak a partial count.
    if (centerId) {
      const invalid = await this.db.prepare(
        "SELECT 1 AS invalid FROM audit_events WHERE subject_type=? AND subject_id=? AND environment=? AND (" +
        " action NOT IN (" + allowed + ") OR COALESCE((" +
        " (action='learning.student_mission_assigned' AND json_type(payload_json,'$.centerId')='text' AND json_extract(payload_json,'$.centerId')=?) OR " +
        // C1 events share this audit subject but remain in a separate timeline.
        // Verify the exact root Center; do not accept a missing or foreign one.
        " (action IN ('learning.student_mission_complete','learning.student_mission_reopen') AND json_type(payload_json,'$.centerId')='text' AND json_extract(payload_json,'$.centerId')=?) OR " +
        " (action IN ('learning.student_mission_updated','learning.student_mission_cancelled') AND json_type(payload_json,'$.before.centerId')='text' AND json_extract(payload_json,'$.before.centerId')=? " +
        " AND (json_type(payload_json,'$.centerId') IS NULL OR (json_type(payload_json,'$.centerId')='text' AND json_extract(payload_json,'$.centerId')=?)))" +
        "),0)=0) LIMIT 1"
      ).bind(input.subject, input.id, this.environment, ...known, centerId, centerId, centerId, centerId).first();
      if (invalid) error(409, "Historical Center provenance cannot be verified");
    } else {
      const invalid = await this.db.prepare(
        "SELECT 1 AS invalid FROM audit_events WHERE subject_type=? AND subject_id=? AND environment=? AND action NOT IN (" + allowed + ") LIMIT 1"
      ).bind(input.subject, input.id, this.environment, ...known).first();
      if (invalid) error(409, "Unrecognized Mission history event");
    }
    const visible = VISIBLE_BY_SUBJECT[input.subject];
    const visiblePlaceholders = visible.map(() => "?").join(",");
    const page = await this.db.prepare(
      "SELECT id,occurred_at,action,outcome FROM audit_events " +
      "WHERE subject_type=? AND subject_id=? AND environment=? " +
      // Keep C1 events in the separately authorized C1 Completion History.
      "AND action IN (" + visiblePlaceholders + ") " +
      "AND (? IS NULL OR occurred_at<? OR (occurred_at=? AND id<?)) " +
      "ORDER BY occurred_at DESC,id DESC LIMIT ?"
    ).bind(input.subject, input.id, this.environment, ...visible,
      position?.at ?? null, position?.at ?? null, position?.at ?? null, position?.id ?? null,
      input.limit + 1).all<AuditRow>();
    const rows = page.results.slice(0, input.limit), last = rows.at(-1);
    const nextCursor = page.results.length > input.limit && last
      ? await this.encode({ v: 1, binding, pos: { at: last.occurred_at, id: last.id }, expires: Date.now() + 900_000 }, key)
      : null;
    return {
      events: rows.map(row => ({
        id: row.id, occurredAt: row.occurred_at, action: ACTION[row.action]!,
        outcome: row.outcome === "succeeded" ? "succeeded" : row.outcome === "denied" ? "denied" : "failed",
        actorId: null, actorLabel: null, before: null, after: null, description: null, redacted: true,
      })),
      nextCursor,
    };
  }
  private async key() {
    if (typeof this.secret !== "string" || this.secret.length < 32) error(500, "Mission audit cursor secret unavailable");
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("pino.mission-history.v1\u0000" + this.secret));
    return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  }
  private async encode(item: Cursor, key: CryptoKey) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(item))));
    const bytes = new Uint8Array(iv.length + cipher.length); bytes.set(iv); bytes.set(cipher, iv.length);
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  private async decode(token: string, binding: string, key: CryptoKey): Promise<Position> {
    try {
      if (!/^[A-Za-z0-9_-]{20,2048}$/.test(token)) error(400, "Invalid cursor");
      const bytes = Uint8Array.from(atob(token.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
      const value = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12)))) as Cursor;
      if (value.v !== 1 || value.binding !== binding || !Number.isSafeInteger(value.expires) || value.expires < Date.now()
        || !isCanonicalId(value.pos.id) || !Number.isFinite(Date.parse(value.pos.at))) error(400, "Invalid cursor");
      return value.pos;
    } catch { return error(400, "Mission history cursor invalid or expired"); }
  }
}
