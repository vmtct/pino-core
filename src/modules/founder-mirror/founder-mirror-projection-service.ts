import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

export type FounderMirrorPersonaKind = "learner" | "staff";

export interface FounderMirrorPersonaSummary {
  id: string;
  kind: FounderMirrorPersonaKind;
  displayName: string;
  subtitle: string;
  status: string;
}

export interface FounderMirrorPersonaSnapshot extends FounderMirrorPersonaSummary {
  context: Record<string, unknown>;
  aggregates: Record<string, number | string | boolean | null>;
}

export class FounderMirrorProjectionService {
  constructor(private readonly db: D1Database) {}

  async search(kind: FounderMirrorPersonaKind, query = "", limit = 30): Promise<FounderMirrorPersonaSummary[]> {
    const boundedLimit = Math.min(Math.max(limit, 1), 100);
    const value = query.trim();
    if (value.length > 120) invalid("Founder Mirror search query is invalid");
    const term = `%${escapeLike(value)}%`;
    return kind === "learner"
      ? this.searchLearners(term, boundedLimit)
      : this.searchStaff(term, boundedLimit);
  }

  async get(kind: FounderMirrorPersonaKind, id: string): Promise<FounderMirrorPersonaSnapshot | null> {
    return kind === "learner" ? this.getLearner(id) : this.getStaff(id);
  }

  private async searchLearners(term: string, limit: number): Promise<FounderMirrorPersonaSummary[]> {
    const result = await this.db.prepare(`
      SELECT s.id, s.display_name AS displayName, s.status,
        COALESCE((SELECT c.display_name FROM student_visits v JOIN centers c ON c.id=v.center_id
          WHERE v.student_profile_id=s.id ORDER BY v.checked_in_at DESC LIMIT 1), 'No center context') AS subtitle
      FROM student_profile_identity_view s
      WHERE s.display_name LIKE ?1 ESCAPE '\\' COLLATE NOCASE
      ORDER BY CASE s.status WHEN 'ACTIVE' THEN 0 ELSE 1 END, s.display_name, s.id
      LIMIT ?2
    `).bind(term, limit).all<{id:string;displayName:string;status:string;subtitle:string}>();
    return (result.results ?? []).map((row) => ({ ...row, kind: "learner" as const }));
  }

  private async searchStaff(term: string, limit: number): Promise<FounderMirrorPersonaSummary[]> {
    const result = await this.db.prepare(`
      SELECT id, display_label AS displayName, status, 'PINO staff' AS subtitle
      FROM workforce_staff_members
      WHERE display_label LIKE ?1 ESCAPE '\\' COLLATE NOCASE
      ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, display_label, id
      LIMIT ?2
    `).bind(term, limit).all<{id:string;displayName:string;status:string;subtitle:string}>();
    return (result.results ?? []).map((row) => ({ ...row, kind: "staff" as const }));
  }

  private async getLearner(id: string): Promise<FounderMirrorPersonaSnapshot | null> {
    const row = await this.db.prepare(`
      SELECT s.id, s.display_name AS displayName, s.status,
        COALESCE((SELECT c.display_name FROM student_visits v JOIN centers c ON c.id=v.center_id
          WHERE v.student_profile_id=s.id ORDER BY v.checked_in_at DESC LIMIT 1), 'No center context') AS subtitle,
        EXISTS(SELECT 1 FROM house_memberships h WHERE h.student_id=s.id) AS houseMember,
        (SELECT COUNT(*) FROM student_visits v WHERE v.student_profile_id=s.id) AS visitCount,
        (SELECT COUNT(*) FROM pinoria_companion_eggs e WHERE e.student_profile_id=s.id AND e.status<>'HATCHED') AS openEggs,
        (SELECT COUNT(*) FROM pinoria_companions c WHERE c.student_profile_id=s.id) AS companions,
        COALESCE((SELECT balance FROM pinoria_resource_wallets w WHERE w.student_profile_id=s.id AND w.resource_type='ENERGY_SEED'),0) AS energySeeds,
        COALESCE((SELECT version FROM pinoria_wardrobe_state w WHERE w.student_profile_id=s.id),0) AS wardrobeVersion
      FROM student_profile_identity_view s WHERE s.id=?1
    `).bind(id).first<Record<string, unknown>>();
    if (!row) return null;
    return {
      id: String(row.id), kind: "learner", displayName: String(row.displayName), subtitle: String(row.subtitle), status: String(row.status),
      context: { houseMember: Boolean(row.houseMember) },
      aggregates: {
        visitCount: Number(row.visitCount ?? 0), openEggs: Number(row.openEggs ?? 0), companions: Number(row.companions ?? 0),
        energySeeds: Number(row.energySeeds ?? 0), wardrobeVersion: Number(row.wardrobeVersion ?? 0),
      },
    };
  }

  private async getStaff(id: string): Promise<FounderMirrorPersonaSnapshot | null> {
    const row = await this.db.prepare(`
      SELECT s.id, s.display_label AS displayName, s.status, 'PINO staff' AS subtitle,
        (SELECT COUNT(*) FROM workforce_shift_assignments a WHERE a.staff_member_id=s.id AND a.status='ACTIVE') AS activeAssignments,
        COALESCE((SELECT c.display_name FROM workforce_shift_assignments a JOIN centers c ON c.id=a.center_id
          WHERE a.staff_member_id=s.id AND a.status='ACTIVE' ORDER BY a.work_date DESC LIMIT 1),'No center context') AS latestCenter
      FROM workforce_staff_members s WHERE s.id=?1
    `).bind(id).first<Record<string, unknown>>();
    if (!row) return null;
    return {
      id: String(row.id), kind: "staff", displayName: String(row.displayName), subtitle: String(row.subtitle), status: String(row.status),
      context: { latestCenter: typeof row.latestCenter === "string" ? row.latestCenter : "No center context" },
      aggregates: { activeAssignments: Number(row.activeAssignments ?? 0) },
    };
  }
}

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
