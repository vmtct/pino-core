import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { AcquisitionLeadService } from "../src/modules/acquisition/application/acquisition-lead-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
let founderIdentity: AccessPrincipal;
let centerA: ReturnType<typeof createCanonicalId<"center">>;
let centerB: ReturnType<typeof createCanonicalId<"center">>;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "acquisition-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  founderIdentity = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "acquisition-founder", email: bootstrap.normalizedEmail };
  centerA = createCanonicalId<"center">(); centerB = createCanonicalId<"center">(); const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerA,`lead-a-${centerA.slice(-6)}`,"Lead Center A",at,at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerB,`lead-b-${centerB.slice(-6)}`,"Lead Center B",at,at),
  ]);
});

describe("PLT-LEAD public acquisition intake", () => {
  it("shares one normalized Lead across PINO House and Toppi while keeping separate Intents", async () => {
    const mobile = phone();
    const pino = await submit(mobile, "PINO_HOUSE", "PINO_HOUSE_WEB", "OPEN_STUDIO", "pino");
    const toppi = await submit(`+84 ${mobile.slice(1)}`, "TOPPI", "TOPPI_WEB", "PROGRAM_INTEREST", "toppi");

    expect([pino.response.status, toppi.response.status]).toEqual([201, 201]);
    expect(pino.data.leadId).toBe(toppi.data.leadId);
    expect(pino.data.intentId).not.toBe(toppi.data.intentId);
    expect(await count("acquisition_leads", "normalized_contact_value", mobile)).toBe(1);
    expect(await count("acquisition_intents", "lead_id", pino.data.leadId)).toBe(2);
    expect(await total("registrations")).toBe(0);
    expect(await total("student_profiles")).toBe(0);
    expect(await total("toppi_enrollments")).toBe(0);
  });

  it("replays exact submission, rejects changed reuse, and never exposes a public read", async () => {
    const mobile = phone();
    const key = `lead-replay-${crypto.randomUUID()}`;
    const first = await submit(mobile, "PINO_HOUSE", "PINO_HOUSE_WEB", "GENERAL_INQUIRY", key);
    const replay = await submit(mobile, "PINO_HOUSE", "PINO_HOUSE_WEB", "GENERAL_INQUIRY", key);
    const changed = await submit(mobile, "PINO_HOUSE", "PINO_HOUSE_WEB", "OPEN_STUDIO", key);

    expect(first.response.status).toBe(201);
    expect(replay.response.status).toBe(201);
    expect(replay.data).toEqual(first.data);
    expect(changed.response.status).toBe(409);
    expect(changed.error?.code).toBe("ACQUISITION_REPLAY_CONFLICT");
    expect(await count("acquisition_intents", "lead_id", first.data.leadId)).toBe(1);

    const spoofedCenter = await SELF.fetch("https://core.test/v1/acquisition/intents", {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": `spoof-${crypto.randomUUID()}` },
      body: JSON.stringify({ phone: phone(), sourceBrand: "PINO_HOUSE", sourceSurface: "PINO_HOUSE_WEB", intentKind: "GENERAL_INQUIRY", childAge: 8, centerId: centerA }),
    });
    expect(spoofedCenter.status).toBe(400);

    const read = await SELF.fetch("https://core.test/v1/acquisition/intents");
    expect(read.status).toBe(405);
  });

  it("deduplicates the Lead under concurrent submissions for the same phone", async () => {
    const mobile = phone();
    const [left, right] = await Promise.all([
      submit(mobile, "PINO_HOUSE", "PINO_HOUSE_WEB", "OPEN_STUDIO", `left-${crypto.randomUUID()}`),
      submit(mobile, "TOPPI", "TOPPI_WEB", "PROGRAM_INTEREST", `right-${crypto.randomUUID()}`),
    ]);

    expect([left.response.status, right.response.status].sort()).toEqual([201, 201]);
    expect(left.data.leadId).toBe(right.data.leadId);
    expect(await count("acquisition_leads", "normalized_contact_value", mobile)).toBe(1);
    expect(await count("acquisition_intents", "lead_id", left.data.leadId)).toBe(2);
  });

  it("reactivates an archived Lead with append-only archive provenance", async () => {
    const mobile = phone();
    const first = await submit(mobile, "PINO_HOUSE", "PINO_HOUSE_WEB", "GENERAL_INQUIRY", `first-${crypto.randomUUID()}`);
    await bo("POST", `acquisition/intents/${first.data.intentId}/close`, { expectedVersion: 1, reason: "Dormant" });
    await bo("POST", `acquisition/leads/${first.data.leadId}/archive`, { expectedVersion: 1, reason: "Dormant family" });

    const second = await submit(mobile, "TOPPI", "TOPPI_WEB", "PROGRAM_INTEREST", `second-${crypto.randomUUID()}`);
    expect(second.response.status).toBe(201);
    expect(second.data.leadId).toBe(first.data.leadId);
    const lead = await db.prepare("SELECT status,archived_at,archive_reason,version FROM acquisition_leads WHERE id=?").bind(first.data.leadId).first<Record<string, unknown>>();
    expect(lead).toMatchObject({ status: "ACTIVE", archived_at: null, archive_reason: null, version: 3 });
    const archived = await db.prepare("SELECT payload_json FROM audit_events WHERE action='ACQUISITION_LEAD_ARCHIVED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1").bind(first.data.leadId).first<{payload_json:string}>();
    const reactivated = await db.prepare("SELECT payload_json FROM audit_events WHERE action='ACQUISITION_LEAD_REACTIVATED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1").bind(first.data.leadId).first<{payload_json:string}>();
    expect(JSON.parse(archived!.payload_json)).toMatchObject({ status: "ARCHIVED", reason: "Dormant family" });
    expect(JSON.parse(reactivated!.payload_json)).toMatchObject({ status: "ACTIVE", priorArchiveReason: "Dormant family" });
  });

  it("rejects invalid source pairing and keeps raw phone out of audit payload", async () => {
    const mobile = phone();
    const invalid = await submit(mobile, "TOPPI", "PINO_HOUSE_WEB", "OPEN_STUDIO", `bad-${crypto.randomUUID()}`);
    expect(invalid.response.status).toBe(400);
    expect(invalid.error?.code).toBe("ACQUISITION_INVALID_INPUT");

    const accepted = await submit(mobile, "PINO_HOUSE", "PINO_HOUSE_WEB", "OPEN_STUDIO", `audit-${crypto.randomUUID()}`);
    const audit = await db.prepare("SELECT payload_json FROM audit_events WHERE action='ACQUISITION_INTENT_SUBMITTED' AND subject_id=?")
      .bind(accepted.data.intentId).first<{ payload_json: string }>();
    expect(audit?.payload_json).not.toContain(mobile);
  });
});

