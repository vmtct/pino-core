import { env, SELF } from "cloudflare:test";
import { expect, it } from "vitest";
import { WebsiteSyntheticIntakeControlPlane } from "../src/transport/acquisition/synthetic-website-control-plane";
import type { SyntheticWebsiteRuntimeEnv } from "../src/transport/acquisition/synthetic-website-runtime";
import { createExecutionContext } from "cloudflare:test";

it("PAP-2424 named private RPC denies default fetch and missing staging config", async()=>{
  const req=()=>new Request("https://core.test/private/website/registration-interest",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"synthetic-qa-entrypoint"},body:JSON.stringify({})});
  const instance=new WebsiteSyntheticIntakeControlPlane(createExecutionContext(),env);
  expect((await instance.fetch()).status).toBe(404);
  expect((await instance.executePrivate(req(),"fixture-only-capability-".repeat(2))).status).toBe(503);
  const publicResponse=await SELF.fetch(req());
  expect(publicResponse.status).not.toBe(201);
});
it("PAP-2424 named RPC uses configured synthetic policy and denies foreign caller",async()=>{
  const phone="09"+String(new DataView(crypto.getRandomValues(new Uint8Array(4)).buffer).getUint32(0)%100000000).padStart(8,"0");
  const contactName="Synthetic PAP2424 entrypoint";
  const capability="fixture-only-capability-".repeat(2);
  const key=crypto.randomUUID();
  const calls:string[]=[];
  // The fixture deliberately overrides the generated disabled deployment flag; runtime config remains unchanged.
  const config:Omit<Env,"WEBSITE_SYNTHETIC_ENABLED"> & SyntheticWebsiteRuntimeEnv={...env,APP_ENV:"staging",WEBSITE_SYNTHETIC_ENABLED:"true",WEBSITE_SYNTHETIC_CAPABILITY:capability,
    WEBSITE_SYNTHETIC_POLICY_JSON:JSON.stringify({consentVersion:"qa-v1",rateKey:"qa-entrypoint",contacts:[{phone,names:[contactName]}],favoriteRefs:{acrylic:[],piano:[]}}),
    WEBSITE_SYNTHETIC_RATE_LIMIT:{limit:({key})=>{calls.push(key);return Promise.resolve({success:true});}}};
  const instance=new WebsiteSyntheticIntakeControlPlane(createExecutionContext(),config as Env);
  const req=()=>new Request("https://core.test/private/website/registration-interest",{method:"POST",headers:{"content-type":"application/json","idempotency-key":key},body:JSON.stringify({phone,contactName,interest:{program:"AFTERSCHOOL",path:"little-piner",planSessions:36},consent:{accepted:true,version:"qa-v1"}})});
  expect((await instance.executePrivate(req(),"wrong")).status).toBe(401);
  expect(calls).toEqual([]);
  const r=await instance.executePrivate(req(),capability);
  expect(r.status).toBe(201);
  expect(await r.json()).toEqual({data:{status:"SUBMITTED",nextStep:"MANUAL_CONTACT"}});
  expect(calls).toEqual(["website-synthetic:qa-entrypoint"]);
  expect((await instance.executePrivate(req(),capability)).status).toBe(201);
  const row=await env.DB.prepare("SELECT count(*) n FROM acquisition_intents i JOIN acquisition_leads l ON l.id=i.lead_id WHERE l.normalized_contact_value=?").bind(phone).first<{n:number}>();
  expect(row?.n).toBe(1);
});
