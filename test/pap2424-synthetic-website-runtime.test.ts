import { expect, it } from "vitest";
import { projectSyntheticWebsiteWebPolicy, readSyntheticWebsiteRuntime, type SyntheticWebsiteRuntimeEnv } from "../src/transport/acquisition/synthetic-website-runtime";
const policy={consentVersion:"qa-v1",rateKey:"qa-service",contacts:[{phone:"0900000001",names:["Synthetic PAP2424"]}],favoriteRefs:{acrylic:["qa-art"],piano:[]}};
const env:SyntheticWebsiteRuntimeEnv={APP_ENV:"staging",WEBSITE_SYNTHETIC_ENABLED:"true",
  WEBSITE_SYNTHETIC_CAPABILITY:"fixture-only-capability-".repeat(2),WEBSITE_SYNTHETIC_POLICY_JSON:JSON.stringify(policy),
  WEBSITE_SYNTHETIC_RATE_LIMIT:{limit:()=>Promise.resolve({success:true})}};
it("PAP-2424 validates exact server-owned synthetic runtime config",()=>{
  const c=readSyntheticWebsiteRuntime(env);
  expect(c?.grant?.contacts.get("0900000001")?.has("Synthetic PAP2424")).toBe(true);
  expect(c?.policy?.favoriteRefs.acrylic.has("qa-art")).toBe(true);
  expect(c?.limiter).toBe(env.WEBSITE_SYNTHETIC_RATE_LIMIT);
});
it("PAP-2424 fails closed without all required staging configuration",()=>{
  const absentCapability={...env}; delete absentCapability.WEBSITE_SYNTHETIC_CAPABILITY; expect(readSyntheticWebsiteRuntime(absentCapability)).toBeNull();
  const absentLimiter={...env}; delete absentLimiter.WEBSITE_SYNTHETIC_RATE_LIMIT; expect(readSyntheticWebsiteRuntime(absentLimiter)).toBeNull();
  for(const changed of [{APP_ENV:"production"},{APP_ENV:"development"},{WEBSITE_SYNTHETIC_ENABLED:"false"},
    {WEBSITE_SYNTHETIC_CAPABILITY:"short"},
    {WEBSITE_SYNTHETIC_POLICY_JSON:"{"},{WEBSITE_SYNTHETIC_POLICY_JSON:"x".repeat(32769)}]) {
    expect(readSyntheticWebsiteRuntime({...env,...changed})).toBeNull();
  }
});
it("PAP-2424 rejects empty, noncanonical, duplicate or non-synthetic grants and malformed policy",()=>{
  for(const changed of [{contacts:[]},{contacts:[{phone:"+84900000001",names:["Synthetic QA"]}]},
    {contacts:[{phone:"0900000001",names:["Real contact"]}]},{contacts:[...policy.contacts,...policy.contacts]},
    {contacts:[{phone:"0900000001",names:["Synthetic QA","Synthetic QA"]}]},
    {rateKey:"0900 000 001"},{favoriteRefs:{acrylic:["a","a"],piano:[]}},{unknown:true},{consentVersion:""}]) {
    expect(readSyntheticWebsiteRuntime({...env,WEBSITE_SYNTHETIC_POLICY_JSON:JSON.stringify({...policy,...changed})})).toBeNull();
  }
});

it("PAP-2424 projects only the consent version and allowed favorites into the Web mapper", () => {
  const projected = projectSyntheticWebsiteWebPolicy(JSON.stringify(policy));
  expect(projected).toBe(JSON.stringify({
    consentVersion: policy.consentVersion,
    favoriteRefs: policy.favoriteRefs,
  }));
  expect(projected).not.toContain(policy.contacts[0]?.phone);
  expect(projected).not.toContain(policy.rateKey);
});

it("PAP-2424 rejects invalid Core grants or values beyond the Web mapper limits", () => {
  const countOverflow = Array.from({ length: 21 }, (_, i) => "ref-" + i);
  const encodedOverflow = Array.from({ length: 20 }, (_, i) =>
    String.fromCharCode(92).repeat(155) + i.toString());
  for (const changed of [
    { contacts: [] },
    { favoriteRefs: { acrylic: countOverflow, piano: [] } },
    { favoriteRefs: { acrylic: encodedOverflow, piano: encodedOverflow } },
  ]) {
    expect(projectSyntheticWebsiteWebPolicy(JSON.stringify({ ...policy, ...changed }))).toBeNull();
  }
});
