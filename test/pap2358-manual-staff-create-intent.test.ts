// PAP-2358 · amended record-only command.
import { describe, expect, it } from "vitest";
import { normalizeManualStaffCreateIntent } from "../src/app/manual-staff-create-intent";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
const centerId=parseCanonicalId<"center">("018f0000-0000-7000-8000-000000000001");
const base={name:"Synthetic Staff",phone:"0912345678",email:"staff@example.invalid",centerId};
describe("PAP-2358 Inactive record-only intent",()=>{
 it("accepts exact profile without account or status intent",()=>{
  expect(normalizeManualStaffCreateIntent(base)).toMatchObject({profile:{centerId,email:base.email}});
  expect(normalizeManualStaffCreateIntent(base)).not.toHaveProperty("login");
 });
 it.each([{login:null},{login:{password:"synthetic-only-password"}},{role:"staff"},{roleId:centerId},{status:"active"},{status:"inactive"},{accessState:"NOT_PROVISIONED"},{password:"synthetic-only-password"},{permissions:[]}])("rejects superseded or smuggled fields",extra=>{
  expect(()=>normalizeManualStaffCreateIntent({...base,...extra})).toThrowError(expect.objectContaining({httpStatus:400}));
 });
});
