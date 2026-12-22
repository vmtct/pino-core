import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { submitReceptionIntake } from "../src/modules/acquisition/application/reception-intake-command";
import { receptionConfirmation } from "../src/modules/acquisition/application/reception-confirmation";

it("PAP-2958 records a new inquiry, retry and confirmed return with one household",async()=>{
  const db=env.DB;
  const centerId=createCanonicalId<"center">();
  const scope={centerId,assignmentId:createCanonicalId(),staffId:createCanonicalId()};
  const context={environment:"development",requestId:createCanonicalId<"request">(),
    actor:{actorType:"user",actorId:createCanonicalId<"access_user">(),subject:"qa"}} as const;
  const at=new Date().toISOString();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)")
    .bind(centerId,centerId,at,at).run();
  const secret="test-only-".repeat(4);
  const check=vi.fn(()=>Promise.resolve());
  const phone="0902551882";
  const first={phone,interest:"TRIAL",consent:true,requestId:crypto.randomUUID(),name:"Khách QA"} as const;
  const submit=()=>submitReceptionIntake(db,context,scope,first,secret,check);
  expect(await submit()).toEqual({received:true});
  expect(check).toHaveBeenCalledTimes(2);
  expect(await submit()).toEqual({received:true});
  const lead=await db.prepare("SELECT id,version FROM acquisition_leads WHERE normalized_contact_value=?")
    .bind(phone).first<{id:string;version:number}>();
  if (!lead) throw new Error("Missing household");
  const token=await receptionConfirmation(secret).issue({actorId:scope.staffId,centerId,
    assignmentId:scope.assignmentId,leadId:lead.id,version:lead.version,normalizedPhone:phone});
  await submitReceptionIntake(db,{...context,requestId:createCanonicalId<"request">()},scope,
    {phone,token,interest:"ADVICE",consent:true,requestId:crypto.randomUUID()},secret,check);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM acquisition_intents WHERE lead_id=?").bind(lead.id).first("n")).toBe(2);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE actor_id=? AND action='ACQUISITION_INTENT_SUBMITTED' AND json_extract(payload_json,'$.contactConsent')=1")
    .bind(context.actor.actorId).first("n")).toBe(2);
});
