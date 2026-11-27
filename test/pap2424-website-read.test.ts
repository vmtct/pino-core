import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { LeadHouseholdReadService, leadAggregateScopeSql } from "../src/modules/acquisition/application/lead-household-read-service";
import { decodeWebsiteInterest, websiteInterestPredicate, type WebsiteProgramFilter, type WebsitePathFilter } from "../src/modules/acquisition/application/website-interest-read";
import draft from "../ops/pap2424-website-interest-schema.draft.sql?raw";

describe("PAP-2424 unmounted website filter", () => {
  it("matches typed intent choices within aggregate scope, not member inference", async () => {
    const db = env.DB;
    await db.prepare(draft.replace(/^--[^\n]*\n/, "").trim()).run();
    const at="2026-11-27T06:00:00.000Z";
    const center=createCanonicalId<"center">();
    const examples=[
      {program:"AFTERSCHOOL",path:"artchitect",planSessions:24},
      {program:"AFTERSCHOOL",path:"little-piner",planSessions:null},
      {program:"AFTERSCHOOL",path:"advice",planSessions:null},
      {program:"MYTIME",activity:"piano",favoriteRef:null},
      {program:"MYTIME",activity:"acrylic",favoriteRef:null},
    ];
    const ids:string[]=[];
    for(const [n,interest] of examples.entries()) {
      const id=createCanonicalId();
      ids.push(id);
      await db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at) VALUES(?,'PHONE',?,'ACTIVE',?,?)").bind(id,"0902424"+String(n).padStart(3,"0"),at,at).run();
      const metadata=JSON.stringify({schemaVersion:1,contactName:"Synthetic",interest,consent:{version:"qa-v1",acceptedAt:at}});
      await db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,status,created_at,updated_at,website_interest_json) VALUES(?,?,'PINO_HOUSE','PINO_HOUSE_WEB','PROGRAM_INTEREST','SUBMITTED',?,?,?)").bind(createCanonicalId(),id,at,at,metadata).run();
    }
    const query=async(global:boolean,program?:WebsiteProgramFilter,path?:WebsitePathFilter)=>{
      const scope=leadAggregateScopeSql({global,centerIds:[center]});
      const filter=websiteInterestPredicate(program,path);
      const rows=await db.prepare("SELECT l.id FROM acquisition_leads l WHERE ("+scope.sql+") AND ("+filter.sql+")").bind(...scope.args,...filter.args).all<{id:string}>();
      return rows.results.map(r=>r.id).sort();
    };
    expect(await query(true,"AFTERSCHOOL")).toEqual(ids.slice(0,3).sort());
    expect(await query(true,"AFTERSCHOOL","ART")).toEqual([ids[0]]);
    expect(await query(true,"AFTERSCHOOL","PIANO")).toEqual([]);
    expect(await query(true,"MYTIME","PIANO")).toEqual([ids[3]]);
    expect(await query(true,undefined,"ART")).toEqual([ids[0],ids[4]].sort());
    expect(await query(false,"AFTERSCHOOL")).toEqual([]);
    expect(await query(false,undefined,"ART")).toEqual([]);
    const globalScope={global:true,centerIds:[]};
    const centerScope={global:false,centerIds:[center]};
    const reader=new LeadHouseholdReadService(db,"synthetic-cursor-test-key-not-for-deployment",true);
    const legacy=new LeadHouseholdReadService(db,"synthetic-cursor-test-key-not-for-deployment");
    const list=await reader.list(globalScope,{q:"Synthetic",program:"AFTERSCHOOL"});
    expect(list.items.map(x=>x.id).sort()).toEqual(ids.slice(0,3).sort());
    expect(list.items[0]).toMatchObject({websiteSubmittedName:"Synthetic",websiteProgram:"AFTERSCHOOL",contactDisplayName:null,memberCount:0});
    const id=ids[0]!;
    const detail=await reader.get(globalScope,id);
    expect(detail.intents[0]?.websiteInterest).toMatchObject({schemaVersion:1,contactName:"Synthetic",interest:examples[0],consent:{version:"qa-v1",acceptedAt:at}});
    expect(detail.intents[0]).not.toHaveProperty("websiteInterestRaw");
    expect((await reader.history(globalScope,id)).items).toEqual(detail.intents);
    expect((await reader.list(centerScope,{q:"Synthetic",program:"AFTERSCHOOL"})).items).toEqual([]);
    await expect(reader.get(centerScope,id)).rejects.toMatchObject({httpStatus:404});
    await expect(reader.history(centerScope,id)).rejects.toMatchObject({httpStatus:404});
    expect((await legacy.list(globalScope,{program:"AFTERSCHOOL"})).items).toEqual([]);
    expect((await legacy.get(globalScope,id)).intents[0]).not.toHaveProperty("websiteInterest");
    const oldPage=await legacy.list(globalScope,{limit:1});
    await expect(reader.list(globalScope,{limit:1,cursor:oldPage.nextCursor!})).rejects.toMatchObject({httpStatus:400});
    await db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?)").bind(createCanonicalId(),id,JSON.stringify({centerId:center}),at,at).run();
    await expect(reader.get(centerScope,id)).rejects.toMatchObject({httpStatus:404});
    const mixed=await reader.get(globalScope,id);
    expect(mixed.centerId).toBeNull();
    expect(mixed.intents.some(i=>i.websiteInterest===null)).toBe(true);

  });
});

describe("PAP-2424 historical website metadata decoder", () => {
  const base = { schemaVersion: 1, contactName: "Synthetic QA", consent: { version: "historical-v1", acceptedAt: "2026-11-27T06:00:00.000Z" } };
  const after = { ...base, interest: { program: "AFTERSCHOOL", path: "little-piner", planSessions: 36 } };
  const mytime = { ...base, interest: { program: "MYTIME", activity: "piano", favoriteRef: "retired-catalog-entry" } };
  it("retains original submission metadata without current-policy reinterpretation", () => {
    expect(decodeWebsiteInterest(null)).toBeNull();
    expect(decodeWebsiteInterest(JSON.stringify(after))).toEqual(after);
    expect(decodeWebsiteInterest(JSON.stringify(mytime))).toEqual(mytime);
  });
  it("rejects malformed, unsupported or overposted stored data", () => {
    for (const raw of ["not-json", "{}", JSON.stringify({...after,schemaVersion:2}), JSON.stringify({...after,phone:"0900000000"}), JSON.stringify({...after,interest:{...after.interest,centerId:"synthetic"}}), JSON.stringify({...after,consent:{...after.consent,acceptedAt:"invalid"}}), JSON.stringify({...mytime,interest:{...mytime.interest,activity:"advice"}}), JSON.stringify({...after,contactName:"x".repeat(2049)})]) {
      expect(() => decodeWebsiteInterest(raw)).toThrow("Stored website interest metadata is invalid");
    }
  });
});
