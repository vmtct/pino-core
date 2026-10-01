import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { AcquisitionLeadService } from "./acquisition-lead-service";
import { PancakeConversationService } from "./pancake-conversation-service";
import { PancakeExternalIdentityService } from "./pancake-external-identity-service";
import type { AcquisitionSourceBrand } from "../domain/acquisition";

export interface PancakeInboundMessageInput {
  providerPageId: string;
  providerMessageId: string;
  providerConversationId: string;
  providerCustomerId: string;
}

export type PancakeInboundResult =
  | { outcome: "UNCONFIGURED_CHANNEL" | "CHANNEL_DISABLED" | "IN_PROGRESS"; providerPageId: string }
  | {
      outcome: "CREATED" | "REUSED";
      providerPageId: string;
      externalIdentityId: CanonicalId<"acquisition_external_identity">;
      leadId: CanonicalId<"acquisition_lead">;
      intentId: CanonicalId<"acquisition_intent">;
      conversationId: CanonicalId<"acquisition_pancake_conversation">;
    };

interface ChannelRow {
  id: string;
  provider_page_id: string;
  channel: string;
  source_brand: AcquisitionSourceBrand;
  enabled: number;
  discovered_by: "MANUAL" | "PANCAKE_EVENT";
}
interface ReceiptRow {
  provider_page_id: string;
  provider_message_id: string;
  provider_conversation_id: string;
  provider_customer_id: string;
  external_identity_id: string;
  lead_id: string;
  intent_id: string;
  conversation_id: string;
  outcome: "CREATED" | "REUSED";
}
interface ClaimRow {
  id: string;
  provider_page_id: string;
  provider_message_id: string;
  provider_conversation_id: string;
  provider_customer_id: string;
  status: "PROCESSING" | "COMPLETED";
  lease_token: string;
  lease_expires_at: string;
  version: number;
}
type ClaimResult =
  | { state: "OWNER"; claimId: CanonicalId<"acquisition_pancake_webhook_claim">; leaseToken: CanonicalId<"acquisition_pancake_webhook_lease"> }
  | { state: "IN_PROGRESS" }
  | { state: "COMPLETED"; result: PancakeInboundResult };

