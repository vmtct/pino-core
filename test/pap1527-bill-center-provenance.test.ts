// PAP-1527 / PLT-BILL-HO: no guessed Center on historical Bills.
import {describe,expect,it,vi} from "vitest";
import {BillCenterProvenanceReader} from "../src/modules/billing/application/bill-center-provenance-reader";

const billId="019a01a1-1111-7000-8000-111111111111" as never;
const centerId="019a01a1-1111-7000-8000-222222222222";
describe("PAP-1527 strict issued Bill Center provenance",()=>{
 it("returns a Center only with consistent immutable Issue authority",async()=>{
  const all=vi.fn().mockResolvedValue({results:[{centerId,centerName:"PINO Cần Thơ"}]});
  const bind=vi.fn().mockReturnValue({all});
  const prepare=vi.fn().mockReturnValue({bind});
  const reader=new BillCenterProvenanceReader({prepare} as never);
  expect(await reader.lookup(billId)).toEqual({state:"VERIFIED",centerId,centerName:"PINO Cần Thơ"});
  expect(bind).toHaveBeenCalledWith(billId);
  const sql=prepare.mock.calls[0]?.[0] as string;
  expect(sql).toContain("bill_issue_authorizations");
  expect(sql).toContain("d.issued_bill_id=a.bill_id");
  expect(sql).toContain("d.center_id=a.center_id");
  expect(sql).toContain("b.payer_parent_user_id=d.payer_parent_user_id");
  expect(sql).toContain("bill_items bi");
  expect(sql).not.toContain("student_center_affiliations");
  expect(sql).not.toContain("guardian_relationships");
 });
 it("fails closed for legacy, ambiguous or malformed Center proof",async()=>{
  for(const results of [
    [],[{centerId:"invalid",centerName:"PINO"}],
    [{centerId,centerName:"  "}],
    [{centerId,centerName:"PINO"},{centerId,centerName:"Duplicate"}],
  ]){
    const reader=new BillCenterProvenanceReader({
      prepare:()=>({bind:()=>({all:async()=>({results})})}),
    } as never);
    expect(await reader.lookup(billId)).toEqual({state:"UNAVAILABLE",centerId:null,centerName:null});
  }
 });
});
