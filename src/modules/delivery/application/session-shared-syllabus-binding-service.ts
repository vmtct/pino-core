import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type {
  LearningSyllabusOwner,
  LearningSyllabusVersionId,
} from "../../catalog/domain/shared-learning-syllabus";
import type { Session, SessionId } from "../domain/session";
import { conditionalDeliveryAudit, deliveryAudit, deliveryNotFound, deliveryStale, mapDeliveryError } from "./delivery-support";
import { SessionService } from "./session-service";

const BIND_SCOPE = "delivery.session.shared_syllabus.bind";

type CandidateRow = {
  version_id: string;
  syllabus_id: string;
  version_number: number;
  title: string;
  published_at: string | null;
  owner_type: "HOUSE_PATH" | "TOPPI_PROGRAM" | "HOUSE_CURRICULUM";
  owner_id: string;
};

type VersionAuthorityRow = CandidateRow & {
  version_state: "DRAFT" | "PUBLISHED";
  syllabus_lifecycle: "ACTIVE" | "ARCHIVED";
};

type ReceiptRow = { request_fingerprint: string; result_json: string };

type MappingRow = { curriculum_owner_id: string; lifecycle: "ACTIVE" | "ARCHIVED" };

export type SessionSyllabusBindingState = "UNBOUND" | "READY" | "FROZEN";

export interface SessionSyllabusVersionSummary {
  learningSyllabusVersionId: LearningSyllabusVersionId;
  learningSyllabusId: CanonicalId<"learning_syllabus">;
  versionNumber: number;
  title: string;
  publishedAt: string | null;
  owner: LearningSyllabusOwner;
}

export interface SessionSyllabusBindingProjection {
  sessionId: SessionId;
  pathProgramId: CanonicalId<"path_program">;
  sessionVersion: number;
  sessionStatus: Session["status"];
  bindingState: SessionSyllabusBindingState;
  hasParticipation: boolean;
  learningSyllabusVersionId: LearningSyllabusVersionId | null;
  current: SessionSyllabusVersionSummary | null;
  candidates: SessionSyllabusVersionSummary[];
}

export interface SessionSyllabusBindingResult {
  sessionId: SessionId;
  previousLearningSyllabusVersionId: LearningSyllabusVersionId | null;
  learningSyllabusVersionId: LearningSyllabusVersionId;
  sessionVersion: number;
  owner: LearningSyllabusOwner;
  correctionReason: string | null;
}

export interface BindSessionSyllabusInput {
  learningSyllabusVersionId: LearningSyllabusVersionId;
  expectedSessionVersion: number;
  actorUserId: CanonicalId<"access_user">;
  idempotencyKeyHash: string;
  requestFingerprint: string;
  correctionReason?: string | null;
}

export class SessionSharedSyllabusBindingService {
  private readonly sessions: SessionService;

  constructor(
    private readonly db: D1Database,
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.sessions = new SessionService(db);
  }

  async project(sessionId: SessionId): Promise<SessionSyllabusBindingProjection> {
    const session = await this.requiredSession(sessionId);
    const hasParticipation = await this.hasParticipation(sessionId);
    const current = session.learningSyllabusVersionId
      ? await this.summaryForVersion(session.learningSyllabusVersionId)
      : null;
    const candidates = await this.candidatesForPath(session.pathProgramId);
    const bindingState: SessionSyllabusBindingState =
      session.status !== "SCHEDULED" || hasParticipation
        ? "FROZEN"
        : session.learningSyllabusVersionId
          ? "READY"
          : "UNBOUND";
    return {
      sessionId,
      pathProgramId: session.pathProgramId,
      sessionVersion: session.version,
      sessionStatus: session.status,
      bindingState,
      hasParticipation,
      learningSyllabusVersionId: session.learningSyllabusVersionId,
      current,
      candidates,
    };
  }

