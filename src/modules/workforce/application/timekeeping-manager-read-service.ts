import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export type ManagerTimekeepingStatus = "OPEN" | "CLOSED";
export type ManagerTimekeepingAnomaly = "MISSING_ASSIGNMENT" | "ASSIGNMENT_UNAVAILABLE" | "CORRECTED";

export interface ManagerTimekeepingQuery {
  centerId: CenterId;
  workDate?: string;
  startDate?: string;
  endDate?: string;
  staffMemberId?: CanonicalId<"staff_member">;
  status?: ManagerTimekeepingStatus;
  limit?: number;
  offset?: number;
  cursor?: string;
}

export interface ManagerTimekeepingProjection {
  latestReviewRequest?: { reason:string; createdAt:string };
  id: CanonicalId<"timekeeping_session">;
  staff: { id: CanonicalId<"staff_member">; displayLabel: string };
  centerId: CenterId;
  workDate: string;
  assignmentId: CanonicalId<"shift_assignment"> | null;
  assignment: null | {
    id: CanonicalId<"shift_assignment">;
    shiftTemplateId: CanonicalId<"shift_template">;
    workDate: string;
    status: "ACTIVE" | "CANCELLED";
    replacesAssignmentId: CanonicalId<"shift_assignment"> | null;
    cancelledAt: string | null;
    shift: null | { displayLabel: string; startLocalTime: string; endLocalTime: string };
  };
  checkInAt: string;
  checkOutAt: string | null;
  status: ManagerTimekeepingStatus;
  durationSeconds: number | null;
  anomalyFlags: ManagerTimekeepingAnomaly[];
  recorded: { checkInAt: string; checkOutAt: string | null; durationSeconds: number | null };
  effective: { checkInAt: string; checkOutAt: string | null; durationSeconds: number | null };
  latestCorrection: null | {
    id: CanonicalId<"timekeeping_correction">;
    correctionType: "CHECK_IN_AT" | "CHECK_OUT_AT" | "MISSED_CHECKOUT";
    reason: string;
    createdByUserId: CanonicalId<"access_user">;
    createdAt: string;
    supersedesCorrectionId: CanonicalId<"timekeeping_correction"> | null;
  };
}

export interface ManagerTimekeepingPage {
  data: ManagerTimekeepingProjection[];
  nextCursor: string | null;
  summary: { totalSessions: number; openSessions: number; closedSessions: number };
}

export interface ManagerTimekeepingCenterOption {
  id: CenterId;
  displayLabel: string;
  timeZone: string;
}

interface Row {
  review_json?: string | null;
  id: string;
  staff_member_id: string;
  staff_display_label: string;
  center_id: string;
  assignment_id: string | null;
  work_date: string;
  session_status: ManagerTimekeepingStatus;
  check_in_at: string;
  check_out_at: string | null;
  assignment_join_id: string | null;
  shift_template_id: string | null;
  assignment_work_date: string | null;
  assignment_status: "ACTIVE" | "CANCELLED" | null;
  replaces_assignment_id: string | null;
  cancelled_at: string | null;
  shift_display_label: string | null;
  start_local_time: string | null;
  end_local_time: string | null;
  correction_id: string | null;
  correction_type: "CHECK_IN_AT" | "CHECK_OUT_AT" | "MISSED_CHECKOUT" | null;
  correction_reason: string | null;
  corrected_check_in_at: string | null;
  corrected_check_out_at: string | null;
  correction_created_by_user_id: string | null;
  correction_supersedes_id: string | null;
  correction_created_at: string | null;
}

export class WorkforceTimekeepingManagerReadService {
  constructor(
    private readonly db: D1Database,
    private readonly access: Pick<AccessService, "authorizeSurface" | "authorize">,
  ) {}

  async listCenters(principal: AccessPrincipal): Promise<ManagerTimekeepingCenterOption[]> {
    const rows = (await this.db.prepare(`SELECT id,display_name,time_zone FROM centers WHERE status='active' ORDER BY display_name,id`).all<{ id: string; display_name: string; time_zone: string }>()).results;
    const visible: ManagerTimekeepingCenterOption[] = [];
    for (const row of rows) {
      const centerId = parseCanonicalId<"center">(row.id);
      const resource = { centerId };
      try {
        await this.access.authorizeSurface(principal, "BO", resource);
        await this.access.authorize(principal, "staff.timekeeping.view", resource);
        visible.push({ id: centerId, displayLabel: row.display_name, timeZone: row.time_zone });
      } catch (error) {
        if (error instanceof DomainError && error.httpStatus === 403) continue;
        throw error;
      }
    }
    return visible;
  }

