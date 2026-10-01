import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handleRequest } from "../src/app/create-app";
import { createRequestContext } from "../src/app/request-context";
import { AcquisitionLeadService } from "../src/modules/acquisition/application/acquisition-lead-service";
import { PancakeConversationService } from "../src/modules/acquisition/application/pancake-conversation-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const TOKEN = "pancake-webhook-token-v1-" + "x".repeat(32);

type InboundData = { outcome: string; providerPageId: string; externalIdentityId: string; leadId: string; intentId: string; conversationId: string; };
type AckData = { outcome: string; providerPageId?: string; eventType?: string };
type ErrorEnvelope = { error?: { code?: string; message?: string } };

describe("PLT-LEAD Pancake inbound webhook -> Lead", () => {
  it("creates one identity-backed Lead, PANCAKE Intent, Conversation and receipt for authenticated customer INBOX", async () => {
    const page = pageId("facebook");
    await register(page, "FACEBOOK");
    const payload = messaging(page);
    const response = await webhook(payload);
    const body = await data(response);

    expect(response.status).toBe(200);
    expect(body.outcome).toBe("CREATED");
    expect(body.providerPageId).toBe(page);

    const lead = await db.prepare("SELECT contact_type,normalized_contact_value,status FROM acquisition_leads WHERE id=?")
      .bind(body.leadId).first<Record<string, unknown>>();
    expect(lead).toMatchObject({ contact_type: "EXTERNAL_IDENTITY", status: "ACTIVE" });
    expect(lead?.normalized_contact_value).toBe(body.externalIdentityId);

    const intent = await db.prepare("SELECT source_brand,source_surface,intent_kind,status FROM acquisition_intents WHERE id=?")
      .bind(body.intentId).first<Record<string, unknown>>();
    expect(intent).toMatchObject({
      source_brand: "PINO_HOUSE",
      source_surface: "PANCAKE",
      intent_kind: "GENERAL_INQUIRY",
      status: "SUBMITTED",
    });
    expect(await count("acquisition_pancake_webhook_receipts", "provider_message_id", payload.data.message.id)).toBe(1);
    expect(await count("acquisition_pancake_conversations", "provider_conversation_id", payload.data.message.conversation_id)).toBe(1);
  });

  it("replays an exact delivery and rejects reuse of the same message id with changed identity metadata", async () => {
    const page = pageId("zalo");
    await register(page, "ZALO");
    const payload = messaging(page);
    const first = await data(await webhook(payload));
    const replay = await data(await webhook(payload));
    expect(replay).toEqual(first);

    const changed = structuredClone(payload);
    changed.data.message.from.page_customer_id = `different-${crypto.randomUUID()}`;
    const conflict = await webhook(changed);
    expect(conflict.status).toBe(409);
    expect((await json<ErrorEnvelope>(conflict)).error?.code).toBe("ACQUISITION_REPLAY_CONFLICT");
    expect(await count("acquisition_pancake_webhook_receipts", "provider_message_id", payload.data.message.id)).toBe(1);
  });

  it("reuses the same active Lead and PANCAKE Intent across later messages from the same customer", async () => {
    const page = pageId("facebook");
    await register(page, "FACEBOOK");
    const customer = `customer-${crypto.randomUUID()}`;
    const conversation = `conversation-${crypto.randomUUID()}`;
    const first = await data(await webhook(messaging(page, { customer, conversation })));
    const second = await data(await webhook(messaging(page, { customer, conversation })));

    expect(second.outcome).toBe("REUSED");
    expect(second.leadId).toBe(first.leadId);
    expect(second.intentId).toBe(first.intentId);
    expect(second.conversationId).toBe(first.conversationId);
    expect(await count("acquisition_intents", "lead_id", first.leadId)).toBe(1);
  });

  it("acknowledges COMMENT and non-customer messages without creating acquisition state", async () => {
    const page = pageId("facebook");
    await register(page, "FACEBOOK");

    const comment = messaging(page, { type: "COMMENT" });
    const commentResult = await data(await webhook(comment));
    expect(commentResult.outcome).toBe("IGNORED_COMMENT");

    const nonCustomer = messaging(page);
    delete nonCustomer.data.message.from.page_customer_id;
    const nonCustomerResult = await data(await webhook(nonCustomer));
    expect(nonCustomerResult.outcome).toBe("IGNORED_NON_CUSTOMER");

    const pageOriginated = messaging(page);
    pageOriginated.data.message.from.id = "staff-" + crypto.randomUUID();
    const pageOriginatedResult = await data(await webhook(pageOriginated));
    expect(pageOriginatedResult.outcome).toBe("IGNORED_NON_CUSTOMER");

     expect(await count("acquisition_external_identities", "provider_page_id", page)).toBe(0);
    expect(await count("acquisition_pancake_webhook_receipts", "provider_page_id", page)).toBe(0);
  });

  it("treats auto-discovered Channels as unconfigured until a manager manually confirms source attribution", async () => {
    const page = pageId("autodiscovered");
    const now = new Date().toISOString();
    const channelId = createCanonicalId<"acquisition_pancake_channel">();
    await db.prepare(`INSERT INTO acquisition_pancake_channels(
      id,provider_page_id,channel,source_brand,display_name,enabled,discovered_by,created_at,last_seen_at,updated_at,version
    ) VALUES(?,?,?,'PINO_HOUSE',?,1,'PANCAKE_EVENT',?,?,?,1)`)
      .bind(channelId,page,"FACEBOOK","Auto discovered",now,now,now).run();

    const before = await data(await webhook(messaging(page)));
    expect(before).toEqual({ outcome: "UNCONFIGURED_CHANNEL", providerPageId: page });
    expect(await count("acquisition_external_identities", "provider_page_id", page)).toBe(0);

    const promoted = await conversations().registerChannel(context(), {
      ...replay(),
      providerPageId: page,
      channel: "FACEBOOK",
      sourceBrand: "TOPPI",
      displayName: "Toppi Facebook",
      enabled: true,
    });
    expect(promoted).toMatchObject({
      id: channelId,
      providerPageId: page,
      sourceBrand: "TOPPI",
      discoveredBy: "MANUAL",
      version: 2,
    });

    const after = await data(await webhook(messaging(page)));
    const intent = await db.prepare("SELECT source_brand,source_surface FROM acquisition_intents WHERE id=?")
      .bind(after.intentId).first<Record<string, unknown>>();
    expect(intent).toMatchObject({ source_brand: "TOPPI", source_surface: "PANCAKE" });
  });

  it("acknowledges unknown or disabled Channels without creating Lead state", async () => {
    const unknownPage = pageId("unknown");
    const unknown = await data(await webhook(messaging(unknownPage)));
    expect(unknown).toEqual({ outcome: "UNCONFIGURED_CHANNEL", providerPageId: unknownPage });

    const disabledPage = pageId("disabled");
    await register(disabledPage, "FACEBOOK", false);
    const disabled = await data(await webhook(messaging(disabledPage)));
    expect(disabled).toEqual({ outcome: "CHANNEL_DISABLED", providerPageId: disabledPage });

    expect(await count("acquisition_external_identities", "provider_page_id", unknownPage)).toBe(0);
    expect(await count("acquisition_external_identities", "provider_page_id", disabledPage)).toBe(0);
  });

  it("rejects missing/wrong credentials with zero mutation and accepts header or bearer credentials", async () => {
    const page = pageId("auth");
    await register(page, "FACEBOOK");
    const payload = messaging(page);

    expect((await webhook(payload, { auth: "none" })).status).toBe(401);
    expect((await webhook(payload, { auth: "header", token: "wrong-" + "y".repeat(40) })).status).toBe(401);
    expect(await count("acquisition_external_identities", "provider_page_id", page)).toBe(0);

    const header = await webhook(payload, { auth: "header" });
    expect(header.status).toBe(200);

    const bearerPayload = messaging(page);
    expect((await webhook(bearerPayload, { auth: "bearer" })).status).toBe(200);

    const mixedPayload = messaging(page);
    expect((await webhook(mixedPayload, { auth: "mixed-mismatch" })).status).toBe(401);
  });

  it("fails closed on malformed, inconsistent and oversize payloads and ignores unsupported events", async () => {
    const page = pageId("malformed");
    await register(page, "FACEBOOK");

    const disagree = messaging(page);
    disagree.data.conversation.id = `other-${crypto.randomUUID()}`;
    expect((await webhook(disagree)).status).toBe(400);

    const badPage = messaging(page);
    badPage.data.message.page_id = "other-page";
    expect((await webhook(badPage)).status).toBe(400);

    const malformed = await rawWebhook("{");
    expect(malformed.status).toBe(400);

    const huge = await rawWebhook(JSON.stringify({ event_type: "messaging", padding: "x".repeat(140_000) }));
    expect(huge.status).toBe(400);

    const unsupported = await rawWebhook(JSON.stringify({ event_type: "conversation", page_id: page, data: {} }));
    expect(unsupported.status).toBe(200);
    expect((await json<{ data: AckData }>(unsupported)).data).toMatchObject({ outcome: "IGNORED_UNSUPPORTED_EVENT" });

    expect(await count("acquisition_external_identities", "provider_page_id", page)).toBe(0);
  });

  it("keeps existing phone-based public acquisition semantics while projecting identity-backed phone as null", async () => {
    const publicResponse = await handleRequest(new Request("https://core.test/v1/acquisition/intents", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({
        phone: "0901234567",
        sourceBrand: "PINO_HOUSE",
        sourceSurface: "PINO_HOUSE_WEB",
        intentKind: "GENERAL_INQUIRY",
      }),
    }), runtimeEnv());
    expect(publicResponse.status).toBe(201);
    const publicResult = await data(publicResponse);

    const page = pageId("identity");
    await register(page, "ZALO");
    const inbound = await data(await webhook(messaging(page)));

    const intents = await new AcquisitionLeadService(db).listIntents(undefined, 100);
    const phoneIntent = intents.find((item) => item.id === publicResult.intentId);
    const externalIntent = intents.find((item) => item.id === inbound.intentId);
    expect(phoneIntent).toMatchObject({ phone: "0901234567", leadContactType: "PHONE" });
    expect(externalIntent).toMatchObject({ phone: null, leadContactType: "EXTERNAL_IDENTITY", sourceSurface: "PANCAKE" });
  });

  it("registers Channels manually by stable providerPageId and rejects duplicate page ids without a locator column", async () => {
    const page = pageId("manual");
    const service = conversations();
    const first = await service.registerChannel(context(), {
      ...replay(),
      providerPageId: page,
      channel: "FACEBOOK",
      sourceBrand: "TOPPI",
      displayName: "Toppi Facebook",
      enabled: true,
    });
    expect(first).toMatchObject({ providerPageId: page, channel: "FACEBOOK", sourceBrand: "TOPPI", discoveredBy: "MANUAL" });

    await expect(service.registerChannel(context(), {
      ...replay(),
      providerPageId: page,
      channel: "ZALO",
      sourceBrand: "PINO_HOUSE",
      displayName: "Duplicate",
      enabled: true,
    })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });

    const columns = (await db.prepare("PRAGMA table_info(acquisition_pancake_channels)").all<{ name: string }>()).results.map((row) => row.name);
    expect(columns).not.toContain("locator");
    expect(columns).toContain("source_brand");
  });

  it("returns retryable 503 instead of success ACK while another owner holds the active delivery lease", async () => {
    const page = pageId("leased");
    await register(page, "FACEBOOK");
    const payload = messaging(page);
    const at = new Date();
    await db.prepare(`INSERT INTO acquisition_pancake_webhook_claims(
      id,provider_page_id,provider_message_id,provider_conversation_id,provider_customer_id,
      status,lease_token,lease_expires_at,created_at,updated_at,version
    ) VALUES(?,?,?,?,?,'PROCESSING',?,?,?,?,1)`).bind(
      createCanonicalId<"acquisition_pancake_webhook_claim">(at.getTime()),
      page,
      payload.data.message.id,
      payload.data.message.conversation_id,
      payload.data.message.from.page_customer_id!,
      createCanonicalId<"acquisition_pancake_webhook_lease">(at.getTime()),
      new Date(at.getTime()+30_000).toISOString(),
      at.toISOString(),
      at.toISOString(),
    ).run();

    const response = await webhook(payload);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("1");
    expect((await json<{ data: AckData }>(response)).data).toEqual({ outcome: "IN_PROGRESS", providerPageId: page });
    expect(await count("acquisition_external_identities", "provider_page_id", page)).toBe(0);
    expect(await count("acquisition_pancake_webhook_receipts", "provider_message_id", payload.data.message.id)).toBe(0);
  });

  it("serializes concurrent duplicate deliveries and never creates duplicate Lead/Intent/receipt", async () => {
    const page = pageId("concurrent");
    await register(page, "FACEBOOK");
    const payload = messaging(page);

    const [leftResponse, rightResponse] = await Promise.all([webhook(payload), webhook(payload)]);
    const statuses = [leftResponse.status, rightResponse.status];
    expect(statuses.every((status) => status === 200 || status === 503)).toBe(true);
    expect(statuses).toContain(200);
    const successful = leftResponse.status === 200 ? await data(leftResponse) : await data(rightResponse);
    expect(successful.outcome).toBe("CREATED");

    const settled = await data(await webhook(payload));
    expect(settled.outcome).toBe("CREATED");
    expect(await count("acquisition_pancake_webhook_receipts", "provider_message_id", payload.data.message.id)).toBe(1);
    expect(await count("acquisition_leads", "normalized_contact_value", settled.externalIdentityId)).toBe(1);
    expect(await count("acquisition_intents", "lead_id", settled.leadId)).toBe(1);
  });

  it("persists no inbound message text, snippet, attachments, original content or webhook token", async () => {
    const page = pageId("privacy");
    await register(page, "FACEBOOK");
    const sentinel = `NEVER_STORE_${crypto.randomUUID()}`;
    const payload = messaging(page);
    payload.data.message.message = sentinel;
    payload.data.message.original_message = sentinel + "_ORIGINAL";
    payload.data.message.attachments = [{ url: sentinel + "_ATTACHMENT" }];
    payload.data.conversation.snippet = sentinel + "_SNIPPET";
    const response = await webhook(payload);
    expect(response.status).toBe(200);

    for (const value of [sentinel, TOKEN]) {
      const audits = await db.prepare("SELECT count(*) total FROM audit_events WHERE instr(payload_json, ?) > 0")
        .bind(value).first<{ total: number }>();
      expect(Number(audits?.total ?? 0)).toBe(0);
    }
    const receipt = await db.prepare("SELECT * FROM acquisition_pancake_webhook_receipts WHERE provider_page_id=?").bind(page).first<Record<string, unknown>>();
    expect(JSON.stringify(receipt)).not.toContain(sentinel);
    expect(JSON.stringify(receipt)).not.toContain(TOKEN);
    const columns = (await db.prepare("PRAGMA table_info(acquisition_pancake_webhook_receipts)").all<{ name: string }>()).results.map((row) => row.name);
    for (const forbidden of ["message", "snippet", "attachments", "original_message", "rich_message", "token"]) {
      expect(columns).not.toContain(forbidden);
    }
  });
});

