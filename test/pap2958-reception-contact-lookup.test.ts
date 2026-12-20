import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { lookupReceptionContact } from "../src/modules/acquisition/application/reception-contact-lookup";

it("PAP-2958 returns only a masked exact match for the current reception Center",async()=>{
  const centerId=createCanonicalId<"center">(), leadId=createCanonicalId();
  const at="2026-12-20T12:00:00.000Z";
  const issueConfirmation=vi.fn(()=>Promise.resolve("opaque"));
  const authority={requireCurrentCenter:()=>Promise.resolve(centerId),issueConfirmation};
  const lookup=(phone:string)=>lookupReceptionContact(env.DB,authority,phone);
  await env.DB.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version) VALUES(?,'PHONE',?,'ACTIVE',?,?,1)")
    .bind(leadId,"0901234567",at,at).run();
  const addIntent=(id:string)=>env.DB.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)")
    .bind(createCanonicalId(),leadId,JSON.stringify({centerId:id}),at,at).run();
  await addIntent(centerId);
  await addIntent(centerId);
  expect(await lookup("0901 234 567")).toEqual({kind:"found",masked:"••••••4567",token:"opaque"});
  expect(issueConfirmation).toHaveBeenCalledWith({centerId,leadId,version:1});
  expect(await lookup("0901234568")).toEqual({kind:"new"});
  await addIntent(createCanonicalId<"center">());
  expect(await lookup("0901234567")).toEqual({kind:"new"});
  expect(issueConfirmation).toHaveBeenCalledTimes(1);
});