  async list(principal: AccessPrincipal, input: ManagerTimekeepingQuery, includeReview=false): Promise<ManagerTimekeepingPage> {
    const { startDate, endDate } = validateDates(input);
    const limit = input.limit ?? 50;
    const offset = input.offset ?? 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid("limit must be between 1 and 100");
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) invalid("offset must be between 0 and 1000000");
    if (input.cursor && offset !== 0) invalid("cursor and offset are mutually exclusive");
    if (input.status !== undefined && input.status !== "OPEN" && input.status !== "CLOSED") invalid("status must be OPEN or CLOSED");

    const resource = { centerId: input.centerId };
    await this.access.authorizeSurface(principal, "BO", resource);
    await this.access.authorize(principal, "staff.timekeeping.view", resource);

    const where = ["s.center_id=?", "s.work_date BETWEEN ? AND ?"];
    const args: unknown[] = [input.centerId, startDate, endDate];
    if (input.staffMemberId) {
      where.push("s.staff_member_id=?");
      args.push(input.staffMemberId);
    }
    if (input.status) {
      where.push("s.status=?");
      args.push(input.status);
    }
    const summaryWhere = [...where];
    const summaryArgs = [...args];
    const cursor = input.cursor ? decodeCursor(input.cursor) : null;
    if (cursor) {
      where.push("(s.check_in_at < ? OR (s.check_in_at = ? AND s.id < ?))");
      args.push(cursor.checkInAt, cursor.checkInAt, cursor.id);
    }

    const review = includeReview ? `(SELECT json_object('reason',r.reason,'createdAt',r.created_at) FROM workforce_time_review_requests r WHERE r.session_id=s.id ORDER BY r.created_at DESC,r.id DESC LIMIT 1) review_json,` : '';
    const sql = `SELECT ${review} s.id,s.staff_member_id,sm.display_label staff_display_label,s.center_id,s.assignment_id,s.work_date,s.status session_status,s.check_in_at,s.check_out_at,
      a.id assignment_join_id,a.shift_template_id,a.work_date assignment_work_date,a.status assignment_status,a.replaces_assignment_id,a.cancelled_at,
      st.display_label shift_display_label,st.start_local_time,st.end_local_time,
      c.id correction_id,c.correction_type,c.reason correction_reason,c.corrected_check_in_at,c.corrected_check_out_at,
      c.created_by_user_id correction_created_by_user_id,c.supersedes_correction_id correction_supersedes_id,c.created_at correction_created_at
      FROM workforce_timekeeping_sessions s
      JOIN workforce_staff_members sm ON sm.id=s.staff_member_id
      LEFT JOIN workforce_shift_assignments a ON a.id=s.assignment_id
      LEFT JOIN workforce_shift_templates st ON st.id=a.shift_template_id
      LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=s.id
        AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id)
      WHERE ${where.join(" AND ")}
      ORDER BY s.check_in_at DESC,s.id DESC LIMIT ? OFFSET ?`;
    const [result, summary] = await Promise.all([
      this.db.prepare(sql).bind(...args, limit + 1, offset).all<Row>(),
      this.db.prepare(`SELECT count(*) total, sum(CASE WHEN s.status='OPEN' THEN 1 ELSE 0 END) open_count, sum(CASE WHEN s.status='CLOSED' THEN 1 ELSE 0 END) closed_count FROM workforce_timekeeping_sessions s WHERE ${summaryWhere.join(" AND ")}`).bind(...summaryArgs).first<{ total:number; open_count:number|null; closed_count:number|null }>(),
    ]);
    const rows = result.results.slice(0, limit);
    const last = rows.at(-1);
    return {
      data: rows.map(mapRow),
      nextCursor: result.results.length > limit && last ? encodeCursor(last.check_in_at, last.id) : null,
      summary: { totalSessions: Number(summary?.total ?? 0), openSessions: Number(summary?.open_count ?? 0), closedSessions: Number(summary?.closed_count ?? 0) },
    };
  }
}

