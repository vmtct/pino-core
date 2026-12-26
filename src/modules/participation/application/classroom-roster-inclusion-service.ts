import type { RequestContext } from "../../../app/request-context";
import { OccurrenceResolver } from "../../delivery/application/occurrence-resolver";
import { canonicalLocalDate } from "../../delivery/domain/calendar-exclusion";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { conditionalDeliveryAudit } from "../../delivery/application/delivery-support";
import type { RunningClassId } from "../../delivery/domain/topology";

export interface ClassroomRosterInclusion {
  id: CanonicalId<"classroom_roster_inclusion">;
  centerId: CanonicalId<"center">;
  runningClassId: RunningClassId;
  teachingContextKey: string;
  localDate: string;
  studentProfileId: CanonicalId<"student_profile">;
  studentDisplayName: string;
  addedByUserId: CanonicalId<"access_user">;
  reason: string;
  addedAt: string;
}
export interface AddRosterInclusionInput {
  centerId: CanonicalId<"center">;
  runningClassId: RunningClassId;
  localDate: string;
  studentProfileId: CanonicalId<"student_profile">;
  addedByUserId: CanonicalId<"access_user">;
  reason?: string | null;
  idempotencyKeyHash: string;
  requestFingerprint: string;
}

import type { RosterIdentity } from "./roster-demographics";
interface InclusionRow extends RosterIdentity {
  id: string;
  center_id: string;
  running_class_id: string;
  local_date: string;
  student_profile_id: string;
  display_name: string;
  added_by_user_id: string;
  reason: string;
  added_at: string;
  idempotency_key_hash: string;
  request_fingerprint: string;
}
interface ClassRow {
  center_id: string;
  path_program_id: string;
}
const columns = [
  "i.id,i.center_id,i.running_class_id,i.local_date,i.student_profile_id,",
  "student.gender,student.birth_year,student.birth_month,student.birth_day,student.display_name,i.added_by_user_id,i.reason,i.added_at,",
  "i.idempotency_key_hash,i.request_fingerprint",
].join(" ");
const tableJoin = [
  "FROM classroom_roster_inclusions i",
  "JOIN student_profile_identity_view student ON student.id=i.student_profile_id",
].join(" ");

function invalid(message: string, httpStatus = 400): never {
  throw new DomainError({
    code: httpStatus === 409 ? ErrorCode.Conflict : ErrorCode.InvalidInput,
    message,
    category: httpStatus === 409 ? "conflict" : "validation",
    httpStatus,
  });
}
function result(row: InclusionRow): ClassroomRosterInclusion {
  return {
    id: parseCanonicalId<"classroom_roster_inclusion">(row.id),
    centerId: parseCanonicalId<"center">(row.center_id),
    runningClassId: parseCanonicalId<"running_class">(row.running_class_id),
    teachingContextKey: row.running_class_id + ":" + row.local_date,
    localDate: row.local_date,
    studentProfileId: parseCanonicalId<"student_profile">(row.student_profile_id),
    studentDisplayName: row.display_name,
    addedByUserId: parseCanonicalId<"access_user">(row.added_by_user_id),
    reason: row.reason,
    addedAt: row.added_at,
  };
}

