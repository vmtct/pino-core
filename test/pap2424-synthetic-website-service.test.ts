import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { executeSyntheticWebsiteService, type SyntheticWebsiteServiceConfig } from "../src/transport/acquisition/synthetic-website-service";
import { normalizeAcquisitionPhone } from "../src/modules/acquisition/domain/acquisition";

it("PAP-2424 private synthetic RPC rejects absent admission and uses fixed non-PII rate key", async () => {
  const phone = "09" + String(new DataView(crypto.getRandomValues(new Uint8Array(4)).buffer).getUint32(0) % 100000000).padStart(8,"0");
  const contactName = "Synthetic PAP2424 RPC";
  const capability = "synthetic-test-capability-".repeat(2);
  const keys: string[] = [];
  const config: SyntheticWebsiteServiceConfig = {
    enabled:true, serviceCapability:capability,
    grant:{rateKey:"qa-service",contacts:new Map([[normalizeAcquisitionPhone(phone),new Set([contactName])]])},
    policy:{consentVersion:"qa-v1",favoriteRefs:{acrylic:new Set(),piano:new Set()}},
    limiter:{limit:({key})=>{keys.push(key);return Promise.resolve({success:true});}},
  };
  const key = crypto.randomUUID();
  const req = () => new Request("https://fixture.invalid/private/website/registration-interest",{
    method:"POST",headers:{"content-type":"application/json","idempotency-key":key},
    body:JSON.stringify({phone,contactName,interest:{program:"MYTIME",activity:"advice"},consent:{accepted:true,version:"qa-v1"}}),
  });
  const run = (c:unknown=capability, cfg=config, e=env) => executeSyntheticWebsiteService(e,req(),c,cfg);
  expect((await run(capability,{...config,enabled:false})).status).toBe(503);
  expect((await run(capability,{...config,limiter:undefined})).status).toBe(503);
  expect((await run(capability,{...config,serviceCapability:undefined})).status).toBe(503);
  expect((await run(capability,config,{...env,APP_ENV:"production"})).status).toBe(503);
  expect((await run("wrong")).status).toBe(401);
  expect(keys).toEqual([]);
  expect((await run(capability,{...config,limiter:{limit:()=>Promise.resolve({success:false})}})).status).toBe(429);
  expect((await run(capability,{...config,limiter:{limit:()=>Promise.reject(new Error("private"))}})).status).toBe(503);
  const count = async () => (await env.DB.prepare("SELECT count(*) n FROM acquisition_intents i JOIN acquisition_leads l ON l.id=i.lead_id WHERE l.normalized_contact_value=?").bind(normalizeAcquisitionPhone(phone)).first<{n:number}>())?.n;
  expect(await count()).toBe(0);
  expect((await run()).status).toBe(201);
  expect((await run()).status).toBe(201);
  expect(keys).toEqual(["website-synthetic:qa-service","website-synthetic:qa-service"]);
  expect(await count()).toBe(1);
});
