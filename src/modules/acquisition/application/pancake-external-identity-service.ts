import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { normalizeAcquisitionPhone } from "../domain/acquisition";

export type AcquisitionExternalIdentityId = CanonicalId<"acquisition_external_identity">;
export type AcquisitionExternalMediumKind = "PHONE" | "EMAIL";
export type PancakeConversationProjection = { conversationId: string; webUrl: string | null; firstSeenAt: string; lastSeenAt: string };

export interface ResolvePancakeExternalIdentityInput {
  pageId: string;
  customerId: string;
  channel: string;
  phone?: string | null;
  email?: string | null;
}

export interface PancakeExternalIdentityProjection {
  id: AcquisitionExternalIdentityId;
  provider: "PANCAKE";
  pageId: string;
  customerId: string;
  channel: string;
  media: Array<{ kind: AcquisitionExternalMediumKind; normalizedValue: string; firstSeenAt: string; lastSeenAt: string }>;
  conversations: PancakeConversationProjection[];
  leadId: CanonicalId<"acquisition_lead"> | null;
  createdAt: string;
  lastSeenAt: string;
}

interface ExternalIdentityRow {
  id: string;
  provider: "PANCAKE";
  provider_page_id: string;
  provider_customer_id: string;
  channel: string;
  created_at: string;
  last_seen_at: string;
  lead_id: string | null;
}

interface ExternalConversationRow { provider_conversation_id: string; web_url: string | null; first_seen_at: string; last_seen_at: string; }

interface ExternalMediumRow {
  kind: AcquisitionExternalMediumKind;
  normalized_value: string;
  first_seen_at: string;
  last_seen_at: string;
}

