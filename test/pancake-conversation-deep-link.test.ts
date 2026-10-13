import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AcquisitionLeadService } from "../src/modules/acquisition/application/acquisition-lead-service";
import { PancakeConversationService } from "../src/modules/acquisition/application/pancake-conversation-service";
import { PancakeExternalIdentityService } from "../src/modules/acquisition/application/pancake-external-identity-service";

const db = env.DB;

describe("PLT-LEAD Pancake Channel Registry + Conversation Deep Link", () => {
  it("auto-discovers one Channel and binds one Conversation idempotently", async () => {
    const page = `628595${Date.now()}`;
    const identity = await external().resolve({ providerPageId: page, customerId: `customer-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    const service = conversations();
    const refId = `${page}_27383526351329484`;
    const providerDeepLink = customerLink(page);
    const first = await service.observeConversation(context(), { externalIdentityId: identity.id, providerPageId: page, providerConversationId: refId, providerDeepLink, displayName: "PINO House · Cần Thơ" });
    const second = await service.observeConversation(context(), { externalIdentityId: identity.id, providerPageId: page, providerConversationId: refId, providerDeepLink, displayName: "Ignored retry name" });
    expect(first.state).toBe("BOUND");
    expect(second.state).toBe("BOUND");
    if (first.state !== "BOUND" || second.state !== "BOUND") return;
    expect(second.channel.id).toBe(first.channel.id);
    expect(second.conversation.id).toBe(first.conversation.id);
    expect(second.conversation.refId).toBe(refId);
    expect(second.conversation.providerDeepLink).toBe(providerDeepLink);
    expect(await countWhere("acquisition_pancake_channels", "provider_page_id", page)).toBe(1);
    expect(await countWhere("acquisition_pancake_conversations", "provider_conversation_id", refId)).toBe(1);
    expect(await auditCount("ACQUISITION_PANCAKE_CHANNEL_DISCOVERED", first.channel.id)).toBe(1);
    expect(await auditCount("ACQUISITION_PANCAKE_CONVERSATION_BOUND", first.conversation.id)).toBe(1);
  });

  it("keeps operator display metadata blank when omitted and accepts blank configuration", async () => {
    const page = `blank-${crypto.randomUUID()}`;
    const identity = await external().resolve({ providerPageId: page, customerId: `customer-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    const service = conversations();
    const observed = await service.observeConversation(context(), { externalIdentityId: identity.id, providerPageId: page, providerConversationId: `ref-${crypto.randomUUID()}`, providerDeepLink: customerLink(page) });
    expect(observed.state).toBe("BOUND");
    if (observed.state !== "BOUND") return;
    expect(observed.channel.displayName).toBe("");
    const configured = await service.configureChannel(context(), observed.channel.id, { ...replay(), displayName: "   ", enabled: false, expectedVersion: observed.channel.version });
    expect(configured).toMatchObject({ displayName: "", enabled: false, version: observed.channel.version + 1 });
    await expect(service.configureChannel(context(), observed.channel.id, { ...replay(), displayName: "x".repeat(121), enabled: true, expectedVersion: configured.version })).rejects.toMatchObject({ code: "ACQUISITION_INVALID_INPUT" });
    expect(await db.prepare("SELECT display_name FROM acquisition_pancake_channels WHERE id=?").bind(observed.channel.id).first<{ display_name: string }>()).toMatchObject({ display_name: "" });
  });

  it("rejects rebinding the same channel/refID to another external identity", async () => {
    const page = `page-${crypto.randomUUID()}`;
    const left = await external().resolve({ providerPageId: page, customerId: `left-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    const right = await external().resolve({ providerPageId: page, customerId: `right-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    const refId = `opaque-${crypto.randomUUID()}`;
    const service = conversations();
    await service.observeConversation(context(), { externalIdentityId: left.id, providerPageId: page, providerConversationId: refId, providerDeepLink: customerLink(page) });
    await expect(service.observeConversation(context(), { externalIdentityId: right.id, providerPageId: page, providerConversationId: refId, providerDeepLink: customerLink(page) }))
      .rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
  });

  it("refreshes a validated provider deep link without changing conversation identity", async () => {
    const page = `page-${crypto.randomUUID()}`;
    const identity = await external().resolve({ providerPageId: page, customerId: `customer-${crypto.randomUUID()}`, channel: "ZALO" });
    const service = conversations();
    const refId = `pzl_u_${crypto.randomUUID()}_9154342858154514038`;
    const first = await service.observeConversation(context(), { externalIdentityId: identity.id, providerPageId: page, providerConversationId: refId, providerDeepLink: customerLink(page) });
    const refreshedLink = customerLink("pino.creative");
    const second = await service.observeConversation(context(), { externalIdentityId: identity.id, providerPageId: page, providerConversationId: refId, providerDeepLink: refreshedLink });
    expect(first.state).toBe("BOUND");
    expect(second.state).toBe("BOUND");
    if (first.state !== "BOUND" || second.state !== "BOUND") return;
    expect(second.conversation.id).toBe(first.conversation.id);
    expect(second.conversation.providerDeepLink).toBe(refreshedLink);
  });

  it("fails closed for malformed or untrusted Pancake deep links", async () => {
    const page = `page-${crypto.randomUUID()}`;
    const identity = await external().resolve({ providerPageId: page, customerId: `customer-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    const base = { externalIdentityId: identity.id, providerPageId: page, providerConversationId: `ref-${crypto.randomUUID()}` };
    const bad = [
      "http://pancake.vn/pino.house?customer_id=x",
      "https://evil.example/pino.house?customer_id=x",
      "https://user:pass@pancake.vn/pino.house?customer_id=x",
      "https://pancake.vn/?customer_id=x",
      "https://pancake.vn/pino.house?customer_id=x#fragment",
      "https://pancake.vn/pino.house?customer_id=x&c_id=" + base.providerConversationId,
      "https://pancake.vn/pino.house?customer_id=&customer_id=valid",
      "https://pancake.vn/pino.house?customer_id=valid&c_id=",
      "https://pancake.vn/pino.house?c_id=&c_id=" + base.providerConversationId,
      "https://pancake.vn/pino.house?c_id=wrong-ref",
    ];
    for (const providerDeepLink of bad) {
      await expect(conversations().observeConversation(context(), { ...base, providerDeepLink }))
        .rejects.toMatchObject({ code: "ACQUISITION_INVALID_INPUT" });
    }
  });

  it("treats Facebook and Zalo conversation refs as opaque provider strings", async () => {
    const samples = [
      { page: "628595210334614", link: "https://pancake.vn/628595210334614?customer_id=43a67751-9b06-41ba-b57c-d3f3a2365cfe", channel: "FACEBOOK", refId: "628595210334614_27383526351329484" },
      { page: "pzl_779442070149871789", link: "https://pancake.vn/pzl_779442070149871789?customer_id=a799d36a-31c7-4eb4-b8f6-4434b5ad9e16", channel: "ZALO", refId: "pzl_u_779442070149871789_9154342858154514038" },
    ];
    for (const sample of samples) {
      const identity = await external().resolve({ providerPageId: sample.page, customerId: `opaque-${crypto.randomUUID()}`, channel: sample.channel });
      const result = await conversations().observeConversation(context(), { externalIdentityId: identity.id, providerPageId: sample.page, providerConversationId: sample.refId, providerDeepLink: sample.link });
      expect(result.state).toBe("BOUND");
      if (result.state === "BOUND") expect(result.conversation.refId).toBe(sample.refId);
    }
  });

  it("fails closed if auto-discovery flips OFF after the optimistic read but before the atomic batch", async () => {
    const service = conversations();
    const initial = await service.getSettings();
    if (!initial.autoDiscoverChannels) {
      await service.updateSettings(context(), { ...replay(), autoDiscoverChannels: true, expectedVersion: initial.version });
    }
    const readSettings = service.getSettings.bind(service);
    let offVersion: number | null = null;
    service.getSettings = async () => {
      const observed = await readSettings();
      const off = await service.updateSettings(context(), { ...replay(), autoDiscoverChannels: false, expectedVersion: observed.version });
      offVersion = off.version;
      return observed;
    };

    const page = `race-${crypto.randomUUID()}`;
    const refId = `race-ref-${crypto.randomUUID()}`;
    const identity = await external().resolve({ providerPageId: page, customerId: `customer-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    const result = await service.observeConversation(context(), {
      externalIdentityId: identity.id,
      providerPageId: page,
      providerConversationId: refId,
      providerDeepLink: customerLink(page),
    });

    expect(result).toEqual({ state: "UNCONFIGURED_CHANNEL", providerPageId: page, channel: "FACEBOOK" });
    expect(await countWhere("acquisition_pancake_channels", "provider_page_id", page)).toBe(0);
    expect(await countWhere("acquisition_pancake_conversations", "provider_conversation_id", refId)).toBe(0);
    expect(offVersion).not.toBeNull();
    service.getSettings = readSettings;
    await service.updateSettings(context(), { ...replay(), autoDiscoverChannels: true, expectedVersion: offVersion! });
  });

  it("does not materialize an unknown Channel while auto-discovery is disabled", async () => {
    const service = conversations();
    const settings = await service.getSettings();
    const offReplay = replay();
    const off = await service.updateSettings(context(), { ...offReplay, autoDiscoverChannels: false, expectedVersion: settings.version });
    expect(await service.updateSettings(context(), { ...offReplay, autoDiscoverChannels: false, expectedVersion: settings.version })).toEqual(off);
    const page = `disabled-${crypto.randomUUID()}`;
    const identity = await external().resolve({ providerPageId: page, customerId: `customer-${crypto.randomUUID()}`, channel: "ZALO" });
    const disabledRef = `ref-${crypto.randomUUID()}`;
    const result = await service.observeConversation(context(), { externalIdentityId: identity.id, providerPageId: page, providerConversationId: disabledRef, providerDeepLink: customerLink("pzl_779442070149871789") });
    expect(result).toEqual({ state: "UNCONFIGURED_CHANNEL", providerPageId: page, channel: "ZALO" });
    expect(await countWhere("acquisition_pancake_channels", "provider_page_id", page)).toBe(0);
    await service.updateSettings(context(), { ...replay(), autoDiscoverChannels: true, expectedVersion: off.version });
  });

  it("projects bound conversations to a Lead and channel configuration controls usability with audit", async () => {
    const page = `page-${crypto.randomUUID()}`;
    const identity = await external().resolve({ providerPageId: page, customerId: `customer-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    const leadId = await createLead();
    await external().bindLead(context(), identity.id, leadId);
    const service = conversations();
    const observedRef = `ref-${crypto.randomUUID()}`;
    const observed = await service.observeConversation(context(), { externalIdentityId: identity.id, providerPageId: page, providerConversationId: observedRef, providerDeepLink: customerLink(page), displayName: "PINO Facebook" });
    expect(observed.state).toBe("BOUND");
    if (observed.state !== "BOUND") return;
    expect((await service.listForLead(leadId))[0]).toMatchObject({ channelDisplayName: "PINO Facebook", usable: true });
    const configureReplay = replay();
    const configured = await service.configureChannel(context(), observed.channel.id, { ...configureReplay, displayName: "PINO House Facebook", enabled: false, expectedVersion: observed.channel.version });
    expect(await service.configureChannel(context(), observed.channel.id, { ...configureReplay, displayName: "PINO House Facebook", enabled: false, expectedVersion: observed.channel.version })).toEqual(configured);
    expect(configured).toMatchObject({ displayName: "PINO House Facebook", enabled: false });
    expect((await service.listForLead(leadId))[0]).toMatchObject({ channelDisplayName: "PINO House Facebook", usable: false });
    expect(await auditCount("ACQUISITION_PANCAKE_CHANNEL_CONFIGURED", observed.channel.id)).toBe(1);
  });

  it("stores routing metadata only and introduces no message or school-domain ownership", async () => {
    const columns = (await db.prepare("PRAGMA table_info(acquisition_pancake_conversations)").all<{ name: string }>()).results.map((row) => row.name);
    expect(columns).toEqual(expect.arrayContaining(["provider_conversation_id", "provider_deep_link", "external_identity_id"]));
    for (const forbidden of ["message", "message_body", "snippet", "parent_user_id", "student_profile_id"]) expect(columns).not.toContain(forbidden);
    const fks = (await db.prepare("PRAGMA foreign_key_list(acquisition_pancake_conversations)").all<{ table: string }>()).results.map((row) => row.table);
    expect(new Set(fks)).toEqual(new Set(["acquisition_pancake_channels", "acquisition_external_identities"]));
  });
});

function external() { return new PancakeExternalIdentityService(db); }
function conversations() { return new PancakeConversationService(db); }
function context() { return createRequestContext("development"); }
function customerLink(route: string) { return "https://pancake.vn/" + route + "?customer_id=" + crypto.randomUUID(); }
async function createLead() {
  const result = await new AcquisitionLeadService(db).submit(context(), {
    idempotencyKeyHash: hex64(), requestFingerprint: hex64(), phone: `09${Math.floor(Math.random() * 100_000_000).toString().padStart(8, "0")}`,
    sourceBrand: "PINO_HOUSE", sourceSurface: "PINO_HOUSE_WEB", intentKind: "GENERAL_INQUIRY",
  });
  return result.leadId;
}
function hex64() { return crypto.randomUUID().replaceAll("-", "").repeat(2); }
async function countWhere(table: string, column: string, value: string) {
  const row = await db.prepare(`SELECT count(*) total FROM ${table} WHERE ${column}=?`).bind(value).first<{ total: number }>();
  return Number(row?.total ?? 0);
}
async function auditCount(action: string, subjectId: string) {
  const row = await db.prepare("SELECT count(*) total FROM audit_events WHERE action=? AND subject_id=?").bind(action, subjectId).first<{ total: number }>();
  return Number(row?.total ?? 0);
}

function replay() { return { idempotencyKeyHash: hex64(), requestFingerprint: hex64() }; }
