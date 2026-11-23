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
      .bind(parentUserId, at, at, parentUserId, studentProfileId).first<StudentRow>();
    if (!row) denied();
    return student(row);
  }

  async listStudentsAccessibleToParent(parentUserId: ParentUserId, effectiveAt: string): Promise<AccessibleStudentSummary[]> {
    const at = canonicalEffectiveInstant(effectiveAt, "effectiveAt");
    if (!await this.db.prepare("SELECT 1 FROM parent_user_identity_view WHERE id=? AND status='ACTIVE'").bind(parentUserId).first()) denied();
    const rows = await this.db.prepare(`${authorizedStudentSql()} ORDER BY s.display_name,s.id`)
      .bind(parentUserId, at, at, parentUserId).all<StudentRow>();
    return rows.results.map(student);
  }
}

function authorizedStudentSql(): string {
  return `SELECT s.id,s.display_name
    FROM (
      SELECT guardian_student.id,guardian_student.display_name
      FROM parent_user_identity_view p
      JOIN guardian_relationships g ON g.parent_user_id=p.id
      JOIN student_profile_identity_view guardian_student ON guardian_student.id=g.student_id
      WHERE p.id=? AND p.status='ACTIVE' AND guardian_student.status='ACTIVE' AND g.status='ACTIVE'
        AND g.effective_from<=?
        AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive)
      UNION
      SELECT person_student.id,person_student.display_name
      FROM parent_user_identity_view p
      JOIN student_profile_identity_view person_student ON person_student.person_id=p.person_id
      WHERE p.id=? AND p.status='ACTIVE' AND p.person_id IS NOT NULL AND person_student.status='ACTIVE'
    ) s
    WHERE 1=1`;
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
