import { parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import type { SqlExecutor } from "../../../../platform/persistence/sql-executor";
import type { AttendanceEvidence } from "../../application/attendance-evidence";
import type { StudentTrial } from "../../domain/trial";

interface TrialRow { id: string; student_id: string; starts_on: string; ends_on: string; activated_at: string }

export class TrialRepository {
  constructor(readonly executor: SqlExecutor) {}
  prepareActivate(values: { id: CanonicalId<"student_trial">; studentId: CanonicalId<"student">; evidence: AttendanceEvidence; startsOn: string; endsOn: string; activatedAt: string; requestId: CanonicalId<"request"> }): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO student_trials (id, student_id, activated_at, starts_on, ends_on, evidence_reference, evidence_type, evidence_provenance, evidence_occurred_at, created_request_id)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM student_trials WHERE student_id = ?)
    `).bind(values.id, values.studentId, values.activatedAt, values.startsOn, values.endsOn, values.evidence.reference, values.evidence.type, values.evidence.provenance, values.evidence.occurredAt, values.requestId, values.studentId);
  }
  async getByStudent(studentId: CanonicalId<"student">): Promise<StudentTrial | null> {
    const row = await this.executor.prepare(`SELECT id, student_id, starts_on, ends_on, activated_at FROM student_trials WHERE student_id = ?`).bind(studentId).first<TrialRow>();
    return row === null ? null : { id: parseCanonicalId<"student_trial">(row.id), studentId: parseCanonicalId<"student">(row.student_id), startsOn: row.starts_on, endsOnExclusive: row.ends_on, activatedAt: row.activated_at };
  }
}
