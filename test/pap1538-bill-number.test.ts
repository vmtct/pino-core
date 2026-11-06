// PAP-1538 / PAP-1362 / PLT-BILL-HO — syntax and Center-local month only.
// Do not mistake these tests for concurrent Issue allocation or Staging E2E.
import {describe, expect, it} from "vitest";
import {formatIssuedBillNumber} from "../src/modules/billing/domain/bill-number";

const valid = {
  centerCode:"CT",
  issuedAt:new Date("2026-10-31T18:00:00.000Z"),
  centerTimeZone:"Asia/Ho_Chi_Minh",
  sequence:1,
};
describe("PAP-1538 canonical Bill number formatter",()=>{
  it("formats exactly the approved template with Center-local YYMM and minimum width",()=>{
    expect(formatIssuedBillNumber(valid)).toBe("BILL-CT-2611-0001");
    expect(formatIssuedBillNumber({...valid,sequence:9999})).toBe("BILL-CT-2611-9999");
    expect(formatIssuedBillNumber({...valid,sequence:10000})).toBe("BILL-CT-2611-10000");
  });
  it("uses the canonical Center timezone, not UTC or the viewer timezone",()=>{
    expect(formatIssuedBillNumber({...valid,centerTimeZone:"America/New_York"})).toBe("BILL-CT-2610-0001");
    expect(formatIssuedBillNumber({...valid,issuedAt:new Date("2026-10-31T16:59:59.999Z")})).toBe("BILL-CT-2610-0001");
  });
  it("fails closed for fabricated or malformed Center business codes",()=>{
    for(const centerCode of ["", "ct"," CT","CT ","CT--H","CT-","-CT","CT_2","not a center", "x".repeat(40)]){
      expect(()=>formatIssuedBillNumber({...valid,centerCode})).toThrow("BILL_NUMBER_CENTER_CODE_UNVERIFIED");
    }
  });
  it("rejects invalid Issue timestamp, timezone or nonpositive/unsafe sequence",()=>{
    expect(()=>formatIssuedBillNumber({...valid,issuedAt:new Date("no")})).toThrow("BILL_NUMBER_ISSUED_AT_INVALID");
    for(const centerTimeZone of ["", "Fake/Zone", " Asia/Ho_Chi_Minh"]){
      expect(()=>formatIssuedBillNumber({...valid,centerTimeZone})).toThrow("BILL_NUMBER_TIME_ZONE_INVALID");
    }
    for(const sequence of [0,-1,1.25,Number.NaN,Number.POSITIVE_INFINITY,Number.MAX_SAFE_INTEGER+1]){
      expect(()=>formatIssuedBillNumber({...valid,sequence})).toThrow("BILL_NUMBER_SEQUENCE_INVALID");
    }
  });
});
