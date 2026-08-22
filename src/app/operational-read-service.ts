import { allocatedSeatsSql, EFFECTIVE_CAPACITY_SQL, mapAvailability } from "../modules/delivery/infrastructure/d1/session-availability";
import type { CanonicalId } from "../platform/ids/canonical-id";

interface OperationalSessionRow {
  id: string;
  running_class_id: string | null;
  path_program_id: string | null;
  syllabus_id: string | null;
  local_date: string | null;
  starts_at: string;
  ends_at: string;
  booking_opens_at: string;
  booking_closes_at: string;
  capacity: number;
  allocated: number;
  registration_count: number;
  status: string;
  access_offers_json: string;
}

interface OperationalRegistrationRow {
  id: string;
  session_id: string;
  registration_status: string;
  contact_name: string;
  contact_phone: string;
  contact_email: string | null;
  child_name: string;
  child_date_of_birth: string | null;
  canonical_student_id: string | null;
  submitted_at: string;
}

const SESSION_SELECT = `SELECT s.id,s.running_class_id,s.path_program_id,s.syllabus_id,s.local_date,s.starts_at,s.ends_at,s.booking_opens_at,s.booking_closes_at,${EFFECTIVE_CAPACITY_SQL} capacity,${allocatedSeatsSql("?")} allocated,(SELECT count(*) FROM lead_public_registrations registrations WHERE registrations.session_id=s.id) registration_count,s.status,COALESCE((SELECT json_group_array(json_object('offerType',offer_type)) FROM (SELECT offer_type FROM session_access_offers WHERE session_id=s.id ORDER BY offer_type)),'[]') access_offers_json FROM sessions s LEFT JOIN running_classes rc ON rc.id=s.running_class_id`;

export class OperationalReadService {
  constructor(private readonly db: D1Database) {}

  async listPathPrograms(): Promise<unknown[]> {
    return (await this.db.prepare(`SELECT id,code,display_name displayName,status FROM path_programs ORDER BY display_name,id`).all()).results;
  }

  getPathProgram(id: CanonicalId<"path_program">): Promise<unknown> {
    return this.db.prepare(`SELECT id,code,display_name displayName,status FROM path_programs WHERE id=?`).bind(id).first();
  }

  async listSessions(now = new Date().toISOString()): Promise<unknown[]> {
    const rows = await this.db.prepare(`${SESSION_SELECT} WHERE unixepoch(s.ends_at)>=unixepoch(?) ORDER BY s.starts_at,s.id`)
      .bind(now, now)
      .all<OperationalSessionRow>();
    return rows.results.map(mapSession);
  }

  async getSession(id: CanonicalId<"session">, now = new Date().toISOString()): Promise<unknown> {
    const row = await this.db.prepare(`${SESSION_SELECT} WHERE s.id=?`).bind(now, id).first<OperationalSessionRow>();
    return row ? mapSession(row) : null;
  }

  async listRegistrations(sessionId: CanonicalId<"session">): Promise<unknown[]> {
    const rows = await this.db.prepare(`SELECT id,session_id,registration_status,contact_name,contact_phone,contact_email,child_name,child_date_of_birth,canonical_student_id,submitted_at FROM lead_public_registrations WHERE session_id=? ORDER BY submitted_at,id`)
      .bind(sessionId)
      .all<OperationalRegistrationRow>();
    return rows.results.map(mapRegistration);
  }

  async getRegistration(id: CanonicalId<"public_registration">): Promise<unknown> {
    const row = await this.db.prepare(`SELECT id,session_id,registration_status,contact_name,contact_phone,contact_email,child_name,child_date_of_birth,canonical_student_id,submitted_at FROM lead_public_registrations WHERE id=?`)
      .bind(id)
      .first<OperationalRegistrationRow>();
    return row ? mapRegistration(row) : null;
  }
}

function mapSession(row: OperationalSessionRow) {
  return {
    id: row.id,
    runningClassId: row.running_class_id,
    pathProgramId: row.path_program_id,
    syllabusId: row.syllabus_id,
    localDate: row.local_date,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    bookingOpensAt: row.booking_opens_at,
    bookingClosesAt: row.booking_closes_at,
    availability: mapAvailability(row.capacity, row.allocated),
    registrationCount: Number(row.registration_count),
    accessOffers: JSON.parse(row.access_offers_json) as Array<{ offerType: string }>,
    status: row.status,
  };
}

function mapRegistration(row: OperationalRegistrationRow) {
  return {
    id: row.id,
    sessionId: row.session_id,
    status: row.registration_status,
    contactName: row.contact_name,
    contactPhone: row.contact_phone,
    contactEmail: row.contact_email,
    childName: row.child_name,
    childDateOfBirth: row.child_date_of_birth,
    canonicalStudentId: row.canonical_student_id,
    createdAt: row.submitted_at,
  };
}
