import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { receptionIntakeReceipt } from "../src/modules/acquisition/application/reception-intake-receipt";

it("PAP-2958 acknowledges a retry once and rolls back a concurrent duplicate Intent", async () => {
  const db = env.DB;
  const scope = {environment:"development",actorId:createCanonicalId(),centerId:createCanonicalId(),assignmentId:createCanonicalId()} as const;
  const input = {requestId:crypto.randomUUID(),consent:true,phone:"0905558234",interest:"TRIAL",name:"Khách QA"} as const;
  const secret = "test-only-".repeat(4);
  const receipt = await receptionIntakeReceipt(db,scope,input,secret);
  expect(await receipt.status()).toBe("pending");
  const lead = createCanonicalId();
  const at = "2026-12-21T01:00:00.000Z";
  const intent = (id:string) => db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)")
    .bind(id,lead,JSON.stringify({centerId:scope.centerId}),at,at);
  const first = createCanonicalId();
  await db.batch([
    db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version) VALUES(?,'PHONE',?,'ACTIVE',?,?,1)").bind(lead,input.phone,at,at),
    intent(first),receipt.prepare(first,at),
  ]);
  const retry = await receptionIntakeReceipt(db,scope,input,secret);
  expect(await retry.status()).toBe("received");
  const duplicate = createCanonicalId();
  await expect(db.batch([intent(duplicate),retry.prepare(duplicate,at)])).rejects.toThrow(/UNIQUE/i);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM acquisition_intents WHERE lead_id=?").bind(lead).first("n")).toBe(1);
  const changed = await receptionIntakeReceipt(db,scope,{...input,interest:"ADVICE"},secret);
  expect(await changed.status()).toBe("conflict");
});
