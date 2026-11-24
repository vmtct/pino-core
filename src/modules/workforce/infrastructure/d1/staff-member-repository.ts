import { parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import type { StaffMember, StaffMemberStatus, StaffOperationalProfile } from "../../domain/staff-member";

interface Row { id: string; display_label: string; status: StaffMemberStatus; created_at: string; updated_at: string }

export class StaffMemberRepository {
  constructor(private readonly db: D1Database) {}

  async findById(id: CanonicalId<"staff_member">): Promise<StaffMember | null> {
    const row = await this.db.prepare(`SELECT id, display_label, status, created_at, updated_at FROM workforce_staff_members WHERE id=?`)
      .bind(id).first<Row>();
    return row ? mapRow(row) : null;
  }

  async findProfileById(id: CanonicalId<"staff_member">): Promise<(StaffMember & StaffOperationalProfile) | null> {
    const row = await this.db.prepare(`SELECT w.*,p.mobile AS person_mobile FROM workforce_staff_members w LEFT JOIN person_staff_member_links l ON l.staff_member_id=w.id LEFT JOIN persons p ON p.id=l.person_id WHERE w.id=?`).bind(id).first<Record<string, unknown>>();
    if (!row) return null;
    return {
      id: parseCanonicalId<"staff_member">(String(row.id)), displayLabel: String(row.display_label), status: row.status as StaffMemberStatus,
      createdAt: String(row.created_at), updatedAt: String(row.updated_at), staffMemberId: parseCanonicalId<"staff_member">(String(row.id)),
      email: nullable(row.email), mobile: nullable(row.person_mobile), employmentType: nullable(row.employment_type), department: nullable(row.department),
      roleLabel: nullable(row.role_label), dateOfBirth: nullable(row.date_of_birth), gender: nullable(row.gender), governmentId: nullable(row.government_id),
      governmentIdIssueDate: nullable(row.government_id_issue_date), governmentIdIssuePlace: nullable(row.government_id_issue_place),
      legalAddress: nullable(row.legal_address), startDate: nullable(row.start_date),
    };
  }
}

function mapRow(row: Row): StaffMember {
  return { id: parseCanonicalId<"staff_member">(row.id), displayLabel: row.display_label, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at };
}

function nullable(value: unknown): string | null { return typeof value === "string" ? value : null; }