describe("PLT-SALES F1 BO manual Lead creation", () => {
  it("creates STAFF-source Intents, reuses the normalized Lead, and audits the authenticated user", async () => {
    const mobile = phone();
    const first = await bo("POST", "acquisition/intents", {
      centerId: centerA, phone: "+84 " + mobile.slice(1), sourceBrand: "PINO_HOUSE", intentKind: "GENERAL_INQUIRY", childAge: 9,
    }, "manual-first-" + crypto.randomUUID());
    const second = await bo("POST", "acquisition/intents", {
      centerId: centerA, phone: mobile, sourceBrand: "TOPPI", intentKind: "PROGRAM_INTEREST", childAge: null,
    }, "manual-second-" + crypto.randomUUID());

    expect([first.status, second.status]).toEqual([201, 201]);
    const firstData = data(first);
    const secondData = data(second);
    expect(firstData.leadId).toBe(secondData.leadId);
    expect(firstData.intentId).not.toBe(secondData.intentId);
    expect(await count("acquisition_leads", "normalized_contact_value", mobile)).toBe(1);
    expect(await count("acquisition_intents", "lead_id", String(firstData.leadId))).toBe(2);

    const detail = await bo("GET", "acquisition/intents/" + String(firstData.intentId));
    expect(data(detail)).toMatchObject({
      centerId: centerA, phone: mobile, sourceBrand: "PINO_HOUSE", sourceSurface: "STAFF", intentKind: "GENERAL_INQUIRY", childAge: 9, status: "SUBMITTED",
    });
    const audit = await db.prepare("SELECT actor_type,actor_id,payload_json FROM audit_events WHERE action='ACQUISITION_INTENT_SUBMITTED' AND subject_id=?")
      .bind(firstData.intentId).first<{ actor_type: string; actor_id: string | null; payload_json: string }>();
    expect(audit).toMatchObject({ actor_type: "user", actor_id: founderIdentity.userId });
    expect(audit?.payload_json).not.toContain(mobile);
  });

  it("replays one exact manual create and rejects changed reuse of the idempotency key", async () => {
    const mobile = phone();
    const key = "manual-replay-" + crypto.randomUUID();
    const body = { centerId: centerA, phone: mobile, sourceBrand: "PINO_HOUSE", intentKind: "OPEN_STUDIO", childAge: 8 };
    const first = await bo("POST", "acquisition/intents", body, key);
    const replay = await bo("POST", "acquisition/intents", body, key);
    const changed = await bo("POST", "acquisition/intents", { ...body, intentKind: "GENERAL_INQUIRY" }, key);

    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(data(replay)).toEqual(data(first));
    expect(changed.status).toBe(409);
    expect(error(changed).code).toBe("ACQUISITION_REPLAY_CONFLICT");
    expect(await count("acquisition_intents", "lead_id", String(data(first).leadId))).toBe(1);
  });

  it("reactivates an archived manual Lead and preserves user provenance on the reactivation audit", async () => {
    const mobile = phone();
    const first = await bo("POST", "acquisition/intents", {
      centerId: centerA, phone: mobile, sourceBrand: "PINO_HOUSE", intentKind: "GENERAL_INQUIRY", childAge: null,
    }, "manual-archive-" + crypto.randomUUID());
    const firstData = data(first);
    await bo("POST", "acquisition/intents/" + String(firstData.intentId) + "/close", { expectedVersion: 1, reason: "Synthetic neutralize" });
    await bo("POST", "acquisition/leads/" + String(firstData.leadId) + "/archive", { expectedVersion: 1, reason: "Synthetic neutralize" });

    const second = await bo("POST", "acquisition/intents", {
      centerId: centerA, phone: mobile, sourceBrand: "PINO_HOUSE", intentKind: "PROGRAM_INTEREST", childAge: null,
    }, "manual-reactivate-" + crypto.randomUUID());
    expect(second.status).toBe(201);
    expect(data(second).leadId).toBe(firstData.leadId);
    const audit = await db.prepare("SELECT actor_type,actor_id FROM audit_events WHERE action='ACQUISITION_LEAD_REACTIVATED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1")
      .bind(firstData.leadId).first<{ actor_type: string; actor_id: string | null }>();
    expect(audit).toMatchObject({ actor_type: "user", actor_id: founderIdentity.userId });
  });

  it("rejects unsupported manual provenance, invalid phone, and principals without Lead permission", async () => {
    const unsupported = await bo("POST", "acquisition/intents", {
      centerId: centerA, phone: phone(), sourceBrand: "PINO_HOUSE", sourceSurface: "PINO_HOUSE_WEB", intentKind: "GENERAL_INQUIRY",
    }, "manual-source-" + crypto.randomUUID());
    expect(unsupported.status).toBe(400);
    expect(error(unsupported).code).toBe("ACQUISITION_INVALID_INPUT");

    const invalidPhone = await bo("POST", "acquisition/intents", {
      centerId: centerA, phone: "123", sourceBrand: "PINO_HOUSE", intentKind: "GENERAL_INQUIRY",
    }, "manual-phone-" + crypto.randomUUID());
    expect(invalidPhone.status).toBe(400);
    expect(error(invalidPhone).code).toBe("ACQUISITION_INVALID_INPUT");

    const principal = await unprivilegedPrincipal();
    const denied = await boAs(principal, "POST", "acquisition/intents", {
      centerId: centerA, phone: phone(), sourceBrand: "PINO_HOUSE", intentKind: "GENERAL_INQUIRY",
    }, "manual-denied-" + crypto.randomUUID());
    expect(denied.status).toBe(403);
  });
});

describe("Pancake global configuration access", () => {
  it("allows GLOBAL BO to clear optional Pancake channel display metadata", async () => {
    const channelId = createCanonicalId<"acquisition_pancake_channel">();
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO acquisition_pancake_channels
      (id,provider_page_id,channel,display_name,enabled,discovered_by,created_at,last_seen_at,updated_at,version)
      VALUES(?,?,'FACEBOOK','Configured name',1,'MANUAL',?,?,?,1)`).bind(channelId, `page-${crypto.randomUUID()}`, at, at, at).run();
    const response = await bo("POST", `acquisition/pancake/channels/${channelId}/configure`, { displayName: "   ", enabled: false, expectedVersion: 1 });
    expect(response.status).toBe(200);
    expect(data(response)).toMatchObject({ displayName: "", enabled: false, version: 2 });
    expect(await db.prepare("SELECT display_name FROM acquisition_pancake_channels WHERE id=?").bind(channelId).first<{ display_name: string }>()).toMatchObject({ display_name: "" });
  });
  it("denies mixed CENTER BO and GLOBAL acquisition permission for global configuration", async () => {
    const actor = await mixedScopeManager(centerA);
    expect((await boAs(actor, "GET", "acquisition/pancake/settings")).status).toBe(403);
    expect((await boAs(actor, "GET", "acquisition/pancake/channels")).status).toBe(403);
    expect((await boAs(actor, "POST", "acquisition/pancake/settings", { autoDiscoverChannels: false, expectedVersion: 1 })).status).toBe(403);
  });
  it("denies unprivileged and center-scoped actors before global settings or channel access", async () => {
    const anonymous = await unprivilegedPrincipal();
    const manager = await centerManager(centerA);
    for (const actor of [anonymous, manager]) {
      expect((await boAs(actor, "GET", "acquisition/pancake/settings")).status).toBe(403);
      expect((await boAs(actor, "GET", "acquisition/pancake/channels")).status).toBe(403);
      expect((await boAs(actor, "POST", "acquisition/pancake/settings", { autoDiscoverChannels: false, expectedVersion: 1 })).status).toBe(403);
    }
  });
});
describe("E2E-LEAD-001 Manager Center scope", () => {
  it("allows own-Center manual Lead create/list/detail and denies foreign/Public Lead access", async () => {
    const manager = await centerManager(centerA);
    const own = await boAs(manager, "POST", "acquisition/intents", { centerId: centerA, phone: phone(), sourceBrand: "PINO_HOUSE", intentKind: "GENERAL_INQUIRY", childAge: 8 });
    expect(own.status).toBe(201); const ownData = data(own);
    const ownList = await boAs(manager, "GET", "acquisition/intents", { centerId: centerA });
    expect((ownList.body as {data:Array<{id:string;centerId:string}>}).data).toEqual(expect.arrayContaining([expect.objectContaining({id:ownData.intentId,centerId:centerA})]));
    const authorizedUnion = await boAs(manager, "GET", "acquisition/intents");
    expect((authorizedUnion.body as {data:Array<{id:string;centerId:string|null}>}).data.every((row) => row.centerId === centerA)).toBe(true);
    expect((await boAs(manager, "GET", `acquisition/intents/${String(ownData.intentId)}`)).status).toBe(200);
    expect((await boAs(manager, "POST", "acquisition/intents", { centerId: centerB, phone: phone(), sourceBrand: "PINO_HOUSE", intentKind: "GENERAL_INQUIRY", childAge: null })).status).toBe(403);
    expect((await boAs(manager, "GET", "acquisition/intents", { centerId: centerB })).status).toBe(403);
    const publicIntent = await submit(phone(), "PINO_HOUSE", "PINO_HOUSE_WEB", "GENERAL_INQUIRY", `public-scope-${crypto.randomUUID()}`);
    expect((await boAs(manager, "GET", `acquisition/intents/${publicIntent.data.intentId}`)).status).toBe(403);
    const centers = await boAs(manager, "GET", "acquisition/centers");
    expect((centers.body as {data:Array<{id:string}>}).data.map(x=>x.id)).toEqual([centerA]);
  });

  it("intersects BO Center entitlement with Lead Center grants for implicit queue and Center catalog reads", async () => {
    const split = await splitScopeManager(centerA, centerB);
    expect((await boAs(split, "GET", "acquisition/intents")).status).toBe(403);
    expect((await boAs(split, "GET", "acquisition/centers")).status).toBe(403);
    expect((await boAs(split, "GET", "acquisition/intents", { centerId: centerB })).status).toBe(403);
  });

  it("Founder GLOBAL authority retains all-center and unassigned/public access", async () => {
    const a = await bo("POST", "acquisition/intents", { centerId: centerA, phone: phone(), sourceBrand: "PINO_HOUSE", intentKind: "GENERAL_INQUIRY", childAge: null });
    const b = await bo("POST", "acquisition/intents", { centerId: centerB, phone: phone(), sourceBrand: "TOPPI", intentKind: "PROGRAM_INTEREST", childAge: null });
    expect([a.status,b.status]).toEqual([201,201]);
    const all = await bo("GET", "acquisition/intents"); expect((all.body as {data:Array<unknown>}).data.length).toBeGreaterThanOrEqual(2);
    const centers = await bo("GET", "acquisition/centers"); expect((centers.body as {data:Array<{id:string}>}).data.map(x=>x.id)).toEqual(expect.arrayContaining([centerA,centerB]));
  });
});

describe("PLT-LEAD BO manual follow-up lifecycle", () => {
  it("moves SUBMITTED -> CONTACTED -> CONTACT_VERIFIED -> CLOSED and archives the Lead", async () => {
    const mobile = phone();
    const created = await submit(mobile, "TOPPI", "TOPPI_WEB", "PROGRAM_INTEREST", `bo-${crypto.randomUUID()}`);
    const intentId = created.data.intentId;
    const leadId = created.data.leadId;

    const contacted = await bo("POST", `acquisition/intents/${intentId}/contacted`, { expectedVersion: 1 });
    expect(contacted.status).toBe(200);
    expect(data(contacted)).toMatchObject({ intentId, status: "CONTACTED", version: 2 });

    const verified = await bo("POST", `acquisition/intents/${intentId}/verify-contact`, { expectedVersion: 2 });
    expect(verified.status).toBe(200);
    expect(data(verified)).toMatchObject({ intentId, status: "CONTACT_VERIFIED", version: 3 });

    const detail = await bo("GET", `acquisition/intents/${intentId}`);
    expect(data(detail)).toMatchObject({ phone: mobile, status: "CONTACT_VERIFIED", verificationMethod: "ZALO_MANUAL", version: 3 });

    const close = await bo("POST", `acquisition/intents/${intentId}/close`, { expectedVersion: 3, reason: "Follow-up completed" });
    expect(close.status).toBe(200);
    expect(data(close)).toMatchObject({ status: "CLOSED", version: 4 });

    const archived = await bo("POST", `acquisition/leads/${leadId}/archive`, { expectedVersion: 1, reason: "No active intents" });
    expect(archived.status).toBe(200);
    expect(data(archived)).toMatchObject({ leadId, status: "ARCHIVED", version: 2 });

    const row = await db.prepare("SELECT status,verification_method,contacted_at,verified_at,closed_at FROM acquisition_intents WHERE id=?")
      .bind(intentId).first<Record<string, unknown>>();
    expect(row).toMatchObject({ status: "CLOSED", verification_method: "ZALO_MANUAL" });
    expect(row?.contacted_at).toBeTruthy();
    expect(row?.verified_at).toBeTruthy();
    expect(row?.closed_at).toBeTruthy();
  });

  it("projects bound Pancake conversations on BO Lead intent detail", async () => {
    const created = await submit(phone(), "PINO_HOUSE", "PINO_HOUSE_WEB", "GENERAL_INQUIRY", `pancake-detail-${crypto.randomUUID()}`);
    const page = "628595210334614";
    const externalIdentity = await new (await import("../src/modules/acquisition/application/pancake-external-identity-service")).PancakeExternalIdentityService(db)
      .resolve({ providerPageId: page, customerId: `customer-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    await new (await import("../src/modules/acquisition/application/pancake-external-identity-service")).PancakeExternalIdentityService(db)
      .bindLead(createRequestContext("development"), externalIdentity.id, created.data.leadId as never);
    const link = "https://pancake.vn/pino.house?c_id=628595210334614_27383526351329484";
    await new (await import("../src/modules/acquisition/application/pancake-conversation-service")).PancakeConversationService(db)
      .observeConversation(createRequestContext("development"), { externalIdentityId: externalIdentity.id, providerPageId: page, providerConversationId: "628595210334614_27383526351329484", providerDeepLink: link, displayName: "PINO Facebook" });

    const detail = await bo("GET", `acquisition/intents/${created.data.intentId}`);
    expect(data(detail)).toMatchObject({
      leadId: created.data.leadId,
      pancakeConversations: [expect.objectContaining({ refId: "628595210334614_27383526351329484", providerDeepLink: link, channelDisplayName: "PINO Facebook", usable: true })],
    });
  });

  it("blocks Lead archive while an active Intent exists and rejects stale lifecycle commands", async () => {
    const created = await submit(phone(), "PINO_HOUSE", "PINO_HOUSE_WEB", "OPEN_STUDIO", `guard-${crypto.randomUUID()}`);
    const blocked = await bo("POST", `acquisition/leads/${created.data.leadId}/archive`, { expectedVersion: 1, reason: "Too early" });
    expect(blocked.status).toBe(409);
    expect(error(blocked).code).toBe("ACQUISITION_ARCHIVE_BLOCKED");

    const contacted = await bo("POST", `acquisition/intents/${created.data.intentId}/contacted`, { expectedVersion: 1 });
    expect(contacted.status).toBe(200);
    const stale = await bo("POST", `acquisition/intents/${created.data.intentId}/verify-contact`, { expectedVersion: 1 });
    expect(stale.status).toBe(409);
    expect(error(stale).code).toBe("ACQUISITION_STALE_VERSION");
  });

  it("converges concurrent same-key lifecycle retries to one mutation and one audit", async () => {
    const created = await submit(phone(), "PINO_HOUSE", "PINO_HOUSE_WEB", "OPEN_STUDIO", `same-seed-${crypto.randomUUID()}`);
    const key = `same-command-${crypto.randomUUID()}`;
    const [left, right] = await Promise.all([
      bo("POST", `acquisition/intents/${created.data.intentId}/contacted`, { expectedVersion: 1 }, key),
      bo("POST", `acquisition/intents/${created.data.intentId}/contacted`, { expectedVersion: 1 }, key),
    ]);
    expect([left.status, right.status]).toEqual([200, 200]);
    expect(data(left)).toEqual(data(right));
    expect(await auditCount("ACQUISITION_INTENT_CONTACTED", created.data.intentId)).toBe(1);
  });

  it("lets only one different-key same-version lifecycle command commit", async () => {
    const created = await submit(phone(), "TOPPI", "TOPPI_WEB", "PROGRAM_INTEREST", `race-seed-${crypto.randomUUID()}`);
    const [left, right] = await Promise.all([
      bo("POST", `acquisition/intents/${created.data.intentId}/contacted`, { expectedVersion: 1 }, `left-${crypto.randomUUID()}`),
      bo("POST", `acquisition/intents/${created.data.intentId}/contacted`, { expectedVersion: 1 }, `right-${crypto.randomUUID()}`),
    ]);
    expect([left.status, right.status].sort()).toEqual([200, 409]);
    const loser = left.status === 409 ? left : right;
    expect(error(loser).code).toBe("ACQUISITION_STALE_VERSION");
    expect(await auditCount("ACQUISITION_INTENT_CONTACTED", created.data.intentId)).toBe(1);
  });

  it("atomically rejects Center-scoped Lead archive after cross-Center affinity appears", async () => {
    const mobile = phone();
    const a = await bo("POST", "acquisition/intents", { centerId: centerA, phone: mobile, sourceBrand: "PINO_HOUSE", intentKind: "GENERAL_INQUIRY", childAge: null });
    const ad = data(a) as { leadId: string; intentId: string };
    await bo("POST", `acquisition/intents/${ad.intentId}/close`, { expectedVersion: 1, reason: "Done" });
    const b = await bo("POST", "acquisition/intents", { centerId: centerB, phone: mobile, sourceBrand: "TOPPI", intentKind: "PROGRAM_INTEREST", childAge: null });
    const bd = data(b) as { intentId: string };
    await bo("POST", `acquisition/intents/${bd.intentId}/close`, { expectedVersion: 1, reason: "Done" });

    const service = new AcquisitionLeadService(db);
    await expect(service.archiveLead(createRequestContext("development"), ad.leadId as ReturnType<typeof createCanonicalId<"acquisition_lead">>, {
      expectedVersion: 1, reason: "Center A stale authority", authorizedCenterId: centerA,
      idempotencyKeyHash: "a".repeat(64), requestFingerprint: "b".repeat(64),
    })).rejects.toThrow();
    expect(await db.prepare("SELECT status FROM acquisition_leads WHERE id=?").bind(ad.leadId).first<{status:string}>()).toMatchObject({ status: "ACTIVE" });
  });

  it("converges concurrent same-key Lead archive retries", async () => {
    const created = await submit(phone(), "PINO_HOUSE", "PINO_HOUSE_WEB", "GENERAL_INQUIRY", `archive-seed-${crypto.randomUUID()}`);
    await bo("POST", `acquisition/intents/${created.data.intentId}/close`, { expectedVersion: 1, reason: "Done" });
    const key = `archive-${crypto.randomUUID()}`;
    const [left, right] = await Promise.all([
      bo("POST", `acquisition/leads/${created.data.leadId}/archive`, { expectedVersion: 1, reason: "Done" }, key),
      bo("POST", `acquisition/leads/${created.data.leadId}/archive`, { expectedVersion: 1, reason: "Done" }, key),
    ]);
    expect([left.status, right.status]).toEqual([200, 200]);
    expect(data(left)).toEqual(data(right));
    expect(await auditCount("ACQUISITION_LEAD_ARCHIVED", created.data.leadId)).toBe(1);
  });
});

type PublicResult = {
  response: Response;
  data: { leadId: string; intentId: string; status: string; nextStep: string };
  error?: { code?: string };
};

async function submit(
  mobile: string,
  sourceBrand: "PINO_HOUSE" | "TOPPI",
  sourceSurface: "PINO_HOUSE_WEB" | "TOPPI_WEB",
  intentKind: "OPEN_STUDIO" | "PROGRAM_INTEREST" | "GENERAL_INQUIRY",
  idempotencyKey: string,
): Promise<PublicResult> {
  const response = await SELF.fetch("https://core.test/v1/acquisition/intents", {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({
      phone: mobile, sourceBrand, sourceSurface, intentKind, childAge: 8,
      campaignCode: "f0-test", landingVariant: "canonical",
    }),
  });
  const body = await response.json<{ data?: PublicResult["data"]; error?: PublicResult["error"] }>();
  return { response, data: body.data ?? { leadId: "", intentId: "", status: "", nextStep: "" }, ...(body.error ? { error: body.error } : {}) };
}

async function bo(method: string, path: string, body?: Record<string, unknown>, idempotencyKey?: string) {
  return executeBoAccessAsPrincipal(path.startsWith("acquisition/households")?{...env,STAFF_PASSWORD_PEPPER:"synthetic-household-transport-key-only-for-tests"}:env, {
    method,
    path,
    ...(body === undefined ? {} : { body }),
    ...(method === "POST" ? { idempotencyKey: idempotencyKey ?? `bo-${crypto.randomUUID()}` } : {}),
  }, founderIdentity);
}

async function boAs(principal: AccessPrincipal, method: string, path: string, body?: Record<string, unknown>, idempotencyKey?: string) {
  return executeBoAccessAsPrincipal(path.startsWith("acquisition/households")?{...env,STAFF_PASSWORD_PEPPER:"synthetic-household-transport-key-only-for-tests"}:env, {
    method,
    path,
    ...(body === undefined ? {} : { body }),
    ...(method === "POST" ? { idempotencyKey: idempotencyKey ?? `bo-${crypto.randomUUID()}` } : {}),
  }, principal);
}

async function unprivilegedPrincipal(): Promise<AccessPrincipal> {
  const userId = createCanonicalId<"access_user">();
  const at = new Date().toISOString();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId, at, at).run();
  return {
    userId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `manual-lead-${userId}`,
    email: `manual-lead-${userId.slice(-8)}@pino.invalid`,
  };
}

async function centerManager(centerId: ReturnType<typeof createCanonicalId<"center">>): Promise<AccessPrincipal> {
  const access = new AccessService(db); const userId = createCanonicalId<"access_user">(); const at = new Date(Date.now()-1000).toISOString();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
  const roleId = await access.createRole(createRequestContext("development"), founderIdentity, { roleKey:`lead-manager-${userId.slice(-8)}`, displayName:"Lead Manager", permissionKeys:["team.bo.access","acquisition.lead.manage"] });
  await access.assignRole(createRequestContext("development"), founderIdentity, { userId, roleId, scopeType:"CENTER", scopeId:centerId });
  return { userId, staffMemberId:null, externalProvider:"local_password", externalSubject:`lead-manager:${userId}`, email:`lead-manager-${userId.slice(-8)}@pino.invalid` };
}

async function splitScopeManager(boCenterId: ReturnType<typeof createCanonicalId<"center">>, leadCenterId: ReturnType<typeof createCanonicalId<"center">>): Promise<AccessPrincipal> {
  const access = new AccessService(db); const userId = createCanonicalId<"access_user">(); const at = new Date(Date.now()-1000).toISOString();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
  const boRoleId = await access.createRole(createRequestContext("development"), founderIdentity, { roleKey:`lead-bo-${userId.slice(-8)}`, displayName:"Lead BO", permissionKeys:["team.bo.access"] });
  const leadRoleId = await access.createRole(createRequestContext("development"), founderIdentity, { roleKey:`lead-feature-${userId.slice(-8)}`, displayName:"Lead Feature", permissionKeys:["acquisition.lead.manage"] });
  await access.assignRole(createRequestContext("development"), founderIdentity, { userId, roleId:boRoleId, scopeType:"CENTER", scopeId:boCenterId });
  await access.assignRole(createRequestContext("development"), founderIdentity, { userId, roleId:leadRoleId, scopeType:"CENTER", scopeId:leadCenterId });
  return { userId, staffMemberId:null, externalProvider:"local_password", externalSubject:`lead-split:${userId}`, email:`lead-split-${userId.slice(-8)}@pino.invalid` };
}

async function mixedScopeManager(centerId: ReturnType<typeof createCanonicalId<"center">>): Promise<AccessPrincipal> {
  const access = new AccessService(db); const userId = createCanonicalId<"access_user">(); const at = new Date().toISOString();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
  const boRole = await access.createRole(createRequestContext("development"), founderIdentity, { roleKey:`mixed-bo-${userId.slice(-8)}`, displayName:"Mixed BO", permissionKeys:["team.bo.access"] });
  const leadRole = await access.createRole(createRequestContext("development"), founderIdentity, { roleKey:`mixed-lead-${userId.slice(-8)}`, displayName:"Mixed Lead", permissionKeys:["acquisition.lead.manage"] });
  await access.assignRole(createRequestContext("development"), founderIdentity, { userId, roleId:boRole, scopeType:"CENTER", scopeId:centerId });
  await access.assignRole(createRequestContext("development"), founderIdentity, { userId, roleId:leadRole, scopeType:"GLOBAL", scopeId:null });
  return { userId, staffMemberId:null, externalProvider:"local_password", externalSubject:`mixed:${userId}`, email:`mixed-${userId.slice(-8)}@pino.invalid` };
}
function data(response: Awaited<ReturnType<typeof executeBoAccessAsPrincipal>>) {
  return (response.body as { data: Record<string, unknown> }).data;
}

function error(response: Awaited<ReturnType<typeof executeBoAccessAsPrincipal>>) {
  return (response.body as { error: { code: string } }).error;
}

function phone(): string {
  return `09${Math.floor(Math.random() * 100_000_000).toString().padStart(8, "0")}`;
}

async function total(table: string): Promise<number> {
  const row = await db.prepare(`SELECT count(*) total FROM ${table}`).first<{ total: number }>();
  return Number(row?.total ?? 0);
}

async function count(table: string, column: string, value: string): Promise<number> {
  const row = await db.prepare(`SELECT count(*) total FROM ${table} WHERE ${column}=?`).bind(value).first<{ total: number }>();
  return Number(row?.total ?? 0);
}

async function auditCount(action: string, subjectId: string): Promise<number> {
  const row = await db.prepare("SELECT count(*) total FROM audit_events WHERE action=? AND subject_id=?").bind(action, subjectId).first<{ total: number }>();
  return Number(row?.total ?? 0);
}

describe("PAP-2287 private BO household dispatcher",()=>{
  it("uses real Founder grant, creates then reads and edits via exact private transport",async()=>{
    const denied=await executeBoAccessAsPrincipal({...env,STAFF_PASSWORD_PEPPER:"short-fixture"},{method:"POST",path:"acquisition/households/search",body:{}},founderIdentity);
    expect(denied.status).toBe(503);
    const mobile=phone();const key="household-"+crypto.randomUUID();
    const created=await bo("POST","acquisition/households",{contact:{phone:mobile,contactDisplayName:"Fixture contact"},members:[{displayName:"Fixture parent",intendedRoles:["PARENT"],interestKinds:["AFTERSCHOOL_ART","MYTIME_PIANO"]}],primaryMemberIndex:0},key);
    expect(created.status).toBe(201);
    const id=String(data(created).leadId);
    expect(await bo("POST","acquisition/households",{contact:{phone:mobile,contactDisplayName:"Fixture contact"},members:[{displayName:"Fixture parent",intendedRoles:["PARENT"],interestKinds:["AFTERSCHOOL_ART","MYTIME_PIANO"]}],primaryMemberIndex:0},key)).toMatchObject({status:201,body:created.body});
    const read=await bo("GET","acquisition/households/"+id);expect(read.status).toBe(200);
    expect(data(read)).toMatchObject({id,phone:mobile,version:1,memberCount:1,intentCount:0});
    const search=await bo("POST","acquisition/households/search",{q:mobile,program:"MYTIME",path:"PIANO"});expect(search.status).toBe(200);
    expect(data(search).items).toEqual([expect.objectContaining({id})]);
    const changed=await bo("POST","acquisition/households/"+id+"/contact",{expectedVersion:1,contact:{phone:mobile,contactDisplayName:"Renamed"}});
    expect(changed.status).toBe(200);expect(data(changed).version).toBe(2);
    expect((await bo("GET","acquisition/households/"+id+"/history")).status).toBe(200);
    expect((await bo("POST","acquisition/households/search",{global:true})).status).toBe(400);
    const archiveKey="household-archive-"+crypto.randomUUID();const archiveBody={expectedVersion:2,reason:"Synthetic dormant"};
    const archived=await bo("POST","acquisition/households/"+id+"/archive",archiveBody,archiveKey);expect(archived.status).toBe(200);expect(data(archived)).toMatchObject({status:"ARCHIVED",version:3});
    expect(await bo("POST","acquisition/households/"+id+"/archive",archiveBody,archiveKey)).toMatchObject({status:200,body:archived.body});
    const rotatedArchive=await executeBoAccessAsPrincipal({...env,STAFF_PASSWORD_PEPPER:"synthetic-rotated-household-key-for-tests"},{method:"POST",path:"acquisition/households/"+id+"/archive",body:archiveBody,idempotencyKey:archiveKey},founderIdentity);
    expect(rotatedArchive.status).toBe(409);
  });
  it("PAP-2424 private BO read projects website interest only within authorized aggregate scope",async()=>{
    const mobile=phone(), created=await bo("POST","acquisition/households",{contact:{phone:mobile,contactDisplayName:"Synthetic operator name"}},"website-read-"+crypto.randomUUID());
    expect(created.status).toBe(201);
    const id=String(data(created).leadId), now="2026-11-27T06:00:00.000Z";
    const metadata={schemaVersion:1,contactName:"Synthetic website QA",interest:{program:"MYTIME",activity:"piano",favoriteRef:null},consent:{version:"qa-v1",acceptedAt:now}};
    await env.DB.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,status,created_at,updated_at,website_interest_json) VALUES(?,?,'PINO_HOUSE','PINO_HOUSE_WEB','PROGRAM_INTEREST','SUBMITTED',?,?,?)").bind(createCanonicalId(),id,now,now,JSON.stringify(metadata)).run();
    const detail=await bo("GET","acquisition/households/"+id);
    expect(detail.status).toBe(200);
    expect(data(detail)).toMatchObject({contactDisplayName:"Synthetic operator name",intents:[expect.objectContaining({websiteInterest:metadata})]});
    expect(JSON.stringify(detail.body)).not.toContain("websiteInterestRaw");
    const search=await bo("POST","acquisition/households/search",{q:"Synthetic website QA",program:"MYTIME",path:"PIANO"});
    expect(search.status).toBe(200);
    expect(data(search).items).toEqual(expect.arrayContaining([expect.objectContaining({id,websiteSubmittedName:"Synthetic website QA",websiteProgram:"MYTIME"})]));
    const history=await bo("GET","acquisition/households/"+id+"/history");
    expect(history.status).toBe(200);
    expect(data(history).items).toEqual([expect.objectContaining({websiteInterest:metadata})]);
    const manager=await centerManager(centerA);
    expect((await boAs(manager,"GET","acquisition/households/"+id)).status).toBe(404);
    expect((await boAs(manager,"GET","acquisition/households/"+id+"/history")).status).toBe(404);
    const scoped=await boAs(manager,"POST","acquisition/households/search",{q:"Synthetic website QA",program:"MYTIME"});
    expect(scoped.status).toBe(200);expect(data(scoped).items).toEqual([]);
    const old=await bo("POST","acquisition/intents",{centerId:centerA,phone:phone(),sourceBrand:"PINO_HOUSE",intentKind:"GENERAL_INQUIRY"});
    expect(old.status).toBe(201);
    const legacy=await bo("GET","acquisition/households/"+String(data(old).leadId));
    expect(data(legacy).intents).toEqual([expect.objectContaining({websiteInterest:null})]);
  });
  it("real scoped Manager sees only single Center, cannot create unassigned or access foreign/mixed",async()=>{
    const manager=await centerManager(centerA);
    const own=await bo("POST","acquisition/intents",{centerId:centerA,phone:phone(),sourceBrand:"PINO_HOUSE",intentKind:"GENERAL_INQUIRY"});
    const foreign=await bo("POST","acquisition/intents",{centerId:centerB,phone:phone(),sourceBrand:"PINO_HOUSE",intentKind:"GENERAL_INQUIRY"});
    const id=String(data(own).leadId);
    expect((await boAs(manager,"GET","acquisition/households/"+id)).status).toBe(200);
    expect((await boAs(manager,"GET","acquisition/households/"+String(data(foreign).leadId))).status).toBe(404);
    expect((await boAs(manager,"POST","acquisition/households",{contact:{phone:phone()}})).status).toBe(404);
    expect((await boAs(manager,"POST","acquisition/households/"+id+"/members",{expectedVersion:1,member:{displayName:"Synthetic",intendedRoles:["STUDENT"]}})).status).toBe(201);
    expect((await boAs(manager,"POST","acquisition/households/"+id+"/archive",{expectedVersion:2,reason:"Synthetic dormant"})).status).toBe(409);
    const detail=data(await bo("GET","acquisition/households/"+id));
    await bo("POST","acquisition/intents",{centerId:centerB,phone:detail.phone,sourceBrand:"PINO_HOUSE",intentKind:"GENERAL_INQUIRY"});
    expect((await boAs(manager,"GET","acquisition/households/"+id)).status).toBe(404);
    expect((await boAs(manager,"POST","acquisition/households/"+id+"/contact",{expectedVersion:2,contact:{phone:detail.phone}})).status).toBe(404);
    const unprivileged=await unprivilegedPrincipal();
    expect((await boAs(unprivileged,"POST","acquisition/households/search",{})).status).toBe(403);
  });
});
it("PAP-2402 exact private RPC prewrite rejection and authorized receipt recovery",async()=>{
 const manager=await centerManager(centerA),key="manual-"+crypto.randomUUID();
 const path="acquisition/households/manual-intake";
 const input={centerId:centerA,phone:phone(),sourceBrand:"PINO_HOUSE",intentKind:"GENERAL_INQUIRY",childAge:null};
 const invalidKey="manual-"+crypto.randomUUID();
 const invalid=await boAs(manager,"POST",path,{...input,phone:"invalid"},invalidKey);
 expect(invalid.status).toBe(422);expect(data(invalid)).toEqual({centerId:centerA,key:invalidKey,outcome:"NOT_COMMITTED"});
 const deniedKey="manual-"+crypto.randomUUID();
 const denied=await boAs(manager,"POST",path,{...input,centerId:centerB},deniedKey);
 expect(denied.status).toBe(422);expect(data(denied)).toEqual({centerId:centerB,key:deniedKey,outcome:"NOT_COMMITTED"});
 const created=await boAs(manager,"POST",path,input,key);expect(created.status).toBe(201);
 const recovered=await boAs(manager,"POST",path+"/recovery",{centerId:centerA,key});
 expect(recovered.status).toBe(200);expect(data(recovered)).toEqual(data(created));
 expect((await boAs(manager,"POST",path+"/recovery",{centerId:centerA,key:invalidKey})).status).toBe(404);
 expect((await boAs(manager,"POST",path,{...input,childAge:7},key)).status).toBe(409);
});
