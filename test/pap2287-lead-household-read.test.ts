import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import draft from "./fixtures/pap2287/lead-household-MIG-TBD.sql?raw";
import { LeadHouseholdReadService } from "../src/modules/acquisition/application/lead-household-read-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
const db=env.DB;
const service=new LeadHouseholdReadService(db,"synthetic-cursor-test-key-not-for-deployment");
const A=createCanonicalId<"center">(), B=createCanonicalId<"center">();
const global={global:true,centerIds:[]}, scoped={global:false,centerIds:[A,B]};
const at="2026-11-25T00:00:00.000Z";
const one=createCanonicalId(), two=createCanonicalId(), mixed=createCanonicalId(), unassigned=createCanonicalId(), empty=createCanonicalId();
beforeAll(async()=>{
  // Isolated test D1 only; draft never in deployment migration list.
  for(const statement of draft.split(/;\s*(?=(?:ALTER|CREATE|$))/).filter(s=>s.trim())) await db.prepare(statement).run();
  for(const [n,id] of [one,two,mixed,unassigned,empty].entries()){
    await db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version,contact_display_name) VALUES(?,'PHONE',?,'ACTIVE',?,?,1,?)").bind(id,"09000000"+String(n).padStart(2,"0"),at,at,"Fixture "+n).run();
  }
  for(const [lead,centers] of [[one,[A,A]],[two,[B]],[mixed,[A,B]],[unassigned,[A,null]]] as const){
    for(const c of centers) await db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)").bind(createCanonicalId(),lead,JSON.stringify(c?{centerId:c}:{}),at,at).run();
  }
  await db.prepare("INSERT INTO acquisition_lead_members(id,lead_id,display_name,intended_roles_json,created_at,updated_at,interest_kinds_json) VALUES(?,?,?,?,?,?,?)").bind(createCanonicalId(),one,"Unique member",'["STUDENT"]',at,at,'["MYTIME_PIANO","AFTERSCHOOL_ART"]').run();
});
describe("PAP-2287 aggregate read isolation",()=>{
  it("single center only even with multiple Center grants",async()=>{
    const r=await service.list(scoped);
    expect(r.items.map(i=>i.id).sort()).toEqual([one,two].sort());
    const d=await service.get(scoped,one);
    expect(d.memberCount).toBe(1);expect(d.intents).toHaveLength(2);expect(d.members).toHaveLength(1);
    for(const id of [mixed,unassigned,empty]) await expect(service.get(scoped,id)).rejects.toMatchObject({httpStatus:404});
  });
  it("does not expose mixed or unassigned via search, cursor or direct IDs",async()=>{
    expect((await service.list(scoped,{q:"Fixture 2"})).items).toEqual([]);
    expect((await service.list(scoped,{q:"Unique member"})).items.map(x=>x.id)).toEqual([one]);
    const first=await service.list(scoped,{limit:1});expect(first.hasMore).toBe(true);
    const second=await service.list(scoped,{limit:1,cursor:first.nextCursor!});
    expect([...first.items,...second.items].map(x=>x.id).sort()).toEqual([one,two].sort());
    await expect(service.list({global:false,centerIds:[A]},{cursor:first.nextCursor!})).rejects.toMatchObject({httpStatus:400});
    await expect(service.list(scoped,{q:"other",cursor:first.nextCursor!})).rejects.toMatchObject({httpStatus:400});
  });
  it("GLOBAL can read unassigned and mixed, no grant sees nothing",async()=>{
    expect((await service.list(global)).items).toHaveLength(5);
    expect((await service.get(global,mixed)).centerId).toBeNull();
    expect((await service.list({global:false,centerIds:[]})).items).toEqual([]);
    expect((await service.list({global:false,centerIds:[A]})).items.map(i=>i.id)).toEqual([one]);
    await expect(service.get({global:false,centerIds:[A]},two)).rejects.toMatchObject({httpStatus:404});
  });
  it("filters declared interests and rejects tampered or wrong-sort cursor",async()=>{
    expect((await service.list(scoped,{program:"MYTIME",path:"PIANO",sort:"CREATED_DESC"})).items.map(x=>x.id)).toEqual([one]);
    expect((await service.list(scoped,{program:"AFTERSCHOOL",path:"ART"})).items.map(x=>x.id)).toEqual([one]);
    expect((await service.list(scoped,{program:"AFTERSCHOOL",path:"PIANO"})).items).toEqual([]);
    const page=await service.list(scoped,{limit:1});const token=JSON.parse(atob(page.nextCursor!)) as {id:string;at:string;tag:string};token.id=empty;
    await expect(service.list(scoped,{cursor:btoa(JSON.stringify(token))})).rejects.toMatchObject({httpStatus:400});
    await expect(service.list(scoped,{sort:"CREATED_DESC",cursor:page.nextCursor!})).rejects.toMatchObject({httpStatus:400});
  });
  it("pages actual history under the same aggregate scope and rejects cross-context cursors",async()=>{
    const first=await service.history(scoped,one,{limit:1});
    expect(first.hasMore).toBe(true);
    const next=await service.history(scoped,one,{cursor:first.nextCursor!,limit:1});
    expect(next.items).toHaveLength(1);
    expect(next.items[0]?.id).not.toBe(first.items[0]?.id);
    expect(next.hasMore).toBe(false);
    await expect(service.history(scoped,mixed)).rejects.toMatchObject({httpStatus:404});
    await expect(service.history(scoped,two,{cursor:first.nextCursor!})).rejects.toMatchObject({httpStatus:400});
    await expect(service.history({global:false,centerIds:[A]},one,{cursor:first.nextCursor!})).rejects.toMatchObject({httpStatus:400});
    expect((await service.history(global,empty)).items).toEqual([]);
    const list=await service.list(scoped,{limit:1});
    await expect(service.history(scoped,one,{cursor:list.nextCursor!})).rejects.toMatchObject({httpStatus:400});
  });

});
