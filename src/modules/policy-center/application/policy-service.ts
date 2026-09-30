import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { AuditEvent } from "../../../platform/audit/audit-event";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { PolicyDefinitionRegistry, PolicyDefinitionRegistration } from "./policy-definition-registry";
import type { PolicyAuthorizer, PolicyDefinition, PolicyStreamId, PolicyTarget, PolicyVersionId } from "../domain/policy";

interface StreamRow { id: string; revision: number; latest_version: number }
interface DraftRow { id: string; stream_id: string; version: number; stored_state: "DRAFT" | "PUBLISHED"; payload_json: string; target_type: "GLOBAL" | "CENTER"; target_id: string | null }
interface ReceiptRow { request_fingerprint: string; result_json: string }
interface PolicyReplay { idempotencyKeyHash: string; requestFingerprint: string }
interface CreateDraftResult { streamId: PolicyStreamId; versionId: PolicyVersionId; version: number; revision: number }
interface StoredCreateDraftResult extends CreateDraftResult { actorUserId: CanonicalId<"access_user"> }
interface StoredPublishResult { actorUserId: CanonicalId<"access_user">; versionId: PolicyVersionId; published: true }

const CREATE_SCOPE = "policy.version.create";
const PUBLISH_SCOPE = "policy.version.publish";