function mapRow(row: Row): ManagerTimekeepingProjection {
  const assignmentId = row.assignment_id ? parseCanonicalId<"shift_assignment">(row.assignment_id) : null;
  let assignment: ManagerTimekeepingProjection["assignment"] = null;
  const anomalyFlags: ManagerTimekeepingAnomaly[] = [];

  if (row.correction_id) anomalyFlags.push("CORRECTED");

  if (!assignmentId) {
    anomalyFlags.push("MISSING_ASSIGNMENT");
  } else if (!row.assignment_join_id) {
    anomalyFlags.push("ASSIGNMENT_UNAVAILABLE");
  } else {
    if (!row.shift_template_id || !row.assignment_work_date || !row.assignment_status) {
      throw new Error("Incomplete canonical assignment projection");
    }
    assignment = {
      id: parseCanonicalId<"shift_assignment">(row.assignment_join_id),
      shiftTemplateId: parseCanonicalId<"shift_template">(row.shift_template_id),
      workDate: row.assignment_work_date,
      status: row.assignment_status,
      replacesAssignmentId: row.replaces_assignment_id ? parseCanonicalId<"shift_assignment">(row.replaces_assignment_id) : null,
      cancelledAt: row.cancelled_at,
      shift: row.shift_display_label && row.start_local_time && row.end_local_time
        ? { displayLabel: row.shift_display_label, startLocalTime: row.start_local_time, endLocalTime: row.end_local_time }
        : null,
    };
  }

  const recordedDuration = durationValues(row.session_status, row.check_in_at, row.check_out_at);
  const effectiveCheckInAt = row.corrected_check_in_at ?? row.check_in_at;
  const effectiveCheckOutAt = row.corrected_check_out_at ?? row.check_out_at;
  const effectiveDuration = durationValues(row.session_status, effectiveCheckInAt, effectiveCheckOutAt);
  return {
    ...(row.review_json ? {latestReviewRequest: JSON.parse(row.review_json) as {reason:string;createdAt:string}} : {}),
    id: parseCanonicalId<"timekeeping_session">(row.id),
    staff: { id: parseCanonicalId<"staff_member">(row.staff_member_id), displayLabel: row.staff_display_label },
    centerId: parseCanonicalId<"center">(row.center_id),
    workDate: row.work_date,
    assignmentId,
    assignment,
    checkInAt: row.check_in_at,
    checkOutAt: row.check_out_at,
    status: row.session_status,
    durationSeconds: recordedDuration,
    anomalyFlags,
    recorded: { checkInAt: row.check_in_at, checkOutAt: row.check_out_at, durationSeconds: recordedDuration },
    effective: { checkInAt: effectiveCheckInAt, checkOutAt: effectiveCheckOutAt, durationSeconds: effectiveDuration },
    latestCorrection: row.correction_id && row.correction_type && row.correction_reason && row.correction_created_by_user_id && row.correction_created_at
      ? {
          id: parseCanonicalId<"timekeeping_correction">(row.correction_id),
          correctionType: row.correction_type,
          reason: row.correction_reason,
          createdByUserId: parseCanonicalId<"access_user">(row.correction_created_by_user_id),
          createdAt: row.correction_created_at,
          supersedesCorrectionId: row.correction_supersedes_id ? parseCanonicalId<"timekeeping_correction">(row.correction_supersedes_id) : null,
        }
      : null,
  };
}

function durationValues(status: ManagerTimekeepingStatus, checkInAt: string, checkOutAt: string | null): number | null {
  if (status === "OPEN") return null;
  if (!checkOutAt) throw new Error("CLOSED TimekeepingSession is missing checkOutAt");
  const ms = Date.parse(checkOutAt) - Date.parse(checkInAt);
  if (!Number.isFinite(ms) || ms <= 0) throw new Error("Invalid TimekeepingSession duration");
  return ms / 1000;
}

function validateDates(input: ManagerTimekeepingQuery): { startDate: string; endDate: string } {
  const hasWork = input.workDate !== undefined;
  const hasRange = input.startDate !== undefined || input.endDate !== undefined;
  if (hasWork && hasRange) invalid("Use workDate or startDate/endDate, not both");
  if (!hasWork && !(input.startDate && input.endDate)) invalid("workDate or startDate/endDate is required");
  const start = hasWork ? input.workDate! : input.startDate!;
  const end = hasWork ? input.workDate! : input.endDate!;
  const a = dateValue(start);
  const b = dateValue(end);
  if (b < a) invalid("endDate must be on or after startDate");
  if (Math.floor((b - a) / 86_400_000) + 1 > 31) invalid("date range cannot exceed 31 days");
  return { startDate: start, endDate: end };
}

function dateValue(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid("Date must use YYYY-MM-DD");
  const [y, m, d] = value.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) invalid("Date is invalid");
  const time = Date.UTC(y, m - 1, d);
  const date = new Date(time);
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) invalid("Date is invalid");
  return time;
}

function encodeCursor(checkInAt: string, id: string): string {
  return btoa(JSON.stringify({ checkInAt, id })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeCursor(value: string): { checkInAt: string; id: string } {
  try {
    const raw = value.replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(atob(raw + "=".repeat((4 - raw.length % 4) % 4))) as { checkInAt?: unknown; id?: unknown };
    if (typeof parsed.checkInAt !== "string" || !Number.isFinite(Date.parse(parsed.checkInAt)) || typeof parsed.id !== "string") throw new Error();
    parseCanonicalId<"timekeeping_session">(parsed.id);
    return { checkInAt: parsed.checkInAt, id: parsed.id };
  } catch {
    invalid("cursor is invalid");
  }
}

function invalid(message: string): never {
  throw new DomainError({
    code: ErrorCode.WorkforceTimekeepingInvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
  });
}