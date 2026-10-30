import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { TermWeekId } from "../../operating-cycle/domain/operating-cycle";

export interface GlobalWeekLockAuthorizer {
  authorizeSurface(principal: AccessPrincipal, surface: "BO", resource: {}): Promise<void>;
  authorize(principal: AccessPrincipal, permissionKey: string, resource: {}): Promise<void>;
}
export type GlobalWeekLockState = { termWeekId: TermWeekId; locked: boolean; version: number };
export type GlobalWeekLockCommand = {
  termWeekId: TermWeekId; locked: boolean; expectedVersion: number;
  reason: string; idempotencyKeyHash: string; requestFingerprint: string;
};

/** The HO facade owns the host boundary. Core independently requires GLOBAL authority.
 *  No Center BO manager can overwrite this lock, even if they can reopen their own week.
 */
export class GlobalTermWeekRegistrationLockService {
  constructor(private readonly db: D1Database, private readonly access: GlobalWeekLockAuthorizer,
    private readonly now: () => Date = () => new Date()) {}

  async read(termWeekId: TermWeekId): Promise<GlobalWeekLockState> {
    await this.requireGlobal(termWeekId);
    const row = await this.db.prepare("SELECT registration_locked,version FROM workforce_global_week_controls WHERE term_week_id=?")
      .bind(termWeekId).first<{registration_locked:number;version:number}>();
    return { termWeekId, locked: row?.registration_locked === 1, version: row?.version ?? 0 };
  }

  async readIfGlobal(termWeekId: TermWeekId): Promise<GlobalWeekLockState | null> {
    const row = await this.db.prepare(`SELECT w.id FROM term_weeks w JOIN terms t ON t.id=w.term_id
      WHERE w.id=? AND t.scope_type='GLOBAL'`).bind(termWeekId).first<{id:string}>();
    return row ? this.read(termWeekId) : null;
  }

  async set(context: RequestContext, principal: AccessPrincipal, input: GlobalWeekLockCommand): Promise<GlobalWeekLockState> {
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "operating_cycle.global_week.lock", {});
    await this.requireGlobal(input.termWeekId);
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 ||
        !input.reason.trim() || input.reason.trim().length > 500 ||
        !/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) ||
        !/^[0-9a-f]{64}$/.test(input.requestFingerprint))
      this.fail(400, ErrorCode.WorkforceShiftInvalidInput, "Invalid global week lock command");
    const scope = "workforce.global_termweek.registration_lock";
    const existing = await this.db.prepare(
      "SELECT request_fingerprint FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?",
    ).bind(scope, input.idempotencyKeyHash).first<{request_fingerprint:string}>();
    if (existing) {
      if (existing.request_fingerprint !== input.requestFingerprint)
        this.fail(409, ErrorCode.WorkforceShiftConflict, "Reused idempotency key with another command");
      return this.read(input.termWeekId);
    }
    const at = this.now().toISOString();
    const mutationId = createCanonicalId<"workforce_mutation">();
    const version = input.expectedVersion + 1;
    const event = createAuditEvent(context, "WORKFORCE_GLOBAL_TERM_WEEK_REGISTRATION_LOCK_CHANGED",
      "term_week", input.termWeekId,
      { locked: input.locked, reason: input.reason.trim(), expectedVersion: input.expectedVersion, version },
      { type: "user", id: principal.userId }, at);
    const change = this.db.prepare(`
      INSERT INTO workforce_global_week_controls
        (term_week_id,registration_locked,version,updated_at,updated_by_user_id,last_mutation_id)
      SELECT ?,?,?,?,?,? WHERE (?=0 AND NOT EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=?))
        OR EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=? AND version=?)
      ON CONFLICT(term_week_id) DO UPDATE SET registration_locked=excluded.registration_locked,
        version=workforce_global_week_controls.version+1,updated_at=excluded.updated_at,
        updated_by_user_id=excluded.updated_by_user_id,last_mutation_id=excluded.last_mutation_id
      WHERE workforce_global_week_controls.version=?
    `).bind(input.termWeekId,input.locked?1:0,version,at,principal.userId,mutationId,
      input.expectedVersion,input.termWeekId,input.termWeekId,input.expectedVersion,input.expectedVersion);
    const fence = "EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=? AND version=? AND last_mutation_id=?)";
    const audit = this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${fence}`).bind(
      event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,
      event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,input.termWeekId,version,mutationId);
    const receipt = this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      SELECT ?,?,?,?,?,?,? WHERE ${fence}`).bind(
      createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,input.termWeekId,
      JSON.stringify({termWeekId:input.termWeekId,locked:input.locked,version}),at,input.termWeekId,version,mutationId);
    const result = await new D1AtomicWriter(this.db).commit([change,audit,receipt]);
    if (Number(result[0]?.meta.changes ?? 0) !== 1 || Number(result[2]?.meta.changes ?? 0) !== 1)
      this.fail(409, ErrorCode.WorkforceAvailabilityStaleVersion, "Global TermWeek lock changed; reload");
    return this.read(input.termWeekId);
  }

  private async requireGlobal(id: TermWeekId): Promise<void> {
    const row = await this.db.prepare(`SELECT w.id FROM term_weeks w JOIN terms t ON t.id=w.term_id
      WHERE w.id=? AND t.scope_type='GLOBAL'`).bind(id).first<{id:string}>();
    if (!row) this.fail(404, ErrorCode.NotFound, "Global TermWeek not found");
  }
  private fail(status: number, code: ErrorCode, message: string): never {
    throw new DomainError({ code, message, httpStatus: status,
      category: status === 404 ? "not_found" : status === 409 ? "conflict" : "validation" });
  }
}