export class PancakeInboundWebhookService {
  constructor(
    private readonly db: D1Database,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async process(context: RequestContext, raw: PancakeInboundMessageInput): Promise<PancakeInboundResult> {
    const input = {
      providerPageId: providerId(raw.providerPageId, "providerPageId", 160),
      providerMessageId: providerId(raw.providerMessageId, "providerMessageId", 320),
      providerConversationId: providerId(raw.providerConversationId, "providerConversationId", 320),
      providerCustomerId: providerId(raw.providerCustomerId, "providerCustomerId", 160),
    };
    const prior = await this.receipt(input.providerPageId, input.providerMessageId);
    if (prior) return receiptResult(prior, input);

    const channel = await this.db.prepare(`SELECT id,provider_page_id,channel,source_brand,enabled,discovered_by
      FROM acquisition_pancake_channels WHERE provider_page_id=?`)
      .bind(input.providerPageId).first<ChannelRow>();
    if (!channel || channel.discovered_by !== "MANUAL") {
      return { outcome: "UNCONFIGURED_CHANNEL", providerPageId: input.providerPageId };
    }
    if (channel.enabled !== 1) return { outcome: "CHANNEL_DISABLED", providerPageId: input.providerPageId };

    const claim = await this.acquireClaim(input);
    if (claim.state === "COMPLETED") return claim.result;
    if (claim.state === "IN_PROGRESS") return { outcome: "IN_PROGRESS", providerPageId: input.providerPageId };

    const external = new PancakeExternalIdentityService(this.db, this.clock);
      const identity = await external.resolve({
        providerPageId: input.providerPageId,
        customerId: input.providerCustomerId,
        channel: channel.channel,
      });

      const leadResult = await new AcquisitionLeadService(this.db, this.clock).ensurePancakeInboundLead(context, {
        externalIdentityId: identity.id,
        boundLeadId: identity.leadId,
        sourceBrand: channel.source_brand,
      });
      if (identity.leadId === null) await external.bindLead(context, identity.id, leadResult.leadId);

      const bound = await new PancakeConversationService(this.db, this.clock).observeConversation(context, {
        externalIdentityId: identity.id,
        providerPageId: input.providerPageId,
        providerConversationId: input.providerConversationId,
        providerDeepLink: null,
      });
      if (bound.state !== "BOUND") throw new Error("Configured Pancake channel did not materialize its conversation");

      const outcome: "CREATED" | "REUSED" = leadResult.createdLead || leadResult.createdIntent ? "CREATED" : "REUSED";
      const at = this.clock().toISOString();
      const receiptId = createCanonicalId<"acquisition_pancake_webhook_receipt">(Date.parse(at));
      const audit = createAuditEvent(
        context,
        "ACQUISITION_PANCAKE_WEBHOOK_PROCESSED",
        "acquisition_pancake_webhook_receipt",
        receiptId,
        { outcome, channel: channel.channel, sourceBrand: channel.source_brand },
        { type: "public_anonymous", id: null },
        at,
      );
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT OR IGNORE INTO acquisition_pancake_webhook_receipts(
          id,provider_page_id,provider_message_id,provider_conversation_id,provider_customer_id,
          external_identity_id,lead_id,intent_id,conversation_id,outcome,received_at,completed_at
        ) SELECT ?,?,?,?,?,?,?,?,?,?,?,?
          WHERE EXISTS(
            SELECT 1 FROM acquisition_pancake_webhook_claims
            WHERE id=? AND status='PROCESSING' AND lease_token=?
          )`).bind(
          receiptId,input.providerPageId,input.providerMessageId,input.providerConversationId,input.providerCustomerId,
          identity.id,leadResult.leadId,leadResult.intentId,bound.conversation.id,outcome,at,at,
          claim.claimId,claim.leaseToken,
        ),
        this.db.prepare(`INSERT INTO audit_events(
          id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version
        ) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(
          SELECT 1 FROM acquisition_pancake_webhook_receipts WHERE id=?
        )`).bind(
          audit.id,audit.occurredAt,audit.requestId,audit.actorType,audit.actorId,audit.action,audit.subjectType,audit.subjectId,
          audit.outcome,audit.environment,JSON.stringify(audit.payload),audit.schemaVersion,receiptId,
        ),
        this.db.prepare(`UPDATE acquisition_pancake_webhook_claims
          SET status='COMPLETED',updated_at=?,version=version+1
          WHERE id=? AND status='PROCESSING' AND lease_token=?
          AND EXISTS(
            SELECT 1 FROM acquisition_pancake_webhook_receipts
            WHERE provider_page_id=? AND provider_message_id=?
          )`).bind(at,claim.claimId,claim.leaseToken,input.providerPageId,input.providerMessageId),
      ]);
      const committed = await this.receipt(input.providerPageId, input.providerMessageId);
      if (!committed) throw new Error("Pancake webhook receipt missing after processing");
      return receiptResult(committed, input);
  }

  private async acquireClaim(input: PancakeInboundMessageInput): Promise<ClaimResult> {
    const now = this.clock();
    const at = now.toISOString();
    const leaseExpiresAt = new Date(now.getTime() + 30_000).toISOString();
    const claimId = createCanonicalId<"acquisition_pancake_webhook_claim">(now.getTime());
    const leaseToken = createCanonicalId<"acquisition_pancake_webhook_lease">(now.getTime());
    await this.db.prepare(`INSERT OR IGNORE INTO acquisition_pancake_webhook_claims(
      id,provider_page_id,provider_message_id,provider_conversation_id,provider_customer_id,
      status,lease_token,lease_expires_at,created_at,updated_at,version
    ) VALUES(?,?,?,?,?,'PROCESSING',?,?,?,?,1)`).bind(
      claimId,input.providerPageId,input.providerMessageId,input.providerConversationId,input.providerCustomerId,
      leaseToken,leaseExpiresAt,at,at,
    ).run();

    let claim = await this.claim(input.providerPageId, input.providerMessageId);
    if (!claim) throw new Error("Pancake webhook claim was not materialized");
    validateClaimMetadata(claim, input);
    if (claim.id === claimId) return { state: "OWNER", claimId, leaseToken };
    if (claim.status === "COMPLETED") {
      const receipt = await this.receipt(input.providerPageId, input.providerMessageId);
      if (!receipt) throw new Error("Completed Pancake webhook claim is missing its receipt");
      return { state: "COMPLETED", result: receiptResult(receipt, input) };
    }
    if (Date.parse(claim.lease_expires_at) > now.getTime()) return { state: "IN_PROGRESS" };

    const renewedToken = createCanonicalId<"acquisition_pancake_webhook_lease">(now.getTime());
    const write = await this.db.prepare(`UPDATE acquisition_pancake_webhook_claims
      SET lease_token=?,lease_expires_at=?,updated_at=?,version=version+1
      WHERE id=? AND status='PROCESSING' AND version=? AND lease_expires_at<=?`)
      .bind(renewedToken,leaseExpiresAt,at,claim.id,claim.version,at).run();
    if (Number(write.meta?.changes ?? 0) === 1) {
      return { state: "OWNER", claimId: parseCanonicalId<"acquisition_pancake_webhook_claim">(claim.id), leaseToken: renewedToken };
    }
    claim = await this.claim(input.providerPageId, input.providerMessageId);
    if (!claim) throw new Error("Pancake webhook claim disappeared during renewal");
    validateClaimMetadata(claim, input);
    if (claim.status === "COMPLETED") {
      const receipt = await this.receipt(input.providerPageId, input.providerMessageId);
      if (!receipt) throw new Error("Completed Pancake webhook claim is missing its receipt");
      return { state: "COMPLETED", result: receiptResult(receipt, input) };
    }
    return { state: "IN_PROGRESS" };
  }

  private claim(providerPageId: string, providerMessageId: string) {
    return this.db.prepare(`SELECT id,provider_page_id,provider_message_id,provider_conversation_id,provider_customer_id,
      status,lease_token,lease_expires_at,version
      FROM acquisition_pancake_webhook_claims WHERE provider_page_id=? AND provider_message_id=?`)
      .bind(providerPageId, providerMessageId).first<ClaimRow>();
  }

  private receipt(providerPageId: string, providerMessageId: string) {
    return this.db.prepare(`SELECT provider_page_id,provider_message_id,provider_conversation_id,provider_customer_id,
      external_identity_id,lead_id,intent_id,conversation_id,outcome
      FROM acquisition_pancake_webhook_receipts WHERE provider_page_id=? AND provider_message_id=?`)
      .bind(providerPageId, providerMessageId).first<ReceiptRow>();
  }
}

function validateClaimMetadata(row: ClaimRow, input: PancakeInboundMessageInput): void {
  if (row.provider_conversation_id !== input.providerConversationId || row.provider_customer_id !== input.providerCustomerId) {
    replayConflict();
  }
}

function receiptResult(row: ReceiptRow, input: PancakeInboundMessageInput): PancakeInboundResult {
  if (row.provider_conversation_id !== input.providerConversationId || row.provider_customer_id !== input.providerCustomerId) {
    replayConflict();
  }
  return {
    outcome: row.outcome,
    providerPageId: row.provider_page_id,
    externalIdentityId: parseCanonicalId<"acquisition_external_identity">(row.external_identity_id),
    leadId: parseCanonicalId<"acquisition_lead">(row.lead_id),
    intentId: parseCanonicalId<"acquisition_intent">(row.intent_id),
    conversationId: parseCanonicalId<"acquisition_pancake_conversation">(row.conversation_id),
  };
}

function replayConflict(): never {
  throw new DomainError({
    code: ErrorCode.AcquisitionReplayConflict,
    message: "Pancake message id was reused with different identity or conversation metadata",
    category: "conflict",
    httpStatus: 409,
  });
}

function providerId(value: unknown, label: string, max: number): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized || normalized.length > max || [...normalized].some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  })) {
    throw new DomainError({
      code: ErrorCode.AcquisitionInvalidInput,
      message: `Pancake ${label} is invalid`,
      category: "validation",
      httpStatus: 400,
    });
  }
  return normalized;
}
