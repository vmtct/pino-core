import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export type VisitStatus = "OPEN" | "CLOSED";
export interface VisitQuery {
  centerId: CanonicalId<"center">;
  studentProfileId?: CanonicalId<"student_profile">;
  query?: string;
  status?: VisitStatus;
  startAt?: string;
  endBefore?: string;
  sort?: "checkIn" | "checkOut" | "student" | "status";
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
}
interface VisitRow {
  id: string; student_profile_id: string; student_name: string; center_id: string;
  center_name: string; center_timezone: string; checked_in_at: string; checked_out_at: string | null;
  source_registration_id: string | null; recorded_by_user_id: string | null; check_in_reason: string | null;
  checked_out_by_user_id: string | null; checkout_reason: string | null; corrected_at: string | null;
  corrected_by_user_id: string | null; correction_reason: string | null; created_at: string;
  updated_at: string; version: number;
}
const SELECT = `SELECT v.*, s.display_name student_name, c.display_name center_name,
  c.time_zone center_timezone FROM student_visits v
  JOIN student_profile_identity_view s ON s.id=v.student_profile_id
  JOIN centers c ON c.id=v.center_id`;
const ORDER_BY = { checkIn: "v.checked_in_at", checkOut: "v.checked_out_at", student: "s.display_name COLLATE NOCASE", status: "v.checked_out_at" } as const;
export function normalizedVisitQuery(query: VisitQuery): Required<Pick<VisitQuery, "limit" | "offset" | "sort" | "order">> {
  const limit = query.limit ?? 25, offset = query.offset ?? 0;
  const sort = query.sort ?? "checkIn", order = query.order ?? "desc";
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000 ||
      !Object.prototype.hasOwnProperty.call(ORDER_BY, sort) || (order !== "asc" && order !== "desc")) bad("Invalid Visit page or sort");
  return { limit, offset, sort, order };
}
export class BoStudentVisitReadService {
  constructor(private readonly db: D1Database) {}

  async list(query: VisitQuery) {
    const { limit, offset, sort, order } = normalizedVisitQuery(query);
    const where = ["v.center_id=?"], values: unknown[] = [query.centerId];
    if (query.studentProfileId) { where.push("v.student_profile_id=?"); values.push(query.studentProfileId); }
    if (query.status) {
      if (query.status !== "OPEN" && query.status !== "CLOSED") bad("Invalid Visit status");
      where.push(query.status === "OPEN" ? "v.checked_out_at IS NULL" : "v.checked_out_at IS NOT NULL");
    }
    if (query.query !== undefined) {
      if (query.query.trim().length > 120) bad("Visit search exceeds 120 characters");
      if (query.query.trim()) {
        const term = `%${query.query.trim().replace(/[\\%_]/g, "\\$&")}%`;
        where.push("(s.display_name LIKE ? ESCAPE '\\' OR v.id LIKE ? ESCAPE '\\' OR v.student_profile_id LIKE ? ESCAPE '\\')");
        values.push(term, term, term);
      }
    }
    for (const [field, column, operator] of [["startAt", "v.checked_in_at", ">="], ["endBefore", "v.checked_in_at", "<"]] as const) {
      const instant = query[field];
      if (instant !== undefined) {
        if (!Number.isFinite(Date.parse(instant)) || new Date(instant).toISOString() !== instant) bad(`${field} must be an ISO UTC instant`);
        where.push(`${column} ${operator} ?`); values.push(instant);
      }
    }
    const predicate = where.join(" AND ");
    const count = await this.db.prepare(`SELECT COUNT(*) total FROM student_visits v JOIN student_profile_identity_view s ON s.id=v.student_profile_id WHERE ${predicate}`).bind(...values).first<{ total: number }>();
    const records = await this.db.prepare(`${SELECT} WHERE ${predicate} ORDER BY ${ORDER_BY[sort]} ${order.toUpperCase()}, v.id ${order.toUpperCase()} LIMIT ? OFFSET ?`)
      .bind(...values, limit, offset).all<VisitRow>();
    const summary = await this.db.prepare(`SELECT COUNT(*) totalVisits,
      SUM(CASE WHEN checked_out_at IS NULL THEN 1 ELSE 0 END) openVisits,
      SUM(CASE WHEN checked_out_at IS NOT NULL THEN 1 ELSE 0 END) closedVisits
      FROM student_visits WHERE center_id=?`).bind(query.centerId).first<{totalVisits:number;openVisits:number;closedVisits:number}>();
    return { data: (records.results ?? []).map(project), total: count?.total ?? 0,
      summary: { totalVisits: summary?.totalVisits ?? 0, openVisits: summary?.openVisits ?? 0, closedVisits: summary?.closedVisits ?? 0 } };
  }

  async detail(centerId: CanonicalId<"center">, id: CanonicalId<"student_visit">) {
    const row = await this.db.prepare(`${SELECT} WHERE v.center_id=? AND v.id=?`).bind(centerId,id).first<VisitRow>();
    if (!row) return null;
    const history = await this.db.prepare(`SELECT id, occurred_at, action, actor_id, request_id, payload_json
      FROM audit_events WHERE subject_type='student_visit' AND subject_id=?
      ORDER BY occurred_at DESC,id DESC LIMIT 101`).bind(id).all<{id:string;occurred_at:string;action:string;actor_id:string|null;request_id:string;payload_json:string}>();
    const events = history.results ?? [];
    return { ...project(row), timeline: events.slice(0, 100).map(e => ({
      id:e.id, occurredAt:e.occurred_at, action:e.action, actorUserId:e.actor_id,
      requestId:e.request_id, details: safePayload(e.payload_json)
    })), timelineTruncated: events.length > 100 };
  }
}
function project(row: VisitRow) {
  return { id:row.id, studentProfileId:row.student_profile_id,
    student:{id:row.student_profile_id,displayName:row.student_name},
    centerId:row.center_id, center:{id:row.center_id,displayName:row.center_name,timeZone:row.center_timezone},
    checkedInAt:row.checked_in_at, checkedOutAt:row.checked_out_at,
    status:row.checked_out_at ? "CLOSED" as const : "OPEN" as const,
    durationSeconds:row.checked_out_at ? Math.max(0,Math.floor((Date.parse(row.checked_out_at)-Date.parse(row.checked_in_at))/1000)) : null,
    sourceRegistrationId:row.source_registration_id, recordedByUserId:row.recorded_by_user_id,
    checkInReason:row.check_in_reason, checkedOutByUserId:row.checked_out_by_user_id,
    checkoutReason:row.checkout_reason, correctedAt:row.corrected_at,correctedByUserId:row.corrected_by_user_id,
    correctionReason:row.correction_reason,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version };
}
function safePayload(value:string):unknown {
  try { return JSON.parse(value) as unknown; } catch { return { error:"MALFORMED_AUDIT_PAYLOAD" }; }
}
function bad(message:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
