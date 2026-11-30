import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { resolvePayrollVerifiedNames } from "../src/modules/workforce/application/payroll-verified-name";

const db=env.DB,now="2026-10-20T00:00:00.000Z";
let reviewerId:string;
async function fixture(label:string, options:{registrationLabel?:string;back?:boolean;status?:"active"|"inactive";actorStatus?:"active"|"disabled"}={}){
 const staff=createCanonicalId<"staff_member">(),actor=createCanonicalId<"access_user">(),registration=createCanonicalId<"staff_registration_request">();
 await db.batch([
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,?,?,?)").bind(staff,label,options.status??"active",now,now),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,?,?,?)").bind(actor,staff,options.actorStatus??"active",now,now),
  db.prepare("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized,government_id_last4,submitted_at,reviewed_at,reviewed_by_user_id,approved_staff_member_id,approved_access_user_id,consent_recorded_at,consent_version) VALUES(?,'APPROVED',?,?,?,?,?,?,?,?,?,'staff-registration-v1')")
    .bind(registration,options.registrationLabel??label,registration+"@pino.invalid","1234",now,now,reviewerId,staff,actor,now),
 ]);
 for(const side of options.back===false?["front"]:["front","back"]){
  await db.prepare("INSERT INTO workforce_staff_registration_documents(id,registration_request_id,document_kind,side,object_key,mime_type,byte_size,sha256,etag,created_at) VALUES(?,?,'government_id',?,?,'image/png',10,?,'fixture',?)")
   .bind(createCanonicalId<"document">(),registration,side,registration+"/"+side,"a".repeat(64),now).run();
 }
 return {staff,actor,registration,label};
}
describe("PAP-1959 · Payroll verified name enrichment (local synthetic D1)",()=>{
 beforeAll(async()=>{const b=await ensureFounderBootstrap(db,createRequestContext("development"),"payroll-name-founder@pino.invalid");reviewerId=b.founderUserId;});
 it("projects only verified names for exact requested linked staff/actors, not unrelated staff or sensitive fields",async()=>{
  const a=await fixture("Synthetic Verified Name"),b=await fixture("Synthetic Unrelated");
  const result=await resolvePayrollVerifiedNames(db,[a.staff,a.staff,"invalid"],[a.actor,a.actor]);
  expect([...result.staff]).toEqual([[a.staff,a.label]]);
  expect([...result.actors]).toEqual([[a.actor,a.label]]);
  expect(result.staff.has(b.staff)).toBe(false);
  expect(result.actors.has(b.actor)).toBe(false);
 });
 it("returns no names for incomplete documents, changed label, disabled actor, inactive staff or unlinked Founder",async()=>{
  const a=await fixture("Synthetic No Back",{back:false}),b=await fixture("Synthetic Changed",{registrationLabel:"Synthetic Previous"});
  const c=await fixture("Synthetic Disabled",{actorStatus:"disabled"}),d=await fixture("Synthetic Inactive",{status:"inactive"});
  const data=await resolvePayrollVerifiedNames(db,[a.staff,b.staff,c.staff,d.staff],[a.actor,b.actor,c.actor,d.actor,reviewerId]);
  expect(data.staff.size).toBe(0);expect(data.actors.size).toBe(0);
 });
 it("bounds each SQL batch and skips empty or invalid inputs",async()=>{
  const a=await fixture("Synthetic Batch"),ids=Array.from({length:85},()=>createCanonicalId<"staff_member">());
  const result=await resolvePayrollVerifiedNames(db,[...ids,a.staff],[a.actor]);
  expect([...result.staff]).toEqual([[a.staff,a.label]]);
  expect([...result.actors]).toEqual([[a.actor,a.label]]);
  const noQuery={prepare(){throw Error("must not query");}};
  const empty=await resolvePayrollVerifiedNames(noQuery,["bad"],[]);
  expect(empty.staff.size+empty.actors.size).toBe(0);
 });
});
