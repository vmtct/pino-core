import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { sourceBrand, type AcquisitionSourceBrand } from "../domain/acquisition";

export type PancakeChannelId = CanonicalId<"acquisition_pancake_channel">;
export type PancakeConversationId = CanonicalId<"acquisition_pancake_conversation">;
export type PancakeDiscoverySource = "MANUAL" | "PANCAKE_EVENT";
type Replay = { idempotencyKeyHash: string; requestFingerprint: string };

export interface PancakeSettingsProjection { autoDiscoverChannels: boolean; version: number }
export interface PancakeChannelProjection {
  id: PancakeChannelId; providerPageId: string; channel: string; sourceBrand: AcquisitionSourceBrand; displayName: string; enabled: boolean;
  discoveredBy: PancakeDiscoverySource; createdAt: string; lastSeenAt: string; updatedAt: string; version: number;
}
export interface PancakeConversationProjection {
  id: PancakeConversationId; refId: string; externalIdentityId: CanonicalId<"acquisition_external_identity">; channelId: PancakeChannelId;
  providerPageId: string; channel: string; channelDisplayName: string; channelEnabled: boolean; providerDeepLink: string | null;
  firstSeenAt: string; lastSeenAt: string; usable: boolean;
}
export type ObservePancakeConversationResult =
  | { state: "BOUND"; channel: PancakeChannelProjection; conversation: PancakeConversationProjection }
  | { state: "UNCONFIGURED_CHANNEL"; providerPageId: string; channel: string };

interface IdentityRow { id: string; provider_page_id: string; channel: string }
interface ChannelRow {
  id: string; provider_page_id: string; channel: string; source_brand: AcquisitionSourceBrand; display_name: string; enabled: number;
  discovered_by: PancakeDiscoverySource; created_at: string; last_seen_at: string; updated_at: string; version: number;
}
interface ConversationRow {
  id: string; provider_conversation_id: string; external_identity_id: string; channel_id: string;
  provider_page_id: string; channel: string; display_name: string; enabled: number; provider_deep_link: string | null;
  first_seen_at: string; last_seen_at: string;
}