export class PancakeExternalIdentityService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async resolve(input: ResolvePancakeExternalIdentityInput): Promise<PancakeExternalIdentityProjection> {
    const pageId = boundedProviderId(input.pageId, "pageId");
    const customerId = boundedProviderId(input.customerId, "customerId");
    const channel = normalizedChannel(input.channel);
    const phone = optionalPhone(input.phone);
    const email = optionalEmail(input.email);
    const at = this.clock().toISOString();
    const identityCandidateId = createCanonicalId<"acquisition_external_identity">(Date.parse(at));
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`INSERT OR IGNORE INTO acquisition_external_identities(id,provider,provider_page_id,provider_customer_id,channel,created_at,last_seen_at)
        VALUES(?,'PANCAKE',?,?,?,?,?)`).bind(identityCandidateId, pageId, customerId, channel, at, at),
      this.db.prepare(`UPDATE acquisition_external_identities SET last_seen_at=?
        WHERE provider='PANCAKE' AND provider_page_id=? AND provider_customer_id=? AND channel=?`).bind(at, pageId, customerId, channel),
    ];
    for (const medium of mediaInputs(phone, email)) {
      const mediaId = createCanonicalId<"acquisition_external_identity_medium">(Date.parse(at));
      statements.push(
        this.db.prepare(`INSERT OR IGNORE INTO acquisition_external_identity_media(id,external_identity_id,kind,normalized_value,first_seen_at,last_seen_at)
          SELECT ?,id,?,?,?,? FROM acquisition_external_identities
          WHERE provider='PANCAKE' AND provider_page_id=? AND provider_customer_id=? AND channel=?`)
          .bind(mediaId, medium.kind, medium.normalizedValue, at, at, pageId, customerId, channel),
        this.db.prepare(`UPDATE acquisition_external_identity_media SET last_seen_at=?
          WHERE external_identity_id=(SELECT id FROM acquisition_external_identities WHERE provider='PANCAKE' AND provider_page_id=? AND provider_customer_id=? AND channel=?)
          AND kind=? AND normalized_value=?`).bind(at, pageId, customerId, channel, medium.kind, medium.normalizedValue),
      );
    }
    await new D1AtomicWriter(this.db).commit(statements);
    return this.getByKey(pageId, customerId, channel);
  }

  async get(identityId: AcquisitionExternalIdentityId): Promise<PancakeExternalIdentityProjection> {
    const row = await this.db.prepare(`${IDENTITY_SELECT} WHERE e.id=?`).bind(identityId).first<ExternalIdentityRow>();
    if (!row) externalIdentityNotFound();
    return this.project(row);
  }

  async findByContactMedium(kind: AcquisitionExternalMediumKind, value: string, limit = 20): Promise<PancakeExternalIdentityProjection[]> {
    const normalized = kind === "PHONE" ? normalizeAcquisitionPhone(value) : normalizeEmail(value);
    const bounded = Math.max(1, Math.min(50, Math.trunc(limit)));
    const rows = (await this.db.prepare(`SELECT e.id FROM acquisition_external_identity_media m
      JOIN acquisition_external_identities e ON e.id=m.external_identity_id
      WHERE m.kind=? AND m.normalized_value=? ORDER BY m.last_seen_at DESC,e.created_at DESC LIMIT ?`)
      .bind(kind, normalized, bounded).all<{ id: string }>()).results;
    return Promise.all(rows.map((row) => this.get(parseCanonicalId<"acquisition_external_identity">(row.id))));
  }

  async bindConversation(context: RequestContext, identityId: AcquisitionExternalIdentityId, input: { conversationId: string; webUrl?: string | null }): Promise<PancakeExternalIdentityProjection> {
    const conversationId = boundedProviderConversationId(input.conversationId);
    const webUrl = optionalPancakeWebUrl(input.webUrl);
    const identity = await this.db.prepare("SELECT id FROM acquisition_external_identities WHERE id=?").bind(identityId).first<{ id: string }>();
    if (!identity) externalIdentityNotFound();
    const prior = await this.db.prepare("SELECT id,web_url FROM acquisition_external_identity_conversations WHERE external_identity_id=? AND provider_conversation_id=?")
      .bind(identityId, conversationId).first<{ id: string; web_url: string | null }>();
    const at = this.clock().toISOString();
    if (!prior) {
      const id = createCanonicalId<"acquisition_external_identity_conversation">(Date.parse(at));
      const audit = createAuditEvent(context, "ACQUISITION_EXTERNAL_CONVERSATION_LINKED", "acquisition_external_identity", identityId, { conversationId, hasWebUrl: webUrl !== null }, undefined, at);
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT OR IGNORE INTO acquisition_external_identity_conversations(id,external_identity_id,provider_conversation_id,web_url,binding_event_id,first_seen_at,last_seen_at) VALUES(?,?,?,?,?,?,?)")
          .bind(id, identityId, conversationId, webUrl, audit.id, at, at),
        this.conditionalConversationAudit(audit, identityId, conversationId),
      ]);
    }
    await this.db.prepare("UPDATE acquisition_external_identity_conversations SET last_seen_at=?,web_url=COALESCE(?,web_url) WHERE external_identity_id=? AND provider_conversation_id=?")
      .bind(at, webUrl, identityId, conversationId).run();
    return this.get(identityId);
  }

  private conditionalConversationAudit(event: ReturnType<typeof createAuditEvent>, identityId: AcquisitionExternalIdentityId, conversationId: string) {
    return this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM acquisition_external_identity_conversations
        WHERE external_identity_id=? AND provider_conversation_id=? AND binding_event_id=?
      )`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,
        event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,identityId,conversationId,event.id);
  }

  async bindLead(context: RequestContext, identityId: AcquisitionExternalIdentityId, leadId: CanonicalId<"acquisition_lead">): Promise<PancakeExternalIdentityProjection> {
    const identity = await this.db.prepare("SELECT id FROM acquisition_external_identities WHERE id=?").bind(identityId).first<{ id: string }>();
    if (!identity) externalIdentityNotFound();
    const lead = await this.db.prepare("SELECT id FROM acquisition_leads WHERE id=?").bind(leadId).first<{ id: string }>();
    if (!lead) leadNotFound();
    const existing = await this.db.prepare("SELECT lead_id FROM acquisition_external_identity_leads WHERE external_identity_id=?")
      .bind(identityId).first<{ lead_id: string }>();
    if (existing && existing.lead_id !== leadId) externalIdentityConflict();
    if (!existing) {
      const at = this.clock().toISOString();
      const audit = createAuditEvent(context, "ACQUISITION_EXTERNAL_IDENTITY_LINKED", "acquisition_external_identity", identityId, { leadId }, undefined, at);
      const statements = [
        this.db.prepare("INSERT OR IGNORE INTO acquisition_external_identity_leads(external_identity_id,lead_id,binding_event_id,bound_at) VALUES(?,?,?,?)")
          .bind(identityId, leadId, audit.id, at),
        this.conditionalBindingAudit(audit, identityId, leadId),
      ];
      await new D1AtomicWriter(this.db).commit(statements);
      const committed = await this.db.prepare("SELECT lead_id FROM acquisition_external_identity_leads WHERE external_identity_id=?")
        .bind(identityId).first<{ lead_id: string }>();
      if (!committed || committed.lead_id !== leadId) externalIdentityConflict();
    }
    return this.get(identityId);
  }

  private conditionalBindingAudit(event: ReturnType<typeof createAuditEvent>, identityId: AcquisitionExternalIdentityId, leadId: CanonicalId<"acquisition_lead">) {
    return this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM acquisition_external_identity_leads
        WHERE external_identity_id=? AND lead_id=? AND binding_event_id=?
      )`).bind(
        event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,
        event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,identityId,leadId,event.id,
      );
  }

  private async getByKey(pageId: string, customerId: string, channel: string): Promise<PancakeExternalIdentityProjection> {
    const row = await this.db.prepare(`${IDENTITY_SELECT}
      WHERE e.provider='PANCAKE' AND e.provider_page_id=? AND e.provider_customer_id=? AND e.channel=?`)
      .bind(pageId, customerId, channel).first<ExternalIdentityRow>();
    if (!row) throw new Error("Pancake external identity was not materialized");
    return this.project(row);
  }

  private async project(row: ExternalIdentityRow): Promise<PancakeExternalIdentityProjection> {
    const media = (await this.db.prepare(`SELECT kind,normalized_value,first_seen_at,last_seen_at
      FROM acquisition_external_identity_media WHERE external_identity_id=? ORDER BY kind,normalized_value`)
      .bind(row.id).all<ExternalMediumRow>()).results;
    const conversations = (await this.db.prepare(`SELECT provider_conversation_id,web_url,first_seen_at,last_seen_at
      FROM acquisition_external_identity_conversations WHERE external_identity_id=? ORDER BY last_seen_at DESC,id`)
      .bind(row.id).all<ExternalConversationRow>()).results;
    return {
      id: parseCanonicalId<"acquisition_external_identity">(row.id),
      provider: row.provider,
      pageId: row.provider_page_id,
      customerId: row.provider_customer_id,
      channel: row.channel,
      media: media.map((item) => ({ kind: item.kind, normalizedValue: item.normalized_value, firstSeenAt: item.first_seen_at, lastSeenAt: item.last_seen_at })),
      conversations: conversations.map((item) => ({ conversationId: item.provider_conversation_id, webUrl: item.web_url, firstSeenAt: item.first_seen_at, lastSeenAt: item.last_seen_at })),
      leadId: row.lead_id ? parseCanonicalId<"acquisition_lead">(row.lead_id) : null,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
    };
  }
}