export class PolicyService {
  constructor(
    private readonly db: D1Database,
    private readonly authorizer: PolicyAuthorizer,
    private readonly registry: PolicyDefinitionRegistry,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async createDraft<T>(
    context: RequestContext,
    principal: AccessPrincipal,
    definition: PolicyDefinition<T>,
    target: PolicyTarget,
    input: PolicyReplay & { value: unknown; changeReason: string; expectedRevision?: number },
  ): Promise<CreateDraftResult> {
    const registration = this.registry.requireDefinition(definition);
    await this.validateTarget(registration, target);
    await this.authorize(principal, registration, target);
    validateReplay(input);
    const replayed = await this.replayCreate(input, principal);
    if (replayed) return replayed;

    const value = definition.validate(input.value);
    const reason = requiredText(input.changeReason);
    const at = this.clock().toISOString();
    const existing = await this.findStream(definition, target);
    const streamId = existing ? parseCanonicalId<"policy_stream">(existing.id) : createCanonicalId<"policy_stream">(this.clock().valueOf());
    const versionId = createCanonicalId<"policy_version">(this.clock().valueOf());
    const expected = input.expectedRevision ?? 0;
    if ((existing?.revision ?? 0) !== expected) stale();
    const version = (existing?.latest_version ?? 0) + 1;
    const result: StoredCreateDraftResult = { actorUserId: principal.userId, streamId, versionId, version, revision: expected + 1 };
    const event = createAuditEvent(context, "POLICY_VERSION_CREATED", "policy_version", versionId, { streamId, domain: definition.domain, policyKey: definition.key, targetType: target.type, targetId: target.id, version, changeReason: reason }, { type: "user", id: principal.userId }, at);
    const statements: D1PreparedStatement[] = [];
    if (!existing) statements.push(this.db.prepare(`INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,?,?,?,?,0,?,?)`).bind(streamId, definition.domain, definition.key, target.type, target.id, at, principal.userId));
    statements.push(
      this.db.prepare(`INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,supersedes_version_id,publish_mutation_id) SELECT ?,?,?,'DRAFT',NULL,NULL,?,?,?,?,NULL,NULL WHERE EXISTS(SELECT 1 FROM policy_streams WHERE id=? AND revision=?)`).bind(versionId, streamId, version, JSON.stringify(value), principal.userId, at, reason, streamId, expected),
      this.db.prepare(`UPDATE policy_streams SET revision=revision+1 WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND stored_state='DRAFT')`).bind(streamId, expected, versionId),
      conditionalAudit(this.db, event, `EXISTS(SELECT 1 FROM policy_versions v JOIN policy_streams s ON s.id=v.stream_id WHERE v.id=? AND v.stored_state='DRAFT' AND s.revision=?)`, [versionId, expected + 1]),
      conditionalReceipt(this.db, CREATE_SCOPE, input, versionId, result, at, `EXISTS(SELECT 1 FROM policy_versions v JOIN policy_streams s ON s.id=v.stream_id WHERE v.id=? AND v.stored_state='DRAFT' AND s.revision=?)`, [versionId, expected + 1]),
    );
    try {
      const results = await new D1AtomicWriter(this.db).commit(statements);
      const offset = existing ? 0 : 1;
      if (Number(results[offset + 1]?.meta.changes ?? 0) !== 1 || Number(results[offset + 3]?.meta.changes ?? 0) !== 1) stale();
    } catch (cause) {
      const raced = await this.replayCreate(input, principal);
      if (raced) return raced;
      mapConflict(cause);
    }
    return { streamId, versionId, version, revision: expected + 1 };
  }

  async publish(
    context: RequestContext,
    principal: AccessPrincipal,
    definition: PolicyDefinition<unknown>,
    versionId: PolicyVersionId,
    input: PolicyReplay & { effectiveFrom: string; expectedRevision: number },
  ): Promise<void> {
    const registration = this.registry.requireDefinition(definition);
    validateReplay(input);
    const effectiveFrom = canonicalInstant(input.effectiveFrom);
    const draft = await this.db.prepare(`SELECT v.id,v.stream_id,v.version,v.stored_state,v.payload_json,s.target_type,s.target_id FROM policy_versions v JOIN policy_streams s ON s.id=v.stream_id WHERE v.id=? AND s.domain=? AND s.policy_key=?`).bind(versionId, definition.domain, definition.key).first<DraftRow>();
    if (!draft) notFound();
    const draftTarget: PolicyTarget = draft.target_type === "GLOBAL"
      ? { type: "GLOBAL", id: null }
      : { type: "CENTER", id: parseCanonicalId<"center">(draft.target_id!) };
    await this.authorize(principal, registration, draftTarget);
    const replayed = await this.replayPublish(input, principal, versionId);
    if (replayed) return;
    if (draft.stored_state !== "DRAFT") notFound();
    try { definition.validate(JSON.parse(draft.payload_json)); } catch (cause) { invalidPayload(cause); }
    const at = this.clock().toISOString();
    const mutationId = createCanonicalId<"policy_mutation">(this.clock().valueOf());
    const prior = await this.db.prepare(`SELECT id FROM policy_versions WHERE stream_id=? AND stored_state='PUBLISHED' ORDER BY effective_from DESC LIMIT 1`).bind(draft.stream_id).first<{ id: string }>();
    const result: StoredPublishResult = { actorUserId: principal.userId, versionId, published: true };
    const event = createAuditEvent(context, "POLICY_VERSION_PUBLISHED", "policy_version", versionId, { streamId: draft.stream_id, domain: definition.domain, policyKey: definition.key, version: draft.version, effectiveFrom, supersedesVersionId: prior?.id ?? null }, { type: "user", id: principal.userId }, at);
    const supersededEvent = prior ? createAuditEvent(context, "POLICY_VERSION_SUPERSEDED", "policy_version", parseCanonicalId<"policy_version">(prior.id), { streamId: draft.stream_id, supersededByVersionId: versionId, effectiveUntil: effectiveFrom }, { type: "user", id: principal.userId }, at) : null;
    const guard = `EXISTS(SELECT 1 FROM policy_streams WHERE id=? AND revision=?) AND NOT EXISTS(SELECT 1 FROM policy_versions WHERE stream_id=? AND stored_state='PUBLISHED' AND effective_from>=?)`;
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`UPDATE policy_versions SET effective_until=? WHERE id=(SELECT id FROM policy_versions WHERE stream_id=? AND stored_state='PUBLISHED' ORDER BY effective_from DESC LIMIT 1) AND ${guard}`).bind(effectiveFrom, draft.stream_id, draft.stream_id, input.expectedRevision, draft.stream_id, effectiveFrom),
      this.db.prepare(`UPDATE policy_versions SET stored_state='PUBLISHED',effective_from=?,supersedes_version_id=?,publish_mutation_id=? WHERE id=? AND stored_state='DRAFT' AND ${guard}`).bind(effectiveFrom, prior?.id ?? null, mutationId, versionId, draft.stream_id, input.expectedRevision, draft.stream_id, effectiveFrom),
      this.db.prepare(`UPDATE policy_streams SET revision=revision+1 WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND stored_state='PUBLISHED' AND publish_mutation_id=?)`).bind(draft.stream_id, input.expectedRevision, versionId, mutationId),
      conditionalAudit(this.db, event, `EXISTS(SELECT 1 FROM policy_versions v JOIN policy_streams s ON s.id=v.stream_id WHERE v.id=? AND v.stored_state='PUBLISHED' AND v.publish_mutation_id=? AND s.revision=?)`, [versionId, mutationId, input.expectedRevision + 1]),
    ];
    if (supersededEvent) statements.push(conditionalAudit(this.db, supersededEvent, `EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND effective_until=?) AND EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND publish_mutation_id=?)`, [prior!.id, effectiveFrom, versionId, mutationId]));
    statements.push(conditionalReceipt(this.db, PUBLISH_SCOPE, input, versionId, result, at, `EXISTS(SELECT 1 FROM policy_versions v JOIN policy_streams s ON s.id=v.stream_id WHERE v.id=? AND v.stored_state='PUBLISHED' AND v.publish_mutation_id=? AND s.revision=?)`, [versionId, mutationId, input.expectedRevision + 1]));
    try {
      const results = await new D1AtomicWriter(this.db).commit(statements);
      if (Number(results[1]?.meta.changes ?? 0) !== 1 || Number(results[2]?.meta.changes ?? 0) !== 1 || Number(results[results.length - 1]?.meta.changes ?? 0) !== 1) timeline();
    } catch (cause) {
      const raced = await this.replayPublish(input, principal, versionId);
      if (raced) return;
      mapConflict(cause);
    }
  }

  private async authorize(principal: AccessPrincipal, registration: PolicyDefinitionRegistration<unknown>, target: PolicyTarget): Promise<void> {
    const resource = target.type === "CENTER" ? { centerId: target.id } : {};
    await this.authorizer.authorizeSurface(principal, "BO", resource);
    const permission = target.type === "CENTER" && registration.centerManagementPermission
      ? registration.centerManagementPermission
      : registration.managementPermission;
    await this.authorizer.authorize(principal, permission, resource);
  }

  private async validateTarget(registration: PolicyDefinitionRegistration<unknown>, target: PolicyTarget): Promise<void> {
    if (!registration.targetTypes.includes(target.type)) invalid("Policy target type is not supported by its owning domain");
    if (target.type === "GLOBAL") {
      if (target.id !== null) invalid("GLOBAL Policy target cannot have an ID");
      return;
    }
    if (!target.id) invalid("CENTER Policy target requires a canonical Center ID");
    const exists = await this.db.prepare(`SELECT 1 present FROM centers WHERE id=?`).bind(target.id).first<{ present: number }>();
    if (!exists) invalid("Policy target must reference an existing canonical Center");
  }

  private findStream<T>(definition: PolicyDefinition<T>, target: PolicyTarget): Promise<StreamRow | null> {
    return this.db.prepare(`SELECT s.id,s.revision,COALESCE(MAX(v.version),0) latest_version FROM policy_streams s LEFT JOIN policy_versions v ON v.stream_id=s.id WHERE s.domain=? AND s.policy_key=? AND s.target_type=? AND s.target_id IS ? GROUP BY s.id,s.revision`).bind(definition.domain, definition.key, target.type, target.id).first<StreamRow>();
  }

  private async replayCreate(input: PolicyReplay, principal: AccessPrincipal): Promise<CreateDraftResult | null> {
    const stored = await replay<StoredCreateDraftResult>(this.db, CREATE_SCOPE, input);
    if (!stored) return null;
    if (stored.actorUserId !== principal.userId) idempotencyConflict();
    try {
      return { streamId: parseCanonicalId<"policy_stream">(stored.streamId), versionId: parseCanonicalId<"policy_version">(stored.versionId), version: positiveInteger(stored.version), revision: positiveInteger(stored.revision) };
    } catch (cause) { receiptIntegrity(cause); }
  }

  private async replayPublish(input: PolicyReplay, principal: AccessPrincipal, versionId: PolicyVersionId): Promise<boolean> {
    const stored = await replay<StoredPublishResult>(this.db, PUBLISH_SCOPE, input);
    if (!stored) return false;
    if (stored.actorUserId !== principal.userId || stored.versionId !== versionId || stored.published !== true) idempotencyConflict();
    return true;
  }
}