  async bind(
    context: RequestContext,
    sessionId: SessionId,
    input: BindSessionSyllabusInput,
  ): Promise<SessionSyllabusBindingResult> {
    validateReplay(input);
    const replayed = await this.replay(input);
    if (replayed) return replayed;

    const session = await this.requiredSession(sessionId);
    if (session.version !== input.expectedSessionVersion) deliveryStale("Session");
    if (session.status !== "SCHEDULED") frozen("Session is no longer SCHEDULED");
    if (await this.hasParticipation(sessionId)) frozen("Session already has Participation");
    if (session.learningSyllabusVersionId === input.learningSyllabusVersionId) {
      throw new DomainError({
        code: ErrorCode.Conflict,
        message: "Session already uses this exact SyllabusVersion",
        category: "conflict",
        httpStatus: 409,
      });
    }

    const authority = await this.requireCompatibleVersion(
      session.pathProgramId,
      input.learningSyllabusVersionId,
    );
    const correctionReason = session.learningSyllabusVersionId
      ? requiredCorrectionReason(input.correctionReason)
      : null;
    const owner = ownerFromRow(authority);
    const at = this.clock().toISOString();
    const result: SessionSyllabusBindingResult = {
      sessionId,
      previousLearningSyllabusVersionId: session.learningSyllabusVersionId,
      learningSyllabusVersionId: input.learningSyllabusVersionId,
      sessionVersion: input.expectedSessionVersion + 1,
      owner,
      correctionReason,
    };
    const event = deliveryAudit(
      context,
      "delivery.session_shared_syllabus_bound",
      "session",
      sessionId,
      {
        centerId: session.centerId,
        pathProgramId: session.pathProgramId,
        runningClassId: session.runningClassId,
        previousLearningSyllabusVersionId: session.learningSyllabusVersionId,
        learningSyllabusVersionId: input.learningSyllabusVersionId,
        ownerType: owner.type,
        ownerId: owner.id,
        actorUserId: input.actorUserId,
        correctionReason,
      },
      at,
    );

    try {
      await new D1AtomicWriter(this.db).commit([
        this.db
          .prepare(
            `UPDATE sessions
             SET learning_syllabus_version_id=?,last_syllabus_bind_idempotency_key_hash=?,version=version+1,updated_at=?
             WHERE id=? AND version=? AND status='SCHEDULED'
               AND NOT EXISTS(SELECT 1 FROM session_participations WHERE session_id=?)`,
          )
          .bind(
            input.learningSyllabusVersionId,
            input.idempotencyKeyHash,
            at,
            sessionId,
            input.expectedSessionVersion,
            sessionId,
          ),
        guardedReceipt(
          this.db,
          input,
          sessionId,
          result,
          at,
          input.expectedSessionVersion + 1,
          input.learningSyllabusVersionId,
        ),
        conditionalDeliveryAudit(
          this.db,
          event,
          `EXISTS(
            SELECT 1 FROM sessions
            WHERE id=? AND version=? AND learning_syllabus_version_id=?
              AND last_syllabus_bind_idempotency_key_hash=?
          )`,
          [
            sessionId,
            input.expectedSessionVersion + 1,
            input.learningSyllabusVersionId,
            input.idempotencyKeyHash,
          ],
        ),
      ]);
    } catch (error) {
      const racedReplay = await this.replay(input);
      if (racedReplay) return racedReplay;
      const current = await this.sessions.get(sessionId);
      if (!current) deliveryNotFound("Session");
      if (current.status !== "SCHEDULED" || (await this.hasParticipation(sessionId))) {
        frozen("Session curriculum binding is frozen", error);
      }
      if (current.version !== input.expectedSessionVersion) deliveryStale("Session");
      mapDeliveryError(error);
    }

    const receipt = await this.replay(input);
    if (!receipt) deliveryStale("Session");
    return receipt;
  }

  private async requiredSession(sessionId: SessionId): Promise<Session> {
    const session = await this.sessions.get(sessionId);
    if (!session) deliveryNotFound("Session");
    return session;
  }

  private async hasParticipation(sessionId: SessionId): Promise<boolean> {
    return Boolean(
      await this.db
        .prepare(`SELECT 1 present FROM session_participations WHERE session_id=? LIMIT 1`)
        .bind(sessionId)
        .first(),
    );
  }