function runtimeEnv(): Env {
  return {
    ...env,
    APP_ENV: "development",
    PANCAKE_WEBHOOK_TOKEN_V1: TOKEN,
  } as unknown as Env;
}

async function register(providerPageId: string, channel: string, enabled = true) {
  return conversations().registerChannel(context(), {
    ...replay(),
    providerPageId,
    channel,
    sourceBrand: "PINO_HOUSE",
    displayName: `${channel} ${providerPageId}`,
    enabled,
  });
}
function conversations() { return new PancakeConversationService(db); }
function context() { return createRequestContext("development"); }
function replay() { return { idempotencyKeyHash: hex64(), requestFingerprint: hex64() }; }
function hex64() { return crypto.randomUUID().replaceAll("-", "").repeat(2); }
function pageId(prefix: string) { return `${prefix}-${crypto.randomUUID()}`; }

type MessagePayload = {
  page_id: string;
  event_type: "messaging";
  data: {
    conversation: { id: string; from: { id: string; name: string }; snippet?: string };
    message: {
      id: string;
      conversation_id: string;
      page_id: string;
      type: "INBOX" | "COMMENT";
      from: { id: string; name: string; page_customer_id?: string };
      message?: string;
      original_message?: string;
      attachments?: Array<{ url: string }>;
    };
  };
};

