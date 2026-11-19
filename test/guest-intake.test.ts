import {describe,expect,it} from "vitest";
import {guestIntakeFingerprint,normalizeGuestIntake,readGuestCategory} from "../src/modules/identity/domain/guest-intake";
const today="2026-11-19";
const adult={category:"ADULT",name:" QA Adult ",gender:"MALE",phone:"0900000001"};
const parentUserId="019d2202-0000-7000-8000-000000000001";
const minor={category:"MINOR",name:"QA Minor",gender:"FEMALE",guardian:{parentUserId,relationship:"PARENT"}};
describe("PAP-2202 Guest intake domain (unwired)",()=>{
 it("normalizes adult and requires own phone",()=>{expect(normalizeGuestIntake(adult,today)).toMatchObject({name:"QA Adult",category:"ADULT",guardian:null});expect(()=>normalizeGuestIntake({...adult,phone:null},today)).toThrow();});
 it("accepts minor without own phone only with a canonical guardian reference",()=>{expect(normalizeGuestIntake(minor,today)).toMatchObject({phone:null,category:"MINOR",guardian:minor.guardian});for(const guardian of [null,{}, {parentUserId:"bad",relationship:"PARENT"},{parentUserId,relationship:"OTHER_BAD"}])expect(()=>normalizeGuestIntake({...minor,guardian},today)).toThrow();});
 it("does not silently infer adults",()=>{for(const value of [null,undefined,"UNKNOWN"])expect(readGuestCategory(value)).toBe("UNKNOWN");for(const category of [null,undefined,"UNKNOWN","adult"])expect(()=>normalizeGuestIntake({...adult,category},today)).toThrow();});
 it("rejects shadow identity, copied contact and extra consent fields",()=>{for(const key of ["studentId","personId","guardianPhone","guardianName","consent","brand","centerId"])expect(()=>normalizeGuestIntake({...minor,[key]:"x"},today)).toThrow();expect(()=>normalizeGuestIntake({...minor,guardian:{...minor.guardian,phone:"0900000000"}},today)).toThrow();});
 it("checks completeness and adult cannot carry a minor guardian link",()=>{for(const patch of [{name:" "},{gender:null},{guardian:minor.guardian}])expect(()=>normalizeGuestIntake({...adult,...patch},today)).toThrow();});
 it("preserves existing profile value rules",()=>{for(const patch of [{birthDate:"2027-01-01"},{phone:"wrong"},{email:"bad"}])expect(()=>normalizeGuestIntake({...adult,...patch},today)).toThrow();});
 it("new fingerprint stable across property order and binds category, guardian, center, version",()=>{const a=normalizeGuestIntake(minor,today),b=normalizeGuestIntake({...minor,guardian:{relationship:"PARENT",parentUserId}},today);const f=guestIntakeFingerprint("a","patch","id",1,a);expect(f).toBe(guestIntakeFingerprint("a","patch","id",1,b));for(const other of [guestIntakeFingerprint("b","patch","id",1,a),guestIntakeFingerprint("a","patch","id",2,a),guestIntakeFingerprint("a","patch","id",1,normalizeGuestIntake({...minor,guardian:{parentUserId,relationship:"GUARDIAN"}},today)),guestIntakeFingerprint("a","patch","id",1,normalizeGuestIntake(adult,today))])expect(other).not.toBe(f);});
});
