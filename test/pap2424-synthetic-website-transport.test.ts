import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { executeSyntheticWebsiteInterest, type SyntheticWebsiteAdmission } from "../src/transport/acquisition/synthetic-website-interest";
import { normalizeAcquisitionPhone } from "../src/modules/acquisition/domain/acquisition";

const at = new Date("2026-11-27T11:00:00.000Z");
const phone = () => "09" + String(new DataView(crypto.getRandomValues(new Uint8Array(4)).buffer).getUint32(0) % 100000000).padStart(8, "0");
function setup() {
  const mobile = phone();
  const body = { phone: mobile, contactName: "Synthetic PAP2424 Transport", interest: { program: "AFTERSCHOOL", path: "little-piner", planSessions: 36 }, consent: { accepted: true, version: "qa-v1" } };
  const grant = { rateKey: "synthetic-qa", contacts: new Map([[normalizeAcquisitionPhone(mobile), new Set([body.contactName])]]) };
  const admission: SyntheticWebsiteAdmission = { authorize: () => Promise.resolve(grant), consume: () => Promise.resolve(true), policy: { consentVersion: "qa-v1", favoriteRefs: { acrylic: new Set(), piano: new Set() } } };
  const key = crypto.randomUUID();
  const req = (value: unknown = body, id: string = key, type = "application/json") => new Request("https://fixture.invalid/private/website/registration-interest", { method: "POST", headers: { "content-type": type, "idempotency-key": id }, body: JSON.stringify(value) });
  const execute = (request = req(), a = admission, e = env) => executeSyntheticWebsiteInterest(e, request, a, () => at);
  const count = async () => (await env.DB.prepare("SELECT count(*) n FROM acquisition_intents i JOIN acquisition_leads l ON l.id=i.lead_id WHERE l.normalized_contact_value=?").bind(normalizeAcquisitionPhone(mobile)).first<{n:number}>())?.n;
  return {body, admission, req, execute, count, key};
}
describe("PAP-2424 unmounted synthetic website transport", () => {
  it("writes canonical metadata and exact replay returns only generic receipt", async () => {
    const s=setup();
    const r=await s.execute();
    expect(r.status).toBe(201);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({data:{status:"SUBMITTED",nextStep:"MANUAL_CONTACT"}});
    expect((await s.execute()).status).toBe(201);
    expect(await s.count()).toBe(1);
    const raw=await env.DB.prepare("SELECT website_interest_json FROM acquisition_intents i JOIN acquisition_leads l ON l.id=i.lead_id WHERE l.normalized_contact_value=?").bind(normalizeAcquisitionPhone(s.body.phone)).first<{website_interest_json:string}>();
    expect(JSON.parse(raw!.website_interest_json)).toMatchObject({contactName:s.body.contactName,interest:s.body.interest,consent:{version:"qa-v1",acceptedAt:at.toISOString()}});
  });
  it("denies production, untrusted admission, rate denial and unavailable enforcement without writes", async () => {
    const s=setup();
    expect((await s.execute(s.req(),s.admission,{...env,APP_ENV:"production"})).status).toBe(404);
    expect((await s.execute(s.req(),{...s.admission,authorize:()=>Promise.resolve(null)})).status).toBe(401);
    expect((await s.execute(s.req(),{...s.admission,consume:()=>Promise.resolve(false)})).status).toBe(429);
    expect((await s.execute(s.req(),{...s.admission,consume:()=>Promise.reject(new Error("private diagnostic"))})).status).toBe(503);
    expect(await s.count()).toBe(0);
  });
  it("rejects wrong contact, content type, stale consent, extra fields, oversized body and missing key", async () => {
    const s=setup();
    expect((await s.execute(s.req({...s.body,contactName:"Unlisted"}))).status).toBe(403);
    expect((await s.execute(s.req(s.body,s.key,"text/plain"))).status).toBe(415);
    expect((await s.execute(s.req({...s.body,consent:{accepted:true,version:"old"}}))).status).toBe(400);
    expect((await s.execute(s.req({...s.body,centerId:"forged"}))).status).toBe(400);
    expect((await s.execute(s.req({...s.body,contactName:"x".repeat(9000)}))).status).toBe(400);
    expect((await s.execute(s.req(s.body,""))).status).toBe(400);
    expect(await s.count()).toBe(0);
  });
  it("denies query and method and rejects same-key changed admitted payload", async () => {
    const s=setup();
    expect((await s.execute(new Request("https://fixture.invalid/private/website/registration-interest?x=1",{method:"POST"}))).status).toBe(404);
    expect((await s.execute(new Request("https://fixture.invalid/private/website/registration-interest"))).status).toBe(405);
    expect((await s.execute()).status).toBe(201);
    expect((await s.execute(s.req({...s.body,interest:{...s.body.interest,planSessions:24}}))).status).toBe(409);
    expect(await s.count()).toBe(1);
  });
});
