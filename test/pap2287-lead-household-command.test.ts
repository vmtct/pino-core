import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import draft from "./fixtures/pap2287/lead-household-MIG-TBD.sql?raw";
import { LeadHouseholdCommandService } from "../src/modules/acquisition/application/lead-household-command-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { createRequestContext,type RequestContext } from "../src/app/request-context";
const db=env.DB;
const actor=createCanonicalId<"access_user">();
const context:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"fixture"}};
const service=new LeadHouseholdCommandService(db,"synthetic-command-test-key-not-for-deployment");
const global={global:true,centerIds:[]},A=createCanonicalId<"center">(), B=createCanonicalId<"center">();
const scope={global:false,centerIds:[A,B]};
const at="2026-11-25T00:00:00.000Z";
let n=0;
async function seed(centers:(string|null)[]=[]){
  const id=createCanonicalId(),phone="090001"+String(++n).padStart(4,"0");
  await db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version) VALUES(?,'PHONE',?,'ACTIVE',?,?,1)").bind(id,phone,at,at).run();
  for(const c of centers)await db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)").bind(createCanonicalId(),id,JSON.stringify(c?{centerId:c}:{}),at,at).run();
  return {id,phone};
}
const command=(phone:string,expectedVersion=1,idempotencyKey="key")=>({expectedVersion,idempotencyKey,contact:{phone,contactDisplayName:"Synthetic contact"}});
beforeAll(async()=>{for(const statement of draft.split(/;\s*(?=(?:ALTER|CREATE|$))/).filter(s=>s.trim()))await db.prepare(statement).run();});
describe("PAP-2287 atomic contact command",()=>{
  it("updates and replays exactly, supports repeated edits, retains audit without contact PII",async()=>{
    const {id,phone}=await seed([A]);
    const first=await service.updateContact(context,scope,id,command(phone));
    expect(first.version).toBe(2);
    expect(await service.updateContact(context,scope,id,command(phone))).toEqual(first);
    await expect(service.updateContact(context,scope,id,command(phone,2))).rejects.toMatchObject({httpStatus:409});
    expect((await service.updateContact(context,scope,id,command(phone,2,"second"))).version).toBe(3);
    const audit=await db.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='ACQUISITION_LEAD_CONTACT_UPDATED'").bind(id).all<{payload_json:string}>();
    expect(audit.results).toHaveLength(2);
    expect(audit.results.every(r=>!r.payload_json.includes(phone)&&!r.payload_json.includes("Synthetic contact"))).toBe(true);
  });
  it("denies mixed, unassigned and wrong scope without changing version",async()=>{
    for(const centers of [[A,B],[],[A,null]]){const {id,phone}=await seed(centers);await expect(service.updateContact(context,scope,id,command(phone))).rejects.toMatchObject({httpStatus:404});}
    const {id,phone}=await seed([A]);await expect(service.updateContact(context,{global:false,centerIds:[B]},id,command(phone))).rejects.toMatchObject({httpStatus:404});
    await expect(service.updateContact(createRequestContext("development"),global,id,command(phone))).rejects.toMatchObject({httpStatus:403});
  });
  it("rejects collision and stale version with no receipt",async()=>{
    const a=await seed(),b=await seed();
    await expect(service.updateContact(context,global,a.id,command(b.phone))).rejects.toMatchObject({httpStatus:409});
    await expect(service.updateContact(context,global,a.id,command(a.phone,2))).rejects.toMatchObject({httpStatus:409});
    expect(await db.prepare("SELECT count(*) n FROM acquisition_lead_command_receipts WHERE lead_id=?").bind(a.id).first<number>("n")).toBe(0);
  });
  it("concurrent different keys yield one CAS winner; same key returns identical receipt",async()=>{
    const a=await seed();const results=await Promise.allSettled([service.updateContact(context,global,a.id,command(a.phone,1,"a")),service.updateContact(context,global,a.id,command(a.phone,1,"b"))]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const b=await seed();const both=await Promise.all([service.updateContact(context,global,b.id,command(b.phone)),service.updateContact(context,global,b.id,command(b.phone))]);
    expect(both[0]).toEqual(both[1]);expect(both[0]?.version).toBe(2);
  });
});