export class PancakeConversationService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async getSettings(): Promise<PancakeSettingsProjection> {
    const row = await this.db.prepare("SELECT auto_discover_channels,version FROM acquisition_pancake_settings WHERE id='DEFAULT'")
      .first<{ auto_discover_channels: number; version: number }>();
    if (!row) throw new Error("Pancake settings were not materialized");
    return { autoDiscoverChannels: row.auto_discover_channels === 1, version: row.version };
  }

  async updateSettings(context: RequestContext, input: Replay & { autoDiscoverChannels: boolean; expectedVersion: number }): Promise<PancakeSettingsProjection> {
    validateReplay(input);
    if (typeof input.autoDiscoverChannels !== "boolean" || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) invalid("Pancake settings command is invalid");
    const scope = "acquisition.pancake.settings.update";
    const prior = await replay<PancakeSettingsProjection>(this.db, scope, input);
    if (prior) return prior;
    const at = this.clock().toISOString();
    const result = { autoDiscoverChannels: input.autoDiscoverChannels, version: input.expectedVersion + 1 };
    const receiptId = createCanonicalId<"command_receipt">(Date.parse(at));
    const event = createAuditEvent(context, "ACQUISITION_PANCAKE_SETTINGS_UPDATED", "acquisition_pancake_settings", null, { autoDiscoverChannels: input.autoDiscoverChannels }, undefined, at);
    const writes = await new D1AtomicWriter(this.db).commit([
      guardedReceipt(this.db, receiptId, scope, input, result, at, "EXISTS(SELECT 1 FROM acquisition_pancake_settings WHERE id='DEFAULT' AND version=?)", [input.expectedVersion]),
      this.db.prepare("UPDATE acquisition_pancake_settings SET auto_discover_channels=?,version=version+1 WHERE id='DEFAULT' AND version=? AND EXISTS(SELECT 1 FROM command_receipts WHERE id=?)")
        .bind(input.autoDiscoverChannels ? 1 : 0, input.expectedVersion, receiptId),
      conditionalAudit(this.db, event, "EXISTS(SELECT 1 FROM command_receipts WHERE id=?) AND EXISTS(SELECT 1 FROM acquisition_pancake_settings WHERE id='DEFAULT' AND version=?)", [receiptId, result.version]),
    ]);
    if (changes(writes[0]) === 0) {
      const raced = await replay<PancakeSettingsProjection>(this.db, scope, input);
      if (raced) return raced;
      stale();
    }
    if (changes(writes[1]) === 0) throw new Error("Pancake settings guarded update failed");
    return result;
  }

  async listChannels(): Promise<PancakeChannelProjection[]> {
    const rows = (await this.db.prepare(`SELECT id,provider_page_id,channel,source_brand,display_name,enabled,discovered_by,created_at,last_seen_at,updated_at,version
      FROM acquisition_pancake_channels ORDER BY enabled DESC,display_name,provider_page_id`).all<ChannelRow>()).results;
    return rows.map(channelProjection);
  }

  async registerChannel(context: RequestContext, input: Replay & {
    providerPageId: string;
    channel: string;
    sourceBrand: AcquisitionSourceBrand;
    displayName: string;
    enabled: boolean;
  }): Promise<PancakeChannelProjection> {
    validateReplay(input);
    const providerPageId = providerId(input.providerPageId, "providerPageId");
    const channel = channelName(input.channel);
    const brand = sourceBrand(input.sourceBrand);
    const displayName = boundedText(input.displayName, "channel displayName", 120);
    if (typeof input.enabled !== "boolean") invalid("Pancake channel enabled flag is invalid");
    const scope = "acquisition.pancake.channel.register";
    const prior = await replay<PancakeChannelProjection>(this.db, scope, input);
    if (prior) return prior;
    const existing = await this.db.prepare(CHANNEL_SELECT + " WHERE provider_page_id=?").bind(providerPageId).first<ChannelRow>();
    if (existing && (existing.discovered_by !== "PANCAKE_EVENT" || existing.channel !== channel)) {
      conflict("Pancake providerPageId is already registered");
    }
    const at = this.clock().toISOString();
    const id = existing ? parseCanonicalId<"acquisition_pancake_channel">(existing.id) : createCanonicalId<"acquisition_pancake_channel">(Date.parse(at));
    const row: ChannelRow = existing
      ? { ...existing, source_brand: brand, display_name: displayName, enabled: input.enabled ? 1 : 0, discovered_by: "MANUAL", updated_at: at, version: existing.version + 1 }
      : {
          id, provider_page_id: providerPageId, channel, source_brand: brand, display_name: displayName,
          enabled: input.enabled ? 1 : 0, discovered_by: "MANUAL", created_at: at, last_seen_at: at, updated_at: at, version: 1,
        };
    const result = channelProjection(row);
    const receiptId = createCanonicalId<"command_receipt">(Date.parse(at));
    const event = createAuditEvent(context, "ACQUISITION_PANCAKE_CHANNEL_REGISTERED", "acquisition_pancake_channel", id,
      { channel, sourceBrand: brand, enabled: input.enabled }, undefined, at);
    const guard = existing
      ? "EXISTS(SELECT 1 FROM acquisition_pancake_channels WHERE id=? AND provider_page_id=? AND channel=? AND discovered_by='PANCAKE_EVENT' AND version=?)"
      : "NOT EXISTS(SELECT 1 FROM acquisition_pancake_channels WHERE provider_page_id=?)";
    const guardParams = existing ? [id, providerPageId, channel, existing.version] : [providerPageId];
    const mutation = existing
      ? this.db.prepare(`UPDATE acquisition_pancake_channels
          SET source_brand=?,display_name=?,enabled=?,discovered_by='MANUAL',updated_at=?,version=version+1
          WHERE id=? AND version=? AND discovered_by='PANCAKE_EVENT'
          AND EXISTS(SELECT 1 FROM command_receipts WHERE id=?)`)
          .bind(brand,displayName,input.enabled ? 1 : 0,at,id,existing.version,receiptId)
      : this.db.prepare(`INSERT INTO acquisition_pancake_channels(
          id,provider_page_id,channel,source_brand,display_name,enabled,discovered_by,created_at,last_seen_at,updated_at,version
        ) SELECT ?,?,?,?,?,?,'MANUAL',?,?,?,1 WHERE EXISTS(SELECT 1 FROM command_receipts WHERE id=?)`)
          .bind(id,providerPageId,channel,brand,displayName,input.enabled ? 1 : 0,at,at,at,receiptId);
    const writes = await new D1AtomicWriter(this.db).commit([
      guardedReceipt(this.db, receiptId, scope, input, result, at, guard, guardParams),
      mutation,
      conditionalAudit(this.db, event, "EXISTS(SELECT 1 FROM command_receipts WHERE id=?) AND EXISTS(SELECT 1 FROM acquisition_pancake_channels WHERE id=? AND discovered_by='MANUAL')", [receiptId,id]),
    ]);
    if (changes(writes[0]) === 0) {
      const raced = await replay<PancakeChannelProjection>(this.db, scope, input);
      if (raced) return raced;
      conflict("Pancake providerPageId is already registered");
    }
    if (changes(writes[1]) === 0) throw new Error("Pancake channel guarded registration failed");
    return result;
  }

  async configureChannel(context: RequestContext, channelId: PancakeChannelId, input: Replay & { displayName: string; enabled: boolean; expectedVersion: number }): Promise<PancakeChannelProjection> {
    validateReplay(input);
    const displayName = boundedText(input.displayName, "channel displayName", 120);
    if (typeof input.enabled !== "boolean" || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) invalid("Pancake channel command is invalid");
    const scope = "acquisition.pancake.channel.configure";
    const prior = await replay<PancakeChannelProjection>(this.db, scope, input);
    if (prior) return prior;
    const current = await this.db.prepare(CHANNEL_SELECT + " WHERE id=?").bind(channelId).first<ChannelRow>();
    if (!current) channelNotFound();
    if (current.version !== input.expectedVersion) stale();
    const at = this.clock().toISOString();
    const result = channelProjection({ ...current, display_name: displayName, enabled: input.enabled ? 1 : 0, updated_at: at, version: current.version + 1 });
    const receiptId = createCanonicalId<"command_receipt">(Date.parse(at));
    const event = createAuditEvent(context, "ACQUISITION_PANCAKE_CHANNEL_CONFIGURED", "acquisition_pancake_channel", channelId, { displayName, enabled: input.enabled }, undefined, at);
    const writes = await new D1AtomicWriter(this.db).commit([
      guardedReceipt(this.db, receiptId, scope, input, result, at, "EXISTS(SELECT 1 FROM acquisition_pancake_channels WHERE id=? AND version=?)", [channelId, input.expectedVersion]),
      this.db.prepare("UPDATE acquisition_pancake_channels SET display_name=?,enabled=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM command_receipts WHERE id=?)")
        .bind(displayName, input.enabled ? 1 : 0, at, channelId, input.expectedVersion, receiptId),
      conditionalAudit(this.db, event, "EXISTS(SELECT 1 FROM command_receipts WHERE id=?) AND EXISTS(SELECT 1 FROM acquisition_pancake_channels WHERE id=? AND version=?)", [receiptId, channelId, result.version]),
    ]);
    if (changes(writes[0]) === 0) {
      const raced = await replay<PancakeChannelProjection>(this.db, scope, input);
      if (raced) return raced;
      const exists = await this.db.prepare("SELECT version FROM acquisition_pancake_channels WHERE id=?").bind(channelId).first<{ version: number }>();
      if (!exists) channelNotFound();
      stale();
    }
    if (changes(writes[1]) === 0) throw new Error("Pancake channel guarded update failed");
    return result;
  }

  async observeConversation(context: RequestContext, input: {
    externalIdentityId: CanonicalId<"acquisition_external_identity">;
    providerPageId: string; providerConversationId: string; providerDeepLink?: string | null; displayName?: string | null;
  }): Promise<ObservePancakeConversationResult> {
    const providerPageId = providerId(input.providerPageId, "providerPageId");
    const refId = boundedText(input.providerConversationId, "conversation refID", 320);
    const deepLink = pancakeDeepLink(input.providerDeepLink, refId);
    const identity = await this.db.prepare("SELECT id,provider_page_id,channel FROM acquisition_external_identities WHERE id=? AND provider='PANCAKE'")
      .bind(input.externalIdentityId).first<IdentityRow>();
    if (!identity) identityNotFound();
    if (identity.provider_page_id !== providerPageId) invalid("Pancake providerPageId does not match external identity");
    const existingChannel = await this.db.prepare(CHANNEL_SELECT + " WHERE provider_page_id=?").bind(providerPageId).first<ChannelRow>();
    if (existingChannel && existingChannel.channel !== identity.channel) conflict("Pancake channel disagrees with external identity");
    if (!existingChannel && !(await this.getSettings()).autoDiscoverChannels) {
      return { state: "UNCONFIGURED_CHANNEL", providerPageId, channel: identity.channel };
    }

    const at = this.clock().toISOString();
    const channelCandidate = createCanonicalId<"acquisition_pancake_channel">(Date.parse(at));
    const conversationCandidate = createCanonicalId<"acquisition_pancake_conversation">(Date.parse(at));
    const displayName = optionalText(input.displayName, 120) ?? identity.channel;
    const channelAudit = createAuditEvent(context, "ACQUISITION_PANCAKE_CHANNEL_DISCOVERED", "acquisition_pancake_channel", channelCandidate, { channel: identity.channel }, undefined, at);
    const conversationAudit = createAuditEvent(context, "ACQUISITION_PANCAKE_CONVERSATION_BOUND", "acquisition_pancake_conversation", conversationCandidate, { externalIdentityId: input.externalIdentityId }, undefined, at);

    const statements: D1PreparedStatement[] = [];
    if (!existingChannel) {
      statements.push(
        this.db.prepare(`INSERT OR IGNORE INTO acquisition_pancake_channels
          (id,provider_page_id,channel,source_brand,display_name,enabled,discovered_by,created_at,last_seen_at,updated_at,version)
          SELECT ?,?,?, 'PINO_HOUSE', ?,1,'PANCAKE_EVENT',?,?,?,1
          WHERE EXISTS(
            SELECT 1 FROM acquisition_pancake_settings
            WHERE id='DEFAULT' AND auto_discover_channels=1
          )`).bind(channelCandidate, providerPageId, identity.channel, displayName, at, at, at),
        conditionalAudit(this.db, channelAudit, "EXISTS(SELECT 1 FROM acquisition_pancake_channels WHERE id=?)", [channelCandidate]),
      );
    }
    statements.push(
      this.db.prepare("UPDATE acquisition_pancake_channels SET last_seen_at=? WHERE provider_page_id=?").bind(at, providerPageId),
      this.db.prepare(`INSERT OR IGNORE INTO acquisition_pancake_conversations
        (id,channel_id,external_identity_id,provider_conversation_id,provider_deep_link,first_seen_at,last_seen_at,updated_at)
        SELECT ?,id,?,?,?,?,?,? FROM acquisition_pancake_channels WHERE provider_page_id=? AND channel=?`)
        .bind(conversationCandidate, input.externalIdentityId, refId, deepLink, at, at, at, providerPageId, identity.channel),
      this.db.prepare(`UPDATE acquisition_pancake_conversations SET provider_deep_link=COALESCE(?,provider_deep_link),last_seen_at=?,updated_at=?
        WHERE channel_id=(SELECT id FROM acquisition_pancake_channels WHERE provider_page_id=?) AND provider_conversation_id=? AND external_identity_id=?`)
        .bind(deepLink, at, at, providerPageId, refId, input.externalIdentityId),
      conditionalAudit(this.db, conversationAudit, "EXISTS(SELECT 1 FROM acquisition_pancake_conversations WHERE id=?)", [conversationCandidate]),
    );
    await new D1AtomicWriter(this.db).commit(statements);

    const row = await this.conversationByKey(providerPageId, refId);
    if (!row) {
      const channelAfterCommit = await this.db.prepare("SELECT id FROM acquisition_pancake_channels WHERE provider_page_id=?")
        .bind(providerPageId).first<{ id: string }>();
      if (!existingChannel && !channelAfterCommit) {
        return { state: "UNCONFIGURED_CHANNEL", providerPageId, channel: identity.channel };
      }
      throw new Error("Pancake conversation was not materialized");
    }
    if (row.external_identity_id !== input.externalIdentityId) conflict("Pancake conversation is already bound to another external identity");
    return { state: "BOUND", channel: await this.getChannel(parseCanonicalId<"acquisition_pancake_channel">(row.channel_id)), conversation: conversationProjection(row) };
  }

  async listForLead(leadId: CanonicalId<"acquisition_lead">, limit = 20): Promise<PancakeConversationProjection[]> {
    const bounded = Math.max(1, Math.min(50, Math.trunc(limit)));
    const rows = (await this.db.prepare(`${CONVERSATION_SELECT}
      JOIN acquisition_external_identity_leads l ON l.external_identity_id=c.external_identity_id
      WHERE l.lead_id=? ORDER BY c.last_seen_at DESC,c.id LIMIT ?`).bind(leadId, bounded).all<ConversationRow>()).results;
    return rows.map(conversationProjection);
  }

  private async getChannel(channelId: PancakeChannelId): Promise<PancakeChannelProjection> {
    const row = await this.db.prepare(CHANNEL_SELECT + " WHERE id=?").bind(channelId).first<ChannelRow>();
    if (!row) channelNotFound();
    return channelProjection(row);
  }

  private async conversationByKey(providerPageId: string, refId: string): Promise<ConversationRow | null> {
    return this.db.prepare(`${CONVERSATION_SELECT} WHERE ch.provider_page_id=? AND c.provider_conversation_id=?`).bind(providerPageId, refId).first<ConversationRow>();
  }
}