  private async candidatesForPath(
    pathProgramId: CanonicalId<"path_program">,
  ): Promise<SessionSyllabusVersionSummary[]> {
    const mapping = await this.mappingForPath(pathProgramId);
    const rows = mapping?.lifecycle === "ACTIVE"
      ? (
          await this.db
            .prepare(
              `SELECT v.id version_id,v.syllabus_id,v.version_number,v.title,v.published_at,
                      s.owner_type,s.owner_id
               FROM learning_syllabus_versions v
               JOIN learning_syllabi s ON s.id=v.syllabus_id
               WHERE v.state='PUBLISHED' AND s.lifecycle='ACTIVE'
                 AND s.owner_type='HOUSE_CURRICULUM' AND s.owner_id=?
               ORDER BY s.code,v.version_number DESC,v.id`,
            )
            .bind(mapping.curriculum_owner_id)
            .all<CandidateRow>()
        ).results
      : (
          await this.db
            .prepare(
              `SELECT v.id version_id,v.syllabus_id,v.version_number,v.title,v.published_at,
                      s.owner_type,s.owner_id
               FROM learning_syllabus_versions v
               JOIN learning_syllabi s ON s.id=v.syllabus_id
               WHERE v.state='PUBLISHED' AND s.lifecycle='ACTIVE'
                 AND s.owner_type='HOUSE_PATH' AND s.owner_id=?
                 AND NOT EXISTS(
                   SELECT 1 FROM learning_curriculum_path_mappings m WHERE m.path_program_id=?
                 )
               ORDER BY s.code,v.version_number DESC,v.id`,
            )
            .bind(pathProgramId, pathProgramId)
            .all<CandidateRow>()
        ).results;
    return rows.map(summaryFromRow);
  }

  private async summaryForVersion(
    versionId: LearningSyllabusVersionId,
  ): Promise<SessionSyllabusVersionSummary | null> {
    const row = await this.db
      .prepare(
        `SELECT v.id version_id,v.syllabus_id,v.version_number,v.title,v.published_at,
                s.owner_type,s.owner_id
         FROM learning_syllabus_versions v
         JOIN learning_syllabi s ON s.id=v.syllabus_id
         WHERE v.id=?`,
      )
      .bind(versionId)
      .first<CandidateRow>();
    return row ? summaryFromRow(row) : null;
  }

  private async requireCompatibleVersion(
    pathProgramId: CanonicalId<"path_program">,
    versionId: LearningSyllabusVersionId,
  ): Promise<VersionAuthorityRow> {
    const row = await this.db
      .prepare(
        `SELECT v.id version_id,v.syllabus_id,v.version_number,v.title,v.published_at,
                v.state version_state,s.lifecycle syllabus_lifecycle,s.owner_type,s.owner_id
         FROM learning_syllabus_versions v
         JOIN learning_syllabi s ON s.id=v.syllabus_id
         WHERE v.id=?`,
      )
      .bind(versionId)
      .first<VersionAuthorityRow>();
    if (!row) versionNotFound();
    if (row.version_state !== "PUBLISHED" || row.syllabus_lifecycle !== "ACTIVE") {
      versionUnavailable();
    }
    if (row.owner_type === "TOPPI_PROGRAM") ownerMismatch();

    const mapping = await this.mappingForPath(pathProgramId);
    if (row.owner_type === "HOUSE_PATH") {
      if (mapping || row.owner_id !== pathProgramId) ownerMismatch();
      return row;
    }
    if (row.owner_type !== "HOUSE_CURRICULUM") ownerMismatch();
    if (!mapping || mapping.lifecycle !== "ACTIVE") mappingUnavailable();
    if (mapping.curriculum_owner_id !== row.owner_id) ownerMismatch();
    return row;
  }

  private async mappingForPath(
    pathProgramId: CanonicalId<"path_program">,
  ): Promise<MappingRow | null> {
    return this.db
      .prepare(
        `SELECT m.curriculum_owner_id,o.lifecycle
         FROM learning_curriculum_path_mappings m
         JOIN learning_curriculum_owners o ON o.id=m.curriculum_owner_id
         WHERE m.path_program_id=?`,
      )
      .bind(pathProgramId)
      .first<MappingRow>();
  }

  private async replay(
    input: Pick<BindSessionSyllabusInput, "idempotencyKeyHash" | "requestFingerprint">,
  ): Promise<SessionSyllabusBindingResult | null> {
    const row = await this.db
      .prepare(
        `SELECT request_fingerprint,result_json
         FROM command_receipts
         WHERE command_scope=? AND idempotency_key_hash=?`,
      )
      .bind(BIND_SCOPE, input.idempotencyKeyHash)
      .first<ReceiptRow>();
    if (!row) return null;
    if (row.request_fingerprint !== input.requestFingerprint) idempotencyConflict();
    return JSON.parse(row.result_json) as SessionSyllabusBindingResult;
  }
}