export class ClassroomRosterInclusionService {
  constructor(
    private readonly db: D1Database,
    private readonly resolver: OccurrenceResolver = new OccurrenceResolver(db),
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Immutable additions are read as Core truth by all TOS staff. */
  async list(
    runningClassId: RunningClassId,
    localDateInput: string,
    onIdentity?: (row: RosterIdentity) => void,
  ): Promise<ClassroomRosterInclusion[]> {
    const localDate = canonicalLocalDate(localDateInput);
    const rows = (await this.db.prepare(
      "SELECT " + columns + " " + tableJoin
      + " WHERE i.running_class_id=? AND i.local_date=? ORDER BY i.added_at,i.id",
    ).bind(runningClassId, localDate).all<InclusionRow>()).results;
    if (onIdentity) rows.forEach(onIdentity);
    return rows.map(result);
  }

  async add(context: RequestContext, input: AddRosterInclusionInput): Promise<ClassroomRosterInclusion> {
    const localDate = canonicalLocalDate(input.localDate);
    if (!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)
      || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) {
      invalid("Idempotency evidence must be lowercase SHA-256");
    }
    const reason = input.reason?.trim() || "Thêm học viên vào lớp";
    if (reason.length > 500) invalid("Roster inclusion reason is too long");

    // A reused key with a different body must never silently succeed.
    const priorKey = await this.byIdempotency(input.idempotencyKeyHash);
    if (priorKey) {
      if (priorKey.request_fingerprint !== input.requestFingerprint) {
        invalid("Idempotency-Key was reused for a different request", 409);
      }
      return result(priorKey);
    }

    const runningClass = await this.db.prepare(
      "SELECT center_id,path_program_id FROM running_classes WHERE id=?",
    ).bind(input.runningClassId).first<ClassRow>();
    if (!runningClass || runningClass.center_id !== input.centerId) {
      invalid("Running Class does not belong to the supplied Center");
    }
    const occurrence = await this.resolver.resolve({
      runningClassId: input.runningClassId,
      localDate,
      asOfEffectiveInstant: this.clock().toISOString(),
    });
    if (occurrence.status !== "PROJECTED") {
      invalid("The recurring classroom occurrence is not available", 409);
    }
    const existingStudent = await this.db.prepare(
      "SELECT id FROM student_profile_identity_view WHERE id=? AND status IN ('ACTIVE','INACTIVE')",
    ).bind(input.studentProfileId).first();
    if (!existingStudent) invalid("A non-archived Student Profile is required");

    // Same natural identity, with or without the same Idempotency-Key:
    // return the original inclusion, preserving one immutable audit fact.
    const priorNatural = await this.byNatural(input.runningClassId, localDate, input.studentProfileId);
    if (priorNatural) return result(priorNatural);

    const inclusionId = createCanonicalId<"classroom_roster_inclusion">(this.clock().valueOf());
    const addedAt = this.clock().toISOString();
    const event = createAuditEvent(
      context,
      "classroom.roster_inclusion_added",
      "classroom_roster_inclusion",
      inclusionId,
      { centerId: input.centerId, runningClassId: input.runningClassId,
        studentProfileId: input.studentProfileId, localDate, reason },
      { type: "user", id: input.addedByUserId },
      addedAt,
    );

    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare([
          "INSERT OR IGNORE INTO classroom_roster_inclusions(",
          "id,center_id,running_class_id,local_date,student_profile_id,",
          "added_by_user_id,reason,added_at,idempotency_key_hash,request_fingerprint)",
          "VALUES(?,?,?,?,?,?,?,?,?,?)",
        ].join(" ")).bind(
          inclusionId, input.centerId, input.runningClassId, localDate,
          input.studentProfileId, input.addedByUserId, reason, addedAt,
          input.idempotencyKeyHash, input.requestFingerprint,
        ),
        conditionalDeliveryAudit(this.db, event, "changes()=1", []),
      ]);
    } catch (error) {
      if (String(error).includes("CLASSROOM_ROSTER_CONTEXT_INVALID")) {
        invalid("The recurring classroom occurrence is no longer available", 409);
      }
      throw error;
    }

    // Handles concurrent same-student adds and same-key retries without
    // duplicating any Attendance, Diary, commercial or audit facts.
    const byKey = await this.byIdempotency(input.idempotencyKeyHash);
    if (byKey && byKey.request_fingerprint !== input.requestFingerprint) {
      invalid("Idempotency-Key was reused for a different request", 409);
    }
    const committed = byKey ?? await this.byNatural(
      input.runningClassId, localDate, input.studentProfileId,
    );
    if (!committed) invalid("Could not confirm the roster inclusion", 409);
    return result(committed);
  }

  private async byIdempotency(hash: string): Promise<InclusionRow | null> {
    return this.db.prepare(
      "SELECT " + columns + " " + tableJoin + " WHERE i.idempotency_key_hash=?",
    ).bind(hash).first<InclusionRow>();
  }

  private async byNatural(
    runningClassId: RunningClassId,
    localDate: string,
    studentProfileId: CanonicalId<"student_profile">,
  ): Promise<InclusionRow | null> {
    return this.db.prepare(
      "SELECT " + columns + " " + tableJoin
      + " WHERE i.running_class_id=? AND i.local_date=? AND i.student_profile_id=?",
    ).bind(runningClassId, localDate, studentProfileId).first<InclusionRow>();
  }
}
