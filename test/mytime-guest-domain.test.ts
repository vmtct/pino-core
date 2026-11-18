import { describe, expect, it } from "vitest";
import { emptyGuest, guestFingerprintInput, normalizeGuestPatch } from "../src/modules/identity/domain/mytime-guest";
const today="2026-11-18";
describe("PAP-2146 MyTime Guest primitive",()=>{
 it("accepts safe partial and explicit null",()=>{
  expect(normalizeGuestPatch({},today)).toEqual({});
  expect(normalizeGuestPatch({name:"  QA Guest  ",email:null},today)).toEqual({name:"QA Guest",email:null});
  expect({...emptyGuest,...normalizeGuestPatch({phone:" 0900000000 "},today)}).toEqual({...emptyGuest,phone:"0900000000"});
 });
 it("rejects downstream and immutable keys",()=>{
  for(const key of ["centerId","personId","status","piano","acrylic","lastVisit","createdBy","version","id"])
   expect(()=>normalizeGuestPatch({[key]:"x"},today)).toThrow();
 });
 it("accepts the two gender values and null; rejects unknown",()=>{
  for(const gender of ["MALE","FEMALE",null]) expect(normalizeGuestPatch({gender},today)).toEqual({gender});
  expect(()=>normalizeGuestPatch({gender:"OTHER"},today)).toThrow();
 });
 it("validates calendar dates without inferring entitlement",()=>{
  expect(normalizeGuestPatch({birthDate:"2000-02-29"},today)).toEqual({birthDate:"2000-02-29"});
  for(const birthDate of ["2001-02-29","2026-11-19","2026-1-01","1899-12-31","not a date"])
   expect(()=>normalizeGuestPatch({birthDate},today)).toThrow();
 });
 it("bounds supplied values and rejects invalid input types",()=>{
  for(const value of [null,[],{name:123},{email:"wrong"},{phone:"hello"},{note:"x".repeat(2001)},{name:"x".repeat(161)}])
   expect(()=>normalizeGuestPatch(value,today)).toThrow();
 });
 it("fingerprint ignores property insertion order, binds Center, target, command and CAS",()=>{
  const patch={name:"QA",phone:"0900000000"};
  const a=guestFingerprintInput("a","patch","id",1,patch);
  expect(a).toBe(guestFingerprintInput("a","patch","id",1,{phone:"0900000000",name:"QA"}));
  for(const other of [guestFingerprintInput("b","patch","id",1,patch),guestFingerprintInput("a","patch","other",1,patch),guestFingerprintInput("a","patch","id",2,patch),guestFingerprintInput("a","create",null,null,patch),guestFingerprintInput("a","patch","id",1,{...patch,email:null})])expect(other).not.toBe(a);
 });
});
