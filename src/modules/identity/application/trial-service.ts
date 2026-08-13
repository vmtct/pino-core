import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { trialDates, type StudentTrial } from "../domain/trial";
import { TrialRepository } from "../infrastructure/d1/trial-repository";
import { requireEligibleAttendance, type AttendanceEvidencePort } from "./attendance-evidence";

export class TrialService {
  private readonly repository: TrialRepository;
  private readonly audit: AuditRepository;
  private readonly writer: D1AtomicWriter;
  constructor(private readonly db: D1Database, private readonly evidencePort: AttendanceEvidencePort) { this.repository = new TrialRepository(db); this.audit = new AuditRepository(db); this.writer = new D1AtomicWriter(db); }
  async activate(context: RequestContext, studentId: CanonicalId<"student">, evidenceReference: string, now = new Date()): Promise<StudentTrial> {
    const existing = await this.repository.getByStudent(studentId);
    if (existing !== null) return existing;
    const evidence = requireEligibleAttendance(await this.evidencePort.get(evidenceReference, studentId), studentId);
    const dates = trialDates(evidence.occurredAt);
    const id = createCanonicalId<"student_trial">();
    const activatedAt = now.toISOString();
    await this.writer.commit([
      this.repository.prepareActivate({ id, studentId, evidence, startsOn: dates.startsOn, endsOn: dates.endsOnExclusive, activatedAt, requestId: context.requestId }),
      this.audit.prepareAppendWhenRecordExists(createAuditEvent(context, "student_trial.activated", "student_trial", id, { studentId, startsOn: dates.startsOn, endsOnExclusive: dates.endsOnExclusive }, undefined, activatedAt), "student_trials", id),
    ]);
    return (await this.repository.getByStudent(studentId))!;
  }
}
