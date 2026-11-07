import test from "node:test";
import assert from "node:assert/strict";
import { stagingStarterDiagnostic } from "../src/transport/bo/pinoria-starter-error-diagnostic";

const path="pinoria/selfs/01a18140-10b8-70d3-ad6b-3e747a0cddea/set/starter";
void test("PAP-1591 only Staging exact Starter path emits a diagnostic",()=>{
  const err=new Error("D1_ERROR: test");
  assert.equal(stagingStarterDiagnostic("production",path,"receipt",err),null);
  assert.equal(stagingStarterDiagnostic("dev",path,"receipt",err),null);
  for(const route of [path+"/extra",path.replace("/starter","/apply"),"pinoria/selfs/forged/set/starter"])
    assert.equal(stagingStarterDiagnostic("staging",route,"receipt",err),null);
  assert.deepEqual(stagingStarterDiagnostic("staging",path,"receipt",err),
    {requestId:"receipt",name:"Error",detail:"D1_ERROR: test"});
});
void test("PAP-1591 redacts UUIDs and credential-shaped secrets and limits length",()=>{
  const result=stagingStarterDiagnostic("staging",path,"req-123",
    new TypeError("DB failed for 01a18140-10b8-70d3-ad6b-3e747a0cddea token=abc123 cookie:secret " +"X".repeat(500)));
  assert.ok(result);
  assert.equal(result.name,"TypeError");
  assert.ok(result.detail.includes("<id>"));
  assert.ok(result.detail.includes("token=<redacted>"));
  assert.ok(result.detail.includes("cookie=<redacted>"));
  assert.ok(!result.detail.includes("abc123"));
  assert.ok(result.detail.length<=240);
});
void test("PAP-1591 never serializes raw throwable values",()=>{
  const result=stagingStarterDiagnostic("staging",path,"request",{"password":"secret"});
  assert.deepEqual(result,{requestId:"request",name:"object",detail:"object"});
});