function conditionalAudit(db: D1Database, event: AuditEvent, predicate: string, args: unknown[]): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id, event.occurredAt, event.requestId, event.actorType, event.actorId, event.action, event.subjectType, event.subjectId, event.outcome, event.environment, JSON.stringify(event.payload), event.schemaVersion, ...args);
}

function conditionalReceipt(db: D1Database, scope: string, input: PolicyReplay, subjectId: CanonicalId, result: unknown, at: string, predicate: string, args: unknown[]): D1PreparedStatement {
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE ${predicate}`).bind(createCanonicalId<"command_receipt">(), scope, input.idempotencyKeyHash, input.requestFingerprint, subjectId, JSON.stringify(result), at, ...args);
}

async function replay<T>(db: D1Database, scope: string, input: PolicyReplay): Promise<T | null> {
  const row = await db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope, input.idempotencyKeyHash).first<ReceiptRow>();
  if (!row) return null;
  if (row.request_fingerprint !== input.requestFingerprint) idempotencyConflict();
  try { return JSON.parse(row.result_json) as T; } catch (cause) { receiptIntegrity(cause); }
}

function validateReplay(input: PolicyReplay): void {
  if (!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) invalid("Policy idempotency values must be lowercase SHA-256 hashes");
}
function positiveInteger(value: unknown): number { if (!Number.isSafeInteger(value) || Number(value) < 1) receiptIntegrity(); return Number(value); }
function requiredText(value: string): string { const text = value.trim(); if (!text || text.length > 1000) invalid("changeReason is required and must be at most 1000 characters"); return text; }
function canonicalInstant(value: string): string { const parsed = Date.parse(value); if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) invalid("effectiveFrom must be a canonical UTC instant"); return value; }
function mapConflict(cause: unknown): never { if (cause instanceof DomainError) throw cause; const message = String(cause); if (message.includes("idx_policy_version_one_draft")) conflict("A Draft already exists for this policy stream"); if (message.includes("POLICY_PUBLISHED_VERSION_IMMUTABLE")) immutable(); conflict("Policy mutation conflicts with canonical state", cause); }
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.PolicyInvalidInput, message, category: "validation", httpStatus: 400 }); }
function invalidPayload(cause: unknown): never { throw new DomainError({ code: ErrorCode.PolicyInvalidPayload, message: "Policy payload failed its owning domain schema", category: "validation", httpStatus: 400, cause }); }
function stale(): never { throw new DomainError({ code: ErrorCode.PolicyStaleRevision, message: "Policy stream revision is stale", category: "conflict", httpStatus: 409 }); }
function timeline(): never { throw new DomainError({ code: ErrorCode.PolicyTimelineConflict, message: "Published policy versions must append a strictly later effective time", category: "conflict", httpStatus: 409 }); }
function immutable(): never { throw new DomainError({ code: ErrorCode.PolicyPublishedImmutable, message: "Published policy history is immutable", category: "conflict", httpStatus: 409 }); }
function conflict(message: string, cause?: unknown): never { throw new DomainError({ code: ErrorCode.PolicyTimelineConflict, message, category: "conflict", httpStatus: 409, ...(cause === undefined ? {} : { cause }) }); }
function idempotencyConflict(): never { throw new DomainError({ code: ErrorCode.Conflict, message: "Policy idempotency key conflicts with another command", category: "conflict", httpStatus: 409 }); }
function receiptIntegrity(cause?: unknown): never { throw new DomainError({ code: ErrorCode.PolicyResolutionUnavailable, message: "Policy command receipt is invalid", category: "infrastructure", httpStatus: 503, ...(cause === undefined ? {} : { cause }) }); }
function notFound(): never { throw new DomainError({ code: ErrorCode.PolicyVersionNotFound, message: "Policy Draft was not found", category: "not_found", httpStatus: 404 }); }