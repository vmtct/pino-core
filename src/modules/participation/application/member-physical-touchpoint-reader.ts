import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { StudentProfileId } from "../../identity/domain/student-profile";

export type MemberTouchpointCommitment = "CONFIRMED" | "COMMITTED" | "PENDING";
export type MemberTouchpointSourceKind = "BOOKING" | "ENROLLMENT" | "RENEWAL_GRACE";
export interface MemberPhysicalTouchpoint {
  sessionId: CanonicalId<"session">;
  sourceKind: MemberTouchpointSourceKind;
  sourceId: CanonicalId;
  commitment: MemberTouchpointCommitment;
  scheduledStartsAt: string;
  scheduledEndsAt: string;
  pathProgramId: CanonicalId<"path_program">;
}

type BookingStatus = "REQUESTED" | "CONFIRMED";
interface BookingRow {
  source_id: string;
  status: BookingStatus;
  session_id: string;
  path_program_id: string;
  scheduled_starts_at: string;
  scheduled_ends_at: string;
}
interface CommittedRow {
  source_id: string;
  session_id: string;
  path_program_id: string;
  scheduled_starts_at: string;
  scheduled_ends_at: string;
}

export class MemberPhysicalTouchpointReader {
  constructor(private readonly db: D1Database) {}

  async forStudent(studentProfileId: StudentProfileId, effectiveAt: string): Promise<MemberPhysicalTouchpoint[]> {
    canonicalInstant(effectiveAt);
    const [bookings, enrollments, grace] = await Promise.all([
      this.bookingRows(studentProfileId, effectiveAt),
      this.enrollmentRows(studentProfileId, effectiveAt),
      this.renewalGraceRows(studentProfileId, effectiveAt),
    ]);
    const all: MemberPhysicalTouchpoint[] = [
      ...bookings.map((row) => candidate(row, "BOOKING", row.status === "CONFIRMED" ? "CONFIRMED" : "PENDING")),
      ...enrollments.map((row) => candidate(row, "ENROLLMENT", "COMMITTED")),
      ...grace.map((row) => candidate(row, "RENEWAL_GRACE", "COMMITTED")),
    ];
    const bySession = new Map<string, MemberPhysicalTouchpoint>();
    for (const item of all) {
      const current = bySession.get(item.sessionId);
      if (!current || compareAuthority(item, current) < 0) bySession.set(item.sessionId, item);
    }
    return [...bySession.values()].sort(compareTouchpoints);
  }

  private async bookingRows(studentProfileId: StudentProfileId, effectiveAt: string): Promise<BookingRow[]> {
    const rows = await this.db.prepare(`SELECT b.id source_id,b.status,s.id session_id,s.path_program_id,s.scheduled_starts_at,s.scheduled_ends_at
      FROM bookings b JOIN sessions s ON s.id=b.session_id
      WHERE b.student_profile_id=? AND b.status IN ('REQUESTED','CONFIRMED')
        AND s.status='SCHEDULED' AND s.scheduled_ends_at>?
        AND (b.status='CONFIRMED' OR b.expires_at IS NULL OR b.expires_at>?)
      ORDER BY s.scheduled_starts_at,s.id,b.id`).bind(studentProfileId, effectiveAt, effectiveAt).all<BookingRow>();
    return rows.results;
  }

  private async enrollmentRows(studentProfileId: StudentProfileId, effectiveAt: string): Promise<CommittedRow[]> {
    const rows = await this.db.prepare(`SELECT e.id source_id,s.id session_id,s.path_program_id,s.scheduled_starts_at,s.scheduled_ends_at
      FROM sessions s JOIN enrollments e ON e.running_class_id=s.running_class_id
      JOIN subscriptions sub ON sub.id=e.subscription_id
      WHERE sub.student_profile_id=? AND sub.lifecycle='ACTIVE' AND s.status='SCHEDULED' AND s.scheduled_ends_at>?
        AND e.effective_from_local_date<=s.local_date
        AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
        AND NOT EXISTS(SELECT 1 FROM subscription_pauses p
          WHERE p.subscription_id=e.subscription_id AND p.cancelled_at IS NULL
            AND p.starts_on_local_date<=s.local_date
            AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date))
        AND NOT EXISTS(SELECT 1 FROM bookings b
          WHERE b.student_profile_id=sub.student_profile_id AND b.booking_basis='OCCURRENCE_SWAP'
            AND b.status='CONFIRMED' AND b.source_session_id=s.id)
      ORDER BY s.scheduled_starts_at,s.id,e.id`).bind(studentProfileId, effectiveAt).all<CommittedRow>();
    return rows.results;
  }

  private async renewalGraceRows(studentProfileId: StudentProfileId, effectiveAt: string): Promise<CommittedRow[]> {
    const rows = await this.db.prepare(`SELECT g.id source_id,s.id session_id,s.path_program_id,s.scheduled_starts_at,s.scheduled_ends_at
      FROM sessions s JOIN renewal_grace_authorizations g ON g.path_program_id=s.path_program_id AND g.revoked_at IS NULL
      JOIN subscriptions sub ON sub.id=g.predecessor_subscription_id
      JOIN enrollments e ON e.subscription_id=sub.id AND e.running_class_id=s.running_class_id
      WHERE g.student_profile_id=? AND s.status='SCHEDULED' AND s.scheduled_ends_at>?
        AND g.valid_from_local_date<=s.local_date AND s.local_date<g.valid_until_exclusive_local_date
        AND e.effective_from_local_date<=s.local_date
        AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
      ORDER BY s.scheduled_starts_at,s.id,g.id`).bind(studentProfileId, effectiveAt).all<CommittedRow>();
    return rows.results;
  }
}

function candidate(
  row: BookingRow | CommittedRow,
  sourceKind: MemberTouchpointSourceKind,
  commitment: MemberTouchpointCommitment,
): MemberPhysicalTouchpoint {
  return {
    sessionId: parseCanonicalId<"session">(row.session_id),
    sourceKind,
    sourceId: parseCanonicalId(row.source_id),
    commitment,
    scheduledStartsAt: row.scheduled_starts_at,
    scheduledEndsAt: row.scheduled_ends_at,
    pathProgramId: parseCanonicalId<"path_program">(row.path_program_id),
  };
}

function compareAuthority(left: MemberPhysicalTouchpoint, right: MemberPhysicalTouchpoint): number {
  const commitmentRank = (value: MemberPhysicalTouchpoint) => value.commitment === "PENDING" ? 1 : 0;
  const sourceRank = (value: MemberPhysicalTouchpoint) => value.sourceKind === "BOOKING" ? 0 : value.sourceKind === "ENROLLMENT" ? 1 : 2;
  return commitmentRank(left) - commitmentRank(right)
    || sourceRank(left) - sourceRank(right)
    || left.sourceId.localeCompare(right.sourceId);
}

function compareTouchpoints(left: MemberPhysicalTouchpoint, right: MemberPhysicalTouchpoint): number {
  return left.scheduledStartsAt.localeCompare(right.scheduledStartsAt)
    || left.sessionId.localeCompare(right.sessionId);
}

function canonicalInstant(value: string): void {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) throw new TypeError("effectiveAt must be a canonical UTC instant");
}