function messaging(page: string, options: { customer?: string; conversation?: string; type?: "INBOX" | "COMMENT" } = {}): MessagePayload {
  const conversation = options.conversation ?? ("conv-" + crypto.randomUUID());
  const senderId = "sender-" + crypto.randomUUID();
  return {
    page_id: page,
    event_type: "messaging",
    data: {
      conversation: { id: conversation, from: { id: senderId, name: "Webhook Customer" } },
      message: {
        id: "msg-" + crypto.randomUUID(),
        conversation_id: conversation,
        page_id: page,
        type: options.type ?? "INBOX",
        from: {
          id: senderId,
          name: "Webhook Customer",
          page_customer_id: options.customer ?? ("customer-" + crypto.randomUUID()),
        },
      },
    },
  };
}

async function webhook(payload: MessagePayload, options: { auth?: "header" | "bearer" | "none" | "mixed-mismatch"; token?: string } = {}) {
  const mode = options.auth ?? "header";
  const token = options.token ?? TOKEN;
  const headers: Record<string, string> = { "content-type": "application/json" };
  const url = "https://core.test/v1/integrations/pancake/webhook";
  if (mode === "header") headers["x-pino-webhook-token"] = token;
  if (mode === "bearer") headers.authorization = `Bearer ${token}`;
  if (mode === "mixed-mismatch") {
    headers["x-pino-webhook-token"] = TOKEN;
    headers.authorization = `Bearer ${"z".repeat(48)}`;
  }
  return handleRequest(new Request(url, { method: "POST", headers, body: JSON.stringify(payload) }), runtimeEnv());
}

async function rawWebhook(body: string) {
  return handleRequest(new Request("https://core.test/v1/integrations/pancake/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-pino-webhook-token": TOKEN },
    body,
  }), runtimeEnv());
}

async function data<T = InboundData>(response: Response): Promise<T> {
  const body = await json<{ data: T }>(response);
  if (!response.ok) throw new Error(`Unexpected HTTP ${response.status}: ${JSON.stringify(body)}`);
  return body.data;
}
async function json<T>(response: Response): Promise<T> { return response.json<T>(); }
async function count(table: string, column: string, value: unknown) {
  const row = await db.prepare(`SELECT count(*) total FROM ${table} WHERE ${column}=?`).bind(value).first<{ total: number }>();
  return Number(row?.total ?? 0);
}
