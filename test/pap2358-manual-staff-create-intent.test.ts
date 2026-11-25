// PAP-2358 · WFM-STAFF. Synthetic command/replay boundary.
import { describe, expect, it } from "vitest";
import { normalizeManualStaffCreateIntent, manualStaffLoginReplayEvidence } from "../src/app/manual-staff-create-intent";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
const id=<K extends string>(n:number)=>parseCanonicalId<K>("018f0000-0000-7000-8000-"+String(n).padStart(12,"0"));
const base={name:"Synthetic Staff",phone:"0912345678",email:"staff@example.invalid",centerId:id<"center">(1)};
const password="synthetic-test-only-123";
const input=()=>{const x=normalizeManualStaffCreateIntent({...base,login:{password}});return {actorUserId:id<"access_user">(2),profile:x.profile,login:x.login!,roleId:id<"access_role">(3),idempotencyKey:"synthetic-key",pepper:"synthetic-test-pepper-only-123456789"};};
describe("PAP-2358 login intent",()=>{
 it("defaults to record only and derives login email",()=>{
  expect(normalizeManualStaffCreateIntent(base).login).toBeNull();
  expect(normalizeManualStaffCreateIntent({...base,login:{password,email:" STAFF@EXAMPLE.INVALID "}}).login).toEqual({email:base.email,password});
 });
 it.each([{password,email:"other@example.invalid"},{password:"short"},{password:"a".repeat(129)},{password,roleId:id(4)},{password,scope:"GLOBAL"},false])("rejects malformed login without reflecting secret",login=>{
  expect(()=>normalizeManualStaffCreateIntent({...base,login})).toThrowError(expect.objectContaining({httpStatus:400}));
 });
 it("returns stable keyed evidence for exact intent; binds key, actor, role and password",async()=>{
  const x=input(),first=await manualStaffLoginReplayEvidence(x);
  expect(await manualStaffLoginReplayEvidence(x)).toEqual(first);
  expect(first.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(first)).not.toContain(password);
  for(const change of [{idempotencyKey:"another"},{actorUserId:id<"access_user">(5)},{roleId:id<"access_role">(6)},{login:{...x.login,password:"another-synthetic-secret"}},{pepper:"different-synthetic-pepper-123456789"}]){
   expect((await manualStaffLoginReplayEvidence({...x,...change})).fingerprint).not.toBe(first.fingerprint);
  }
 });
 it("fails closed on missing key material",async()=>{
  await expect(manualStaffLoginReplayEvidence({...input(),pepper:undefined})).rejects.toMatchObject({httpStatus:503});
 });
});