const CHANNEL_SELECT = `SELECT id,provider_page_id,channel,source_brand,display_name,enabled,discovered_by,created_at,last_seen_at,updated_at,version FROM acquisition_pancake_channels`;
const CONVERSATION_SELECT = `SELECT c.id,c.provider_conversation_id,c.external_identity_id,c.channel_id,c.provider_deep_link,c.first_seen_at,c.last_seen_at,
  ch.provider_page_id,ch.channel,ch.display_name,ch.enabled FROM acquisition_pancake_conversations c JOIN acquisition_pancake_channels ch ON ch.id=c.channel_id`;

function channelProjection(row: ChannelRow): PancakeChannelProjection {
  return { id: parseCanonicalId<"acquisition_pancake_channel">(row.id), providerPageId: row.provider_page_id, channel: row.channel, sourceBrand: row.source_brand, displayName: row.display_name,
    enabled: row.enabled === 1, discoveredBy: row.discovered_by, createdAt: row.created_at, lastSeenAt: row.last_seen_at, updatedAt: row.updated_at, version: row.version };
}
function conversationProjection(row: ConversationRow): PancakeConversationProjection {
  return { id: parseCanonicalId<"acquisition_pancake_conversation">(row.id), refId: row.provider_conversation_id,
    externalIdentityId: parseCanonicalId<"acquisition_external_identity">(row.external_identity_id), channelId: parseCanonicalId<"acquisition_pancake_channel">(row.channel_id),
    providerPageId: row.provider_page_id, channel: row.channel, channelDisplayName: row.display_name, channelEnabled: row.enabled === 1,
    providerDeepLink: row.provider_deep_link, firstSeenAt: row.first_seen_at, lastSeenAt: row.last_seen_at, usable: row.enabled === 1 && row.provider_deep_link !== null };
}
function pancakeDeepLink(value: string | null | undefined, refId: string): string | null {
  if (value === undefined || value === null || !value.trim()) return null;
  const raw = value.trim();
  if (raw.length > 2048) invalid("Pancake conversation link is too long");
  let url: URL;
  try { url = new URL(raw); } catch { invalid("Pancake conversation link is invalid"); }
  if (url.protocol !== "https:" || url.hostname !== "pancake.vn" || url.port || url.username || url.password || url.hash) invalid("Pancake conversation link origin is invalid");
  let routeSegment: string;
  try { routeSegment = decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, "")); } catch { invalid("Pancake conversation link path is invalid"); }
  if (!routeSegment || routeSegment.includes("/") || routeSegment.length > 160) invalid("Pancake conversation route is invalid");
  const customerRefs = url.searchParams.getAll("customer_id");
  const conversationRefs = url.searchParams.getAll("c_id");
  if (customerRefs.length + conversationRefs.length !== 1) invalid("Pancake conversation link must carry exactly one routing reference");
  const routingRef = customerRefs[0] ?? conversationRefs[0];
  if (!routingRef) invalid("Pancake conversation link routing reference is empty");
  if (conversationRefs.length === 1 && conversationRefs[0] !== refId) invalid("Pancake conversation link c_id does not match conversation refID");
  return raw;
}
function providerId(value: string, label: string): string {
  const normalized = boundedText(value, label, 160);
  if ([...normalized].some((char) => { const code = char.charCodeAt(0); return code < 32 || code === 127; })) invalid(`Pancake ${label} is invalid`);
  return normalized;
}
function channelName(value: unknown): string {
  const normalized = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!/^[A-Z0-9_:-]{1,40}$/.test(normalized)) invalid("Pancake channel is invalid");
  return normalized;
}
function boundedText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) invalid(`Pancake ${label} is invalid`);
  return value.trim();
}
function optionalText(value: unknown, max: number): string | null {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return null;
  return boundedText(value, "displayName", max);
}
async function replay<T>(db: D1Database, scope: string, input: Replay): Promise<T | null> {
  const row = await db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
    .bind(scope, input.idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>();
  if (!row) return null;
  if (row.request_fingerprint !== input.requestFingerprint) replayConflict();
  return JSON.parse(row.result_json) as T;
}
function guardedReceipt(db: D1Database, id: CanonicalId<"command_receipt">, scope: string, input: Replay, result: unknown, at: string, condition: string, binds: unknown[]): D1PreparedStatement {
  return db.prepare(`INSERT OR IGNORE INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
    SELECT ?,?,?,?,?,?,? WHERE ${condition}`).bind(id,scope,input.idempotencyKeyHash,input.requestFingerprint,id,JSON.stringify(result),at,...binds);
}
function validateReplay(input: Replay): void {
  if (!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) invalid("Pancake replay evidence is invalid");
}
function conditionalAudit(db: D1Database, event: ReturnType<typeof createAuditEvent>, condition: string, binds: unknown[]): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${condition}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,
      event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...binds);
}
function changes(result: D1Result | undefined): number { return Number((result as D1Result & { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0); }
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message, category: "validation", httpStatus: 400 }); }
function conflict(message: string): never { throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 }); }
function replayConflict(): never { throw new DomainError({ code: ErrorCode.AcquisitionReplayConflict, message: "Idempotency key was reused with different Pancake input", category: "conflict", httpStatus: 409 }); }
function stale(): never { throw new DomainError({ code: ErrorCode.AcquisitionStaleVersion, message: "Pancake configuration changed before this command", category: "conflict", httpStatus: 409 }); }
function identityNotFound(): never { throw new DomainError({ code: ErrorCode.NotFound, message: "Pancake external identity was not found", category: "not_found", httpStatus: 404 }); }
function channelNotFound(): never { throw new DomainError({ code: ErrorCode.NotFound, message: "Pancake channel was not found", category: "not_found", httpStatus: 404 }); }
