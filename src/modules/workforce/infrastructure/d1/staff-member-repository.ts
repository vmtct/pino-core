import { parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import type { StaffMember, StaffMemberStatus } from "../../domain/staff-member";

interface Row { id: string; display_label: string; status: StaffMemberStatus; created_at: string; updated_at: string }

export class StaffMemberRepository {
  constructor(private readonly db: D1Database) {}

  async findById(id: CanonicalId<"staff_member">): Promise<StaffMember | null> {
    const row = await this.db.prepare(`SELECT id, display_label, status, created_at, updated_at FROM workforce_staff_members WHERE id=?`)
      .bind(id).first<Row>();
    return row ? mapRow(row) : null;
  }
}

function mapRow(row: Row): StaffMember {
  return { id: parseCanonicalId<"staff_member">(row.id), displayLabel: row.display_label, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at };
}
