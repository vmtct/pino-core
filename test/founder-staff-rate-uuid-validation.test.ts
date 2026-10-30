import { describe, expect, it } from "vitest";
import {dispatchFounderStaffRate} from "../src/transport/founder/founder-staff-rate";
import {DomainError} from "../src/platform/errors/domain-error";
import {createFounderRequestContext} from "../src/app/request-context";

const validStaff="01a18a28-6d8e-7db7-acbb-a18a942a5e72";
const uuidV4="00000000-0000-4000-8000-000000000001";
const uuidUpper="01A18A28-6D8E-7DB7-ACBB-A18A942A5E72";
const validRate="01a18bb4-8a0b-7912-9b48-8e68304dc8d6";
const actor={actorType:"founder" as const,subject:"01a0b2aa-9e9e-7cb5-943f-110671d0da62",email:"synthetic@example.invalid"};
const context=createFounderRequestContext("staging",actor);
const env={APP_ENV:"staging"} as Env;
describe("PAP-1142 Founder staff-rate canonical route IDs",()=>{
 it("rejects UUIDv4 Staff for GET/POST with typed 400 instead of unhandled TypeError",async()=>{
  for(const method of ["GET","POST"]){
   await expect(dispatchFounderStaffRate(env,{method,path:`workforce/staff/${uuidV4}/compensation`},actor,context))
    .rejects.toMatchObject({name:"DomainError",httpStatus:400,category:"validation"});
  }
 });
 it("rejects UUIDv4 compensation ID for PATCH with typed 400",async()=>{
  await expect(dispatchFounderStaffRate(env,{method:"PATCH",path:`workforce/staff/${validStaff}/compensation/${uuidV4}`},actor,context))
   .rejects.toMatchObject({name:"DomainError",httpStatus:400});
 });
 it("never routes uppercase, malformed or invalid patterns as a rate write",async()=>{
  for(const id of [uuidUpper,"not-uuid","00000000-0000-0000-0000-000000000001"]){
   const out=dispatchFounderStaffRate(env,{method:"POST",path:`workforce/staff/${id}/compensation`},actor,context);
   if(id===uuidUpper||id==="not-uuid")expect(await out).toBeNull();
   else await expect(out).rejects.toBeInstanceOf(DomainError);
  }
 });
 it("keeps non-Staging access to the pilot route denied, before any D1 or financial access",async()=>{
  expect(await dispatchFounderStaffRate({APP_ENV:"production"} as Env,
   {method:"GET",path:`workforce/staff/${validStaff}/compensation`},actor,context))
   .toMatchObject({status:404});
 });
 it("preserves the existing valid UUIDv7 route matcher before service authorization",async()=>{
  // A canonical ID is no longer rejected by the new syntactic guard.
  // No D1 fixture is attached: downstream service startup must be reached.
  await expect(dispatchFounderStaffRate(env,{method:"GET",
    path:`workforce/staff/${validStaff}/compensation`},actor,context)).rejects.not.toMatchObject({httpStatus:400});
  expect(validRate).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
 });
});
