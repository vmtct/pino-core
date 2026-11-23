import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessibleStudentSummary } from "../domain/parent-auth";
import type { ParentUserId } from "../domain/parent-user";
import type { StudentProfileId } from "../domain/student-profile";
import { canonicalEffectiveInstant } from "./identity-support";

interface StudentRow { id: string; display_name: string }

export class ParentStudentAccessService {
  constructor(private readonly db: D1Database) {}

  async requireParentCanAccessStudent(parentUserId: ParentUserId, studentProfileId: StudentProfileId, effectiveAt: string): Promise<AccessibleStudentSummary> {
    const at = canonicalEffectiveInstant(effectiveAt, "effectiveAt");
    const row = await this.db.prepare(`${authorizedStudentSql()} AND s.id=? LIMIT 1`)
      .bind(parentUserId, at, at, studentProfileId).first<StudentRow>();
    if (!row) denied();
    return student(row);
  }

  async listStudentsAccessibleToParent(parentUserId: ParentUserId, effectiveAt: string): Promise<AccessibleStudentSummary[]> {
    const at = canonicalEffectiveInstant(effectiveAt, "effectiveAt");
    if (!await this.db.prepare("SELECT 1 FROM parent_user_identity_view WHERE id=? AND status='ACTIVE'").bind(parentUserId).first()) denied();
    const rows = await this.db.prepare(`${authorizedStudentSql()} ORDER BY s.display_name,s.id`)
      .bind(parentUserId, at, at).all<StudentRow>();
    return rows.results.map(student);
  }
}

function authorizedStudentSql(): string {
  return `SELECT DISTINCT s.id,s.display_name
    FROM parent_user_identity_view p
    JOIN guardian_relationships g ON g.parent_user_id=p.id
    JOIN student_profile_identity_view s ON s.id=g.student_id
    WHERE p.id=? AND p.status='ACTIVE' AND s.status='ACTIVE'
      AND g.effective_from<=?
      AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive)`;
}

function student(row: StudentRow): AccessibleStudentSummary {
  return { id: parseCanonicalId<"student_profile">(row.id), displayName: row.display_name };
}

function denied(): never {
  throw new DomainError({
    code: ErrorCode.ParentStudentAccessDenied,
    message: "Parent is not authorized for the requested Student",
    category: "forbidden",
    httpStatus: 403,
  });
}