function guardedReceipt(
  db: D1Database,
  input: Pick<BindSessionSyllabusInput, "idempotencyKeyHash" | "requestFingerprint">,
  sessionId: SessionId,
  result: SessionSyllabusBindingResult,
  at: string,
  committedVersion: number,
  versionId: LearningSyllabusVersionId,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO command_receipts(
         id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at
       ) VALUES(
         (SELECT ? WHERE EXISTS(
           SELECT 1 FROM sessions
           WHERE id=? AND version=? AND learning_syllabus_version_id=?
             AND last_syllabus_bind_idempotency_key_hash=?
         )),?,?,?,?,?,?
       )`,
    )
    .bind(
      createCanonicalId<"command_receipt">(),
      sessionId,
      committedVersion,
      versionId,
      input.idempotencyKeyHash,
      BIND_SCOPE,
      input.idempotencyKeyHash,
      input.requestFingerprint,
      sessionId,
      JSON.stringify(result),
      at,
    );
}

function summaryFromRow(row: CandidateRow): SessionSyllabusVersionSummary {
  return {
    learningSyllabusVersionId: parseCanonicalId<"learning_syllabus_version">(row.version_id),
    learningSyllabusId: parseCanonicalId<"learning_syllabus">(row.syllabus_id),
    versionNumber: row.version_number,
    title: row.title,
    publishedAt: row.published_at,
    owner: ownerFromRow(row),
  };
}

function ownerFromRow(row: Pick<CandidateRow, "owner_type" | "owner_id">): LearningSyllabusOwner {
  if (row.owner_type === "HOUSE_PATH") {
    return { type: "HOUSE_PATH", id: parseCanonicalId<"path_program">(row.owner_id) };
  }
  if (row.owner_type === "TOPPI_PROGRAM") {
    return { type: "TOPPI_PROGRAM", id: parseCanonicalId<"toppi_program">(row.owner_id) };
  }
  return {
    type: "HOUSE_CURRICULUM",
    id: parseCanonicalId<"learning_curriculum_owner">(row.owner_id),
  };
}

function validateReplay(input: Pick<BindSessionSyllabusInput, "idempotencyKeyHash" | "requestFingerprint">): void {
  if (!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "Session Syllabus binding idempotency data is invalid",
      category: "validation",
      httpStatus: 400,
    });
  }
}

function requiredCorrectionReason(value: string | null | undefined): string {
  const reason = value?.trim() ?? "";
  if (reason.length < 1 || reason.length > 500) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "A correction reason is required when replacing the Session SyllabusVersion",
      category: "validation",
      httpStatus: 400,
    });
  }
  return reason;
}

function versionNotFound(): never {
  throw new DomainError({
    code: ErrorCode.SessionSyllabusVersionNotFound,
    message: "Shared SyllabusVersion was not found",
    category: "not_found",
    httpStatus: 404,
  });
}

function versionUnavailable(): never {
  throw new DomainError({
    code: ErrorCode.SessionSyllabusVersionUnavailable,
    message: "Shared SyllabusVersion is not an ACTIVE published candidate",
    category: "conflict",
    httpStatus: 409,
  });
}

function ownerMismatch(): never {
  throw new DomainError({
    code: ErrorCode.SessionSyllabusOwnerMismatch,
    message: "Shared Syllabus owner is incompatible with the Session Path",
    category: "conflict",
    httpStatus: 409,
  });
}

function mappingUnavailable(): never {
  throw new DomainError({
    code: ErrorCode.SessionSyllabusMappingUnavailable,
    message: "Canonical House curriculum mapping is unavailable for the Session Path",
    category: "conflict",
    httpStatus: 409,
  });
}

function frozen(message: string, cause?: unknown): never {
  throw new DomainError({
    code: ErrorCode.SessionSyllabusBindingFrozen,
    message,
    category: "conflict",
    httpStatus: 409,
    cause,
  });
}

function idempotencyConflict(): never {
  throw new DomainError({
    code: ErrorCode.SessionSyllabusIdempotencyConflict,
    message: "Idempotency key was reused with a different Session Syllabus binding request",
    category: "conflict",
    httpStatus: 409,
  });
}
