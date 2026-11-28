import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
test("PAP-2424 staging-only limiter is disabled and never commits secrets or policy",()=>{
  const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
  const stage=config.env.staging;
  assert.equal(stage.vars.WEBSITE_SYNTHETIC_ENABLED,"false");
  assert.deepEqual((stage.ratelimits??[]).filter(b=>b.name==="WEBSITE_SYNTHETIC_RATE_LIMIT"),[{name:"WEBSITE_SYNTHETIC_RATE_LIMIT",namespace_id:"2424",simple:{limit:10,period:60}}]);
  for(const e of [config,stage,config.env.production]){
    assert.equal(e.vars.WEBSITE_SYNTHETIC_CAPABILITY,undefined);
    assert.equal(e.vars.WEBSITE_SYNTHETIC_POLICY_JSON,undefined);
  }
  for(const e of [config,config.env.production]){
    assert.equal(e.vars.WEBSITE_SYNTHETIC_ENABLED,undefined);
    assert.equal((e.ratelimits??[]).some(b=>b.name==="WEBSITE_SYNTHETIC_RATE_LIMIT"),false);
  }
});