const IDENTITY_SELECT = `SELECT e.id,e.provider,e.provider_page_id,e.provider_customer_id,e.channel,e.created_at,e.last_seen_at,l.lead_id
  FROM acquisition_external_identities e LEFT JOIN acquisition_external_identity_leads l ON l.external_identity_id=e.id`;

function boundedProviderConversationId(value: string): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized || normalized.length > 200 || [...normalized].some((char) => { const code = char.charCodeAt(0); return code < 32 || code === 127; })) invalid("Pancake conversationId is invalid");
  return normalized;
}
function optionalPancakeWebUrl(value: string | null | undefined): string | null {
  if (value === undefined || value === null || !value.trim()) return null;
  const raw = value.trim();
  if (raw.length > 2048) invalid("Pancake conversation webUrl is invalid");
  let parsed: URL;
  try { parsed = new URL(raw); } catch { invalid("Pancake conversation webUrl is invalid"); }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !(host === "pancake.vn" || host.endsWith(".pancake.vn") || host === "pages.fm" || host.endsWith(".pages.fm"))) invalid("Pancake conversation webUrl is invalid");
  for (const key of parsed.searchParams.keys()) if (["access_token","page_access_token","token","auth","authorization"].includes(key.toLowerCase())) invalid("Pancake conversation webUrl must not contain credentials");
  return parsed.toString();
}

function boundedProviderId(value: string, label: string): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized || normalized.length > 160 || [...normalized].some((char) => { const code = char.charCodeAt(0); return code < 32 || code === 127; })) invalid(`Pancake ${label} is invalid`);
  return normalized;
}

function normalizedChannel(value: string): string {
  const normalized = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!/^[A-Z0-9_:-]{1,40}$/.test(normalized)) invalid("Pancake channel is invalid");
  return normalized;
}

function optionalPhone(value: string | null | undefined): string | null {
  if (value === undefined || value === null || !value.trim()) return null;
  return normalizeAcquisitionPhone(value);
}

function optionalEmail(value: string | null | undefined): string | null {
  if (value === undefined || value === null || !value.trim()) return null;
  return normalizeEmail(value);
}

function normalizeEmail(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (normalized.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) invalid("Pancake email medium is invalid");
  return normalized;
}

function mediaInputs(phone: string | null, email: string | null): Array<{ kind: AcquisitionExternalMediumKind; normalizedValue: string }> {
  return [
    ...(phone ? [{ kind: "PHONE" as const, normalizedValue: phone }] : []),
    ...(email ? [{ kind: "EMAIL" as const, normalizedValue: email }] : []),
  ];
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message, category: "validation", httpStatus: 400 });
}
function externalIdentityNotFound(): never {
  throw new DomainError({ code: ErrorCode.NotFound, message: "Acquisition external identity was not found", category: "not_found", httpStatus: 404 });
}
function externalIdentityConflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Acquisition external identity is already bound to another Lead", category: "conflict", httpStatus: 409 });
}
function leadNotFound(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionLeadNotFound, message: "Acquisition Lead was not found", category: "not_found", httpStatus: 404 });
}
