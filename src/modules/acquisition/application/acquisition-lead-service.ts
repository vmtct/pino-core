import { asPublicAnonymousRequestContext, type RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import {
  childAge, intentKind, normalizeAcquisitionPhone, provenance, publicSourcePair, sourceBrand, sourceSurface,
  type AcquisitionIntentKind, type AcquisitionIntentStatus, type AcquisitionProvenance,
  type AcquisitionSourceBrand, type AcquisitionSourceSurface,
} from "../domain/acquisition";
import { assertWebsiteInterestPolicy, canonicalizeWebsiteInterest, serializeWebsiteInterest, type WebsiteIntakePolicy } from "../domain/website-interest";

type Replay = { idempotencyKeyHash: string; requestFingerprint: string };
type SubmitInput = Replay & {
  phone: string;
  sourceBrand: AcquisitionSourceBrand;
  sourceSurface: AcquisitionSourceSurface;
  intentKind: AcquisitionIntentKind;
  childAge?: number | null;
  provenance?: AcquisitionProvenance;
    centerId?: CanonicalId<"center">;
};
type ManualSubmitInput = Replay & {
  phone: string;
  sourceBrand: AcquisitionSourceBrand;
  intentKind: AcquisitionIntentKind;
  childAge?: number | null;
    centerId: CanonicalId<"center">;
};

export interface AcquisitionSubmitResult {
  leadId: CanonicalId<"acquisition_lead">;
  intentId: CanonicalId<"acquisition_intent">;
  status: "SUBMITTED";
  nextStep: "MANUAL_CONTACT";
}

interface IntentRow {
  id: string;
  lead_id: string;
  normalized_contact_value: string;
  source_brand: AcquisitionSourceBrand;
  source_surface: AcquisitionSourceSurface;
  intent_kind: AcquisitionIntentKind;
  child_age: number | null;
  provenance_json: string;
  status: AcquisitionIntentStatus;
  verification_method: string | null;
  contacted_at: string | null;
  verified_at: string | null;
  closed_at: string | null;
  close_reason: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

interface LeadRow {
  id: string;
  normalized_contact_value: string;
  status: "ACTIVE" | "ARCHIVED";
  archived_at: string | null;
  archive_reason: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export class AcquisitionLeadService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async submit(context: RequestContext, input: SubmitInput): Promise<AcquisitionSubmitResult> {
    return this.submitInternal(context, input, "acquisition.intent.submit", { type: "public_anonymous", id: null }, true);
  }

  /** Unmounted website intake candidate. Public transport and production admission are separate. */
  async submitWebsiteInterest(context: RequestContext, body: unknown, policy: WebsiteIntakePolicy, idempotencyKey: string): Promise<AcquisitionSubmitResult> {
    if (context.environment === "production") invalid("Website registration interest is not enabled");
    const scope = "acquisition.intent.website-submit" as const;
    if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 200 || Array.from(idempotencyKey).some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; })) invalid("Website idempotency key is invalid");
    const now = this.clock();
    const input = canonicalizeWebsiteInterest(body, now);
    const hash = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, "0")).join("");
    const replay: Replay = { idempotencyKeyHash: await hash(idempotencyKey.trim()), requestFingerprint: await hash(JSON.stringify({ scope, schemaVersion: 1, phone: input.phone, contactName: input.contactName, interest: input.interest, consentVersion: input.consent.version })) };
    const prior = await this.replay<AcquisitionSubmitResult>(scope, replay);
    if (prior) return prior;
    assertWebsiteInterestPolicy(input, policy);
    return this.submitInternal(asPublicAnonymousRequestContext(context), { ...replay, phone: input.phone,
      sourceBrand: input.sourceBrand, sourceSurface: input.sourceSurface, intentKind: input.intentKind }, scope,
      { type: "public_anonymous", id: null }, true, { metadata: serializeWebsiteInterest(input), at: now.toISOString() });
  }

  async submitManual(context: RequestContext, input: ManualSubmitInput): Promise<AcquisitionSubmitResult> {
    if (context.actor?.actorType !== "user") invalid("Manual acquisition requires an authenticated user");
        await this.requireActiveCenter(input.centerId);
    return this.submitInternal(context, { ...input, sourceSurface: "STAFF" }, "acquisition.intent.manual-submit", undefined, false);
  }

  private async submitInternal(
    context: RequestContext,
    input: SubmitInput,
    scope: "acquisition.intent.submit" | "acquisition.intent.manual-submit" | "acquisition.intent.website-submit",
    actor: { type: string; id: CanonicalId | null } | undefined,
    publicOnly: boolean,
    website?: { metadata: string; at: string },
  ): Promise<AcquisitionSubmitResult> {
    validateReplay(input);
    const prior = await this.replay<AcquisitionSubmitResult>(scope, input);
    if (prior) return prior;
    const phone = normalizeAcquisitionPhone(input.phone);
    const brand = sourceBrand(input.sourceBrand);
    const surface = sourceSurface(input.sourceSurface);
    const kind = intentKind(input.intentKind);
    if (publicOnly) publicSourcePair(brand, surface);
    else if (surface !== "STAFF") invalid("Manual acquisition must use STAFF source");
    const age = childAge(input.childAge);
    let centerId: CanonicalId<"center"> | null = null;
    let source = provenance(input.provenance ?? {});
    if (!publicOnly) {
      centerId = input.centerId ?? invalid("Manual acquisition Center is required");
      source = provenance({ ...source, centerId });
    }
    const at = website?.at ?? this.clock().toISOString();
    const leadCandidateId = createCanonicalId<"acquisition_lead">(Date.parse(at));
    const intentId = createCanonicalId<"acquisition_intent">(Date.parse(at));
    const receiptId = createCanonicalId<"command_receipt">(Date.parse(at));
    const audit = createAuditEvent(context, "ACQUISITION_INTENT_SUBMITTED", "acquisition_intent", intentId, {
      sourceBrand: brand, sourceSurface: surface, intentKind: kind, centerId,
    }, actor, at);
    const reactivationAudit = createAuditEvent(context, "ACQUISITION_LEAD_REACTIVATED", "acquisition_lead", null,
      { status: "ACTIVE" }, actor, at);

    const statements = [
      this.db.prepare(`INSERT OR IGNORE INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version)
        VALUES(?,'PHONE',?,'ACTIVE',?,?,1)`).bind(leadCandidateId, phone, at, at),
      this.conditionalReactivationAudit(reactivationAudit, phone),
      this.db.prepare(`UPDATE acquisition_leads SET status='ACTIVE',archived_at=NULL,archive_reason=NULL,updated_at=?,version=version+1
        WHERE contact_type='PHONE' AND normalized_contact_value=? AND status='ARCHIVED'`).bind(at, phone),
      website ? this.db.prepare(`INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,child_age,provenance_json,status,created_at,updated_at,version,website_interest_json)
        SELECT ?,id,?,?,?,?,?,'SUBMITTED',?,?,1,? FROM acquisition_leads WHERE contact_type='PHONE' AND normalized_contact_value=?`)
        .bind(intentId, brand, surface, kind, age, JSON.stringify(source), at, at, website.metadata, phone)
        : this.db.prepare(`INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,child_age,provenance_json,status,created_at,updated_at,version)
        SELECT ?,id,?,?,?,?,?,'SUBMITTED',?,?,1 FROM acquisition_leads WHERE contact_type='PHONE' AND normalized_contact_value=?`)
        .bind(intentId, brand, surface, kind, age, JSON.stringify(source), at, at, phone),
      new AuditRepository(this.db).prepareAppend(audit),
      this.submitReceipt(receiptId, scope, input, intentId, phone, at),
    ];
    try {
      await new D1AtomicWriter(this.db).commit(statements);
    } catch (cause) {
      const raced = await this.replay<AcquisitionSubmitResult>(scope, input);
      if (raced) return raced;
      throw cause;
    }
    return this.requiredReplay<AcquisitionSubmitResult>(scope, input);
  }

  async listIntents(status?: AcquisitionIntentStatus, limit = 50, centerIds: CanonicalId<"center">[] | null = null) {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
    if (centerIds !== null && centerIds.length === 0) return [];
    const filters: string[] = [];
    const args: unknown[] = [];
    if (centerIds !== null) { filters.push(`json_extract(i.provenance_json,'$.centerId') IN (${centerIds.map(() => "?").join(",")})`); args.push(...centerIds); }
    if (status) { filters.push("i.status=?"); args.push(status); }
    const where = filters.length ? ` WHERE ${filters.join(" AND ")}` : "";
    const query = this.db.prepare(`${INTENT_SELECT}${where} ORDER BY i.created_at DESC LIMIT ?`).bind(...args, bounded);
    const rows = (await query.all<IntentRow>()).results;
    return rows.map(intentProjection);
  }

  async listCenters(centerIds: CanonicalId<"center">[] | null) {
    const where = centerIds === null ? "status='active'" : `status='active' AND id IN (${centerIds.map(() => "?").join(",")})`;
    if (centerIds !== null && centerIds.length === 0) return [];
    const rows = await this.db.prepare(`SELECT id,center_key centerKey,display_name displayName,time_zone timeZone,status FROM centers WHERE ${where} ORDER BY display_name,id`)
      .bind(...(centerIds ?? [])).all<{ id: string; centerKey: string; displayName: string; timeZone: string; status: string }>();
    return rows.results.map((row) => ({ ...row, id: parseCanonicalId<"center">(row.id) }));
  }

  async intentCenterId(intentId: CanonicalId<"acquisition_intent">): Promise<CanonicalId<"center"> | null> {
    const row = await this.db.prepare("SELECT provenance_json provenanceJson FROM acquisition_intents WHERE id=?")
      .bind(intentId).first<{ provenanceJson: string }>();
    if (!row) intentNotFound();
    return centerIdFromProvenance(row.provenanceJson);
  }

  async leadResource(leadId: CanonicalId<"acquisition_lead">): Promise<{ centerId?: CanonicalId<"center"> }> {
    const lead = await this.leadRow(leadId);
    if (!lead) leadNotFound();
    const rows = await this.db.prepare("SELECT DISTINCT json_extract(provenance_json,'$.centerId') centerId FROM acquisition_intents WHERE lead_id=? ORDER BY centerId")
      .bind(leadId).all<{ centerId: string | null }>();
    const only = rows.results.length === 1 ? rows.results[0] : undefined;
    if (only?.centerId) return { centerId: parseCanonicalId<"center">(only.centerId) };
    return {};
  }

  async getIntent(intentId: CanonicalId<"acquisition_intent">) {
    const row = await this.intentRow(intentId);
    if (!row) intentNotFound();
    return intentProjection(row);
  }

  async markContacted(context: RequestContext, intentId: CanonicalId<"acquisition_intent">, input: Replay & { expectedVersion: number }) {
    return this.transitionIntent(context, "acquisition.intent.contacted", "ACQUISITION_INTENT_CONTACTED", intentId, input,
      ["SUBMITTED"], "CONTACTED");
  }

  async verifyContact(context: RequestContext, intentId: CanonicalId<"acquisition_intent">, input: Replay & { expectedVersion: number }) {
    return this.transitionIntent(context, "acquisition.intent.verified", "ACQUISITION_CONTACT_VERIFIED", intentId, input,
      ["SUBMITTED", "CONTACTED"], "CONTACT_VERIFIED");
  }

  async closeIntent(context: RequestContext, intentId: CanonicalId<"acquisition_intent">, input: Replay & { expectedVersion: number; reason: string }) {
    const reason = boundedReason(input.reason);
    return this.transitionIntent(context, "acquisition.intent.closed", "ACQUISITION_INTENT_CLOSED", intentId, input,
      ["SUBMITTED", "CONTACTED", "CONTACT_VERIFIED"], "CLOSED", reason);
  }

  async archiveLead(context: RequestContext, leadId: CanonicalId<"acquisition_lead">, input: Replay & { expectedVersion: number; reason: string; authorizedCenterId?: CanonicalId<"center"> }) {
    validateReplay(input);
    const prior = await this.replay<Record<string, unknown>>("acquisition.lead.archived", input);
    if (prior) return prior;
    const lead = await this.leadRow(leadId);
    if (!lead) leadNotFound();
    if (lead.version !== input.expectedVersion) stale();
    if (lead.status === "ARCHIVED") invalidTransition();
    const active = await this.db.prepare("SELECT count(*) total FROM acquisition_intents WHERE lead_id=? AND status<>'CLOSED'")
      .bind(leadId).first<{ total: number }>();
    if (Number(active?.total ?? 0) > 0) archiveBlocked();
    const at = this.clock().toISOString();
    const reason = boundedReason(input.reason);
    const result = { leadId, status: "ARCHIVED", version: lead.version + 1 };
    const audit = createAuditEvent(context, "ACQUISITION_LEAD_ARCHIVED", "acquisition_lead", leadId, { status: "ARCHIVED", reason }, undefined, at);
    const receiptId = createCanonicalId<"command_receipt">(Date.parse(at));
    const statements = [
      this.guardLeadArchiveReceipt(receiptId, input, leadId, result, at, lead.version, input.authorizedCenterId),
      this.db.prepare(`UPDATE acquisition_leads SET status='ARCHIVED',archived_at=?,archive_reason=?,updated_at=?,version=version+1
        WHERE id=? AND status='ACTIVE' AND version=? AND NOT EXISTS(SELECT 1 FROM acquisition_intents WHERE lead_id=? AND status<>'CLOSED')
        AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM acquisition_intents WHERE lead_id=? AND (json_extract(provenance_json,'$.centerId') IS NULL OR json_extract(provenance_json,'$.centerId')<>?)))
        AND EXISTS(SELECT 1 FROM command_receipts WHERE id=?)`)
        .bind(at, reason, at, leadId, lead.version, leadId, input.authorizedCenterId ?? null, leadId, input.authorizedCenterId ?? null, receiptId),
      this.conditionalAuditForReceipt(audit, "acquisition_leads", leadId, lead.version + 1, "ARCHIVED", receiptId),
    ];
    const writes = await new D1AtomicWriter(this.db).commit(statements);
    if (changes(writes[0]) === 0) return this.resolveFailedLeadMutation(leadId, input, "acquisition.lead.archived");
    if (changes(writes[1]) === 0) throw new Error("Acquisition guarded Lead archive failed");
    return result;
  }

  private async transitionIntent(
    context: RequestContext,
    scope: string,
    action: string,
    intentId: CanonicalId<"acquisition_intent">,
    input: Replay & { expectedVersion: number },
    allowed: AcquisitionIntentStatus[],
    target: AcquisitionIntentStatus,
    reason?: string,
  ) {
    validateReplay(input);
    const prior = await this.replay<Record<string, unknown>>(scope, input);
    if (prior) return prior;
    const row = await this.intentRow(intentId);
    if (!row) intentNotFound();
    if (row.version !== input.expectedVersion) stale();
    if (!allowed.includes(row.status)) invalidTransition();
    const at = this.clock().toISOString();
    const nextVersion = row.version + 1;
    const result = { intentId, status: target, version: nextVersion };
    const audit = createAuditEvent(context, action, "acquisition_intent", intentId, { status: target }, undefined, at);
    const receiptId = createCanonicalId<"command_receipt">(Date.parse(at));
    const statements = [
      this.guardIntentReceipt(receiptId, scope, input, intentId, result, at, row.version, allowed),
      this.intentUpdate(intentId, row.version, allowed, target, at, receiptId, reason),
      this.conditionalAuditForReceipt(audit, "acquisition_intents", intentId, nextVersion, target, receiptId),
    ];
    const writes = await new D1AtomicWriter(this.db).commit(statements);
    if (changes(writes[0]) === 0) return this.resolveFailedIntentMutation(intentId, input, scope, allowed);
    if (changes(writes[1]) === 0) throw new Error("Acquisition guarded Intent transition failed");
    return result;
  }

  private intentUpdate(intentId: CanonicalId<"acquisition_intent">, version: number, allowed: AcquisitionIntentStatus[], target: AcquisitionIntentStatus, at: string, receiptId: CanonicalId<"command_receipt">, reason?: string) {
    const states = allowed.map(() => "?").join(",");
    const gate = "AND EXISTS(SELECT 1 FROM command_receipts WHERE id=?)";
    if (target === "CONTACTED") return this.db.prepare(`UPDATE acquisition_intents SET status='CONTACTED',contacted_at=COALESCE(contacted_at,?),updated_at=?,version=version+1 WHERE id=? AND version=? AND status IN (${states}) ${gate}`).bind(at, at, intentId, version, ...allowed, receiptId);
    if (target === "CONTACT_VERIFIED") return this.db.prepare(`UPDATE acquisition_intents SET status='CONTACT_VERIFIED',contacted_at=COALESCE(contacted_at,?),verified_at=?,verification_method='ZALO_MANUAL',updated_at=?,version=version+1 WHERE id=? AND version=? AND status IN (${states}) ${gate}`).bind(at, at, at, intentId, version, ...allowed, receiptId);
    return this.db.prepare(`UPDATE acquisition_intents SET status='CLOSED',closed_at=?,close_reason=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status IN (${states}) ${gate}`).bind(at, reason, at, intentId, version, ...allowed, receiptId);
  }

  private submitReceipt(id: CanonicalId<"command_receipt">, scope: string, input: Replay, intentId: CanonicalId<"acquisition_intent">, phone: string, at: string) {
    return this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      SELECT ?,?,?,?,?,json_object('leadId',id,'intentId',?,'status','SUBMITTED','nextStep','MANUAL_CONTACT'),?
      FROM acquisition_leads WHERE contact_type='PHONE' AND normalized_contact_value=?`)
      .bind(id, scope, input.idempotencyKeyHash, input.requestFingerprint, intentId, intentId, at, phone);
  }

  private conditionalReactivationAudit(event: ReturnType<typeof createAuditEvent>, phone: string) {
    return this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,'acquisition_lead',id,?,?,json_object('status','ACTIVE','priorArchivedAt',archived_at,'priorArchiveReason',archive_reason),?
      FROM acquisition_leads WHERE contact_type='PHONE' AND normalized_contact_value=? AND status='ARCHIVED'`)
      .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.outcome,event.environment,event.schemaVersion,phone);
  }

  private guardIntentReceipt(receiptId: CanonicalId<"command_receipt">, scope: string, input: Replay, subjectId: CanonicalId, result: unknown, at: string, version: number, allowed: AcquisitionIntentStatus[]) {
    const states = allowed.map(() => "?").join(",");
    return this.db.prepare(`INSERT OR IGNORE INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_intents WHERE id=? AND version=? AND status IN (${states}))`)
      .bind(receiptId,scope,input.idempotencyKeyHash,input.requestFingerprint,subjectId,JSON.stringify(result),at,subjectId,version,...allowed);
  }

  private guardLeadArchiveReceipt(receiptId: CanonicalId<"command_receipt">, input: Replay, leadId: CanonicalId<"acquisition_lead">, result: unknown, at: string, version: number, authorizedCenterId?: CanonicalId<"center">) {
    return this.db.prepare(`INSERT OR IGNORE INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      SELECT ?,'acquisition.lead.archived',?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM acquisition_leads WHERE id=? AND status='ACTIVE' AND version=?
        AND NOT EXISTS(SELECT 1 FROM acquisition_intents WHERE lead_id=? AND status<>'CLOSED')
        AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM acquisition_intents WHERE lead_id=? AND (json_extract(provenance_json,'$.centerId') IS NULL OR json_extract(provenance_json,'$.centerId')<>?)))
      )`).bind(receiptId,input.idempotencyKeyHash,input.requestFingerprint,leadId,JSON.stringify(result),at,leadId,version,leadId,authorizedCenterId ?? null,leadId,authorizedCenterId ?? null);
  }

  private conditionalAuditForReceipt(event: ReturnType<typeof createAuditEvent>, table: "acquisition_intents" | "acquisition_leads", id: CanonicalId, version: number, status: string, receiptId: CanonicalId<"command_receipt">) {
    return this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM command_receipts WHERE id=?)
      AND EXISTS(SELECT 1 FROM ${table} WHERE id=? AND version=? AND status=?)`)
      .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,receiptId,id,version,status);
  }

  private async replay<T>(scope: string, input: Replay): Promise<T | null> {
    const row = await this.db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
      .bind(scope, input.idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>();
    if (!row) return null;
    if (row.request_fingerprint !== input.requestFingerprint) replayConflict();
    return JSON.parse(row.result_json) as T;
  }

  private async requiredReplay<T>(scope: string, input: Replay): Promise<T> {
    const result = await this.replay<T>(scope, input);
    if (!result) throw new Error("Acquisition command receipt missing after commit");
    return result;
  }

  private async requireActiveCenter(centerId: CanonicalId<"center">): Promise<void> {
    const row = await this.db.prepare("SELECT 1 present FROM centers WHERE id=? AND status='active'").bind(centerId).first<{present:number}>();
    if (!row) invalid("Manual acquisition Center must be active");
  }

  private async intentRow(intentId: CanonicalId<"acquisition_intent">): Promise<IntentRow | null> {
    return this.db.prepare(`${INTENT_SELECT} WHERE i.id=?`).bind(intentId).first<IntentRow>();
  }

  private async leadRow(leadId: CanonicalId<"acquisition_lead">): Promise<LeadRow | null> {
    return this.db.prepare(`SELECT id,normalized_contact_value,status,archived_at,archive_reason,created_at,updated_at,version FROM acquisition_leads WHERE id=?`)
      .bind(leadId).first<LeadRow>();
  }

  private async resolveFailedIntentMutation(intentId: CanonicalId<"acquisition_intent">, input: Replay & { expectedVersion: number }, scope: string, allowed: AcquisitionIntentStatus[]) {
    const replay = await this.replay<Record<string, unknown>>(scope, input);
    if (replay) return replay;
    const current = await this.intentRow(intentId);
    if (!current) intentNotFound();
    if (current.version !== input.expectedVersion) stale();
    if (!allowed.includes(current.status)) invalidTransition();
    stale();
  }

  private async resolveFailedLeadMutation(leadId: CanonicalId<"acquisition_lead">, input: Replay & { expectedVersion: number }, scope: string) {
    const replay = await this.replay<Record<string, unknown>>(scope, input);
    if (replay) return replay;
    const current = await this.leadRow(leadId);
    if (!current) leadNotFound();
    const active = await this.db.prepare("SELECT count(*) total FROM acquisition_intents WHERE lead_id=? AND status<>'CLOSED'")
      .bind(leadId).first<{ total: number }>();
    if (Number(active?.total ?? 0) > 0) archiveBlocked();
    if (current.version !== input.expectedVersion) stale();
    invalidTransition();
  }
}

const INTENT_SELECT = `SELECT i.id,i.lead_id,l.normalized_contact_value,i.source_brand,i.source_surface,i.intent_kind,i.child_age,
  i.provenance_json,i.status,i.verification_method,i.contacted_at,i.verified_at,i.closed_at,i.close_reason,i.created_at,i.updated_at,i.version
  FROM acquisition_intents i JOIN acquisition_leads l ON l.id=i.lead_id`;

function intentProjection(row: IntentRow) {
  const parsedProvenance = JSON.parse(row.provenance_json) as AcquisitionProvenance;
  return {
    id: parseCanonicalId<"acquisition_intent">(row.id),
    leadId: parseCanonicalId<"acquisition_lead">(row.lead_id),
    centerId: centerIdFromParsedProvenance(parsedProvenance),
    phone: row.normalized_contact_value,
    sourceBrand: row.source_brand,
    sourceSurface: row.source_surface,
    intentKind: row.intent_kind,
    childAge: row.child_age,
    provenance: parsedProvenance,
    status: row.status,
    verificationMethod: row.verification_method,
    contactedAt: row.contacted_at,
    verifiedAt: row.verified_at,
    closedAt: row.closed_at,
    closeReason: row.close_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

function centerIdFromProvenance(raw: string): CanonicalId<"center"> | null {
  return centerIdFromParsedProvenance(JSON.parse(raw) as AcquisitionProvenance);
}

function centerIdFromParsedProvenance(value: AcquisitionProvenance): CanonicalId<"center"> | null {
  const raw = (value as Record<string, unknown>).centerId;
  if (raw === undefined) return null;
  if (typeof raw !== "string") invalid("Acquisition Center provenance is invalid");
  return parseCanonicalId<"center">(raw);
}

function validateReplay(input: Replay): void {
  if (!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) {
    throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message: "Acquisition replay evidence is invalid", category: "validation", httpStatus: 400 });
  }
}

function boundedReason(value: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 240) {
    throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message: "Acquisition reason is invalid", category: "validation", httpStatus: 400 });
  }
  return value.trim();
}

function changes(result: D1Result | undefined): number {
  return Number((result as D1Result & { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0);
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message, category: "validation", httpStatus: 400 });
}
function replayConflict(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionReplayConflict, message: "Idempotency key was reused with different acquisition input", category: "conflict", httpStatus: 409 });
}
function intentNotFound(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionIntentNotFound, message: "Acquisition Intent was not found", category: "not_found", httpStatus: 404 });
}
function leadNotFound(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionLeadNotFound, message: "Acquisition Lead was not found", category: "not_found", httpStatus: 404 });
}
function invalidTransition(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidTransition, message: "Acquisition lifecycle transition is not allowed", category: "conflict", httpStatus: 409 });
}
function stale(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionStaleVersion, message: "Acquisition state changed before this command", category: "conflict", httpStatus: 409 });
}
function archiveBlocked(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionArchiveBlocked, message: "Acquisition Lead still has active intents", category: "conflict", httpStatus: 409 });
}