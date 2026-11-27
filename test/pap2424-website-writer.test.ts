import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AcquisitionLeadService } from "../src/modules/acquisition/application/acquisition-lead-service";
import type { WebsiteIntakePolicy } from "../src/modules/acquisition/domain/website-interest";

const db = env.DB;
const at = new Date("2026-11-27T06:00:00.000Z");
const service = new AcquisitionLeadService(db, () => at);
const ctx = createRequestContext("development");
const policy: WebsiteIntakePolicy = { consentVersion: "synthetic-test-v1", favoriteRefs: { acrylic: new Set(["qa-art"]), piano: new Set(["qa-piano"]) } };
const mobile = () => "09" + String(new DataView(crypto.getRandomValues(new Uint8Array(4)).buffer).getUint32(0) % 100000000).padStart(8, "0");
const payload = (phone: string) => ({ phone, contactName: "Synthetic QA PAP2424", consent: { accepted: true, version: policy.consentVersion }, interest: { program: "AFTERSCHOOL", path: "little-piner", planSessions: 24 } });
const hex = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), n => n.toString(16).padStart(2, "0")).join("");
const evidence = async (body: unknown, key: string = crypto.randomUUID()) => ({ idempotencyKeyHash: await hex(key), requestFingerprint: await hex(JSON.stringify(body)) });
const submit = async (body: unknown, key?: string) => service.submitWebsiteInterest(ctx, body, policy, key ?? crypto.randomUUID());
const count = async (lead: string) => (await db.prepare("SELECT count(*) n FROM acquisition_intents WHERE lead_id=?").bind(lead).first<{n: number}>())?.n;

describe("PAP-2424 unmounted canonical website writer", () => {
  it("deduplicates across programs, preserves operator name and records each metadata and receipt", async () => {
    const phone = mobile();
    const body = payload(phone);
    const first = await submit(body);
    await db.prepare("UPDATE acquisition_leads SET contact_display_name='Operator QA' WHERE id=?").bind(first.leadId).run();
    const second = await submit({ ...body, phone: "+84 " + phone.slice(1), contactName: "Different submitted QA", interest: { program: "MYTIME", activity: "piano", favoriteRef: "qa-piano" } });
    expect(second.leadId).toBe(first.leadId);
    expect(second.intentId).not.toBe(first.intentId);
    expect(await count(first.leadId)).toBe(2);
    const row = await db.prepare("SELECT website_interest_json,provenance_json,created_at FROM acquisition_intents WHERE id=?").bind(second.intentId).first<{website_interest_json:string;provenance_json:string;created_at:string}>();
    expect(JSON.parse(row!.website_interest_json)).toEqual({ schemaVersion:1, contactName:"Different submitted QA", interest:{program:"MYTIME",activity:"piano",favoriteRef:"qa-piano"},consent:{version:policy.consentVersion,acceptedAt:at.toISOString()} });
    expect(row?.created_at).toBe(at.toISOString());
    expect(row?.provenance_json).toBe("{}");
    expect(await db.prepare("SELECT contact_display_name FROM acquisition_leads WHERE id=?").bind(first.leadId).first()).toMatchObject({contact_display_name:"Operator QA"});
    const audit = await db.prepare("SELECT actor_type,payload_json FROM audit_events WHERE subject_id=? AND action='ACQUISITION_INTENT_SUBMITTED'").bind(second.intentId).first<{actor_type:string;payload_json:string}>();
    expect(audit?.actor_type).toBe("public_anonymous");
    expect(audit?.payload_json).not.toContain(phone);
    expect(audit?.payload_json).not.toContain("Different submitted QA");
    expect(Object.keys(second).sort()).toEqual(["intentId","leadId","nextStep","status"]);
  });
  it("exact replay preserves single intent and rejects changed body", async () => {
    const body = payload(mobile());
    const key = crypto.randomUUID();
    const result = await submit(body,key);
    expect(await submit(body,key)).toEqual(result);
    await expect(submit({...body,contactName:"Changed QA"},key)).rejects.toThrow();
    expect(await count(result.leadId)).toBe(1);
  });
  it("concurrent valid inquiries share one lead without losing an intent", async () => {
    const body = payload(mobile());
    const [a,b] = await Promise.all([submit(body),submit(body)]);
    expect(a.leadId).toBe(b.leadId);
    expect(a.intentId).not.toBe(b.intentId);
    expect(await count(a.leadId)).toBe(2);
  });
  it("rejects production and invalid consent without any new lead", async () => {
    const phone = mobile();
    const body = payload(phone);
    await expect(service.submitWebsiteInterest(createRequestContext("production"),body,policy,crypto.randomUUID())).rejects.toThrow();
    await expect(submit({...body,consent:{accepted:false,version:policy.consentVersion}})).rejects.toThrow();
    expect(await db.prepare("SELECT id FROM acquisition_leads WHERE normalized_contact_value=?").bind(phone).first()).toBeNull();
  });
  it("rolls back the entire batch when receipt insertion fails, then accepts exact retry", async () => {
    const phone = mobile();
    const body = payload(phone);
    const key = crypto.randomUUID();
    const before = await db.prepare("SELECT (SELECT count(*) FROM acquisition_leads) leads,(SELECT count(*) FROM acquisition_intents) intents,(SELECT count(*) FROM audit_events) audits,(SELECT count(*) FROM command_receipts) receipts").first();
    await db.prepare("CREATE TRIGGER pap2424_test_receipt_failure BEFORE INSERT ON command_receipts WHEN NEW.command_scope='acquisition.intent.website-submit' BEGIN SELECT RAISE(ABORT,'SYNTHETIC_RECEIPT_FAILURE'); END").run();
    try {
      await expect(service.submitWebsiteInterest(ctx,body,policy,key)).rejects.toThrow();
      expect(await db.prepare("SELECT (SELECT count(*) FROM acquisition_leads) leads,(SELECT count(*) FROM acquisition_intents) intents,(SELECT count(*) FROM audit_events) audits,(SELECT count(*) FROM command_receipts) receipts").first()).toEqual(before);
    } finally {
      await db.prepare("DROP TRIGGER pap2424_test_receipt_failure").run();
    }
    const committed = await service.submitWebsiteInterest(ctx,body,policy,key);
    expect(await count(committed.leadId)).toBe(1);
    expect(await service.submitWebsiteInterest(ctx,body,policy,key)).toEqual(committed);
  });
  it("derives canonical replay evidence internally, independent of clock and phone format", async () => {
    const phone=mobile(), body=payload(phone), key=crypto.randomUUID();
    const first=await submit(body,key);
    const later=new AcquisitionLeadService(db,()=>new Date("2026-11-28T06:00:00.000Z"));
    const replay=await later.submitWebsiteInterest(ctx,{...body,phone:"+84 "+phone.slice(1),contactName:"  "+body.contactName+"  "},policy,key);
    expect(replay).toEqual(first);
    expect(await count(first.leadId)).toBe(1);
    await expect(later.submitWebsiteInterest(ctx,{...body,contactName:"Changed QA"},policy,key)).rejects.toThrow();
    await expect(submit(payload(mobile()),"")).rejects.toThrow();
    await expect(submit(payload(mobile()),"x".repeat(201))).rejects.toThrow();
  });
  it("replays a committed historical submission after policy rotation, never admits a stale new write", async () => {
    const phone=mobile(), key=crypto.randomUUID();
    const body={...payload(phone),interest:{program:"MYTIME",activity:"piano",favoriteRef:"qa-piano"}};
    const first=await submit(body,key);
    const rotated:WebsiteIntakePolicy={consentVersion:"synthetic-v2",favoriteRefs:{acrylic:new Set(),piano:new Set()}};
    expect(await service.submitWebsiteInterest(ctx,body,rotated,key)).toEqual(first);
    await expect(service.submitWebsiteInterest(ctx,body,rotated,crypto.randomUUID())).rejects.toThrow();
    await expect(service.submitWebsiteInterest(ctx,{...body,contactName:"Changed QA"},rotated,key)).rejects.toThrow();
    await expect(service.submitWebsiteInterest(ctx,{...body,consent:{accepted:true,version:rotated.consentVersion}},rotated,crypto.randomUUID())).rejects.toThrow();
    expect(await count(first.leadId)).toBe(1);
  });
  it("keeps original F0 writer compatible with nullable metadata", async () => {
    const phone = mobile();
    const result = await service.submit(ctx,{phone,sourceBrand:"PINO_HOUSE",sourceSurface:"PINO_HOUSE_WEB",intentKind:"OPEN_STUDIO",...await evidence({phone})});
    expect(await db.prepare("SELECT website_interest_json FROM acquisition_intents WHERE id=?").bind(result.intentId).first()).toMatchObject({website_interest_json:null});
  });
});
