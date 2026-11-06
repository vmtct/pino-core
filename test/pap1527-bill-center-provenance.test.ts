// PAP-1527 / PLT-BILL-HO: no guessed Center on historical Bills.
import {describe,expect,it,vi} from "vitest";
import {BillCenterProvenanceReader} from "../src/modules/billing/application/bill-center-provenance-reader";

const billId="019a01a1-1111-7000-8000-111111111111" as never;
const anotherBillId="019a01a1-1111-7000-8000-111111111112" as never;
const legacyId="019a01a1-1111-7000-8000-111111111113" as never;
const centerId="019a01a1-1111-7000-8000-222222222222";
describe("PAP-1527 strict issued Bill Center provenance",()=>{
 it("returns a Center only with consistent immutable Issue authority",async()=>{
  const all=vi.fn().mockResolvedValue({results:[{billId,centerId,centerName:"PINO Cần Thơ"}]});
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
    [],[{billId,centerId:"invalid",centerName:"PINO"}],
    [{billId,centerId,centerName:"  "}],
    [{billId,centerId,centerName:"PINO"},{billId,centerId,centerName:"Duplicate"}],
  ]){
    const reader=new BillCenterProvenanceReader({
      prepare:()=>({bind:()=>({all:()=>Promise.resolve({results})})}),
    } as never);
    expect(await reader.lookup(billId)).toEqual({state:"UNAVAILABLE",centerId:null,centerName:null});
  }
 });
 it("uses one bounded prepared query for a whole HO Bill page, never N+1",async()=>{
  const all=vi.fn().mockResolvedValue({results:[
    {billId,centerId,centerName:"PINO Cần Thơ"},
    {billId:anotherBillId,centerId,centerName:"PINO Cần Thơ"},
  ]});
  const bind=vi.fn().mockReturnValue({all}),prepare=vi.fn().mockReturnValue({bind});
  const reader=new BillCenterProvenanceReader({prepare} as never);
  const page=await reader.lookupBatch([billId,anotherBillId,legacyId]);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(bind).toHaveBeenCalledWith(billId,anotherBillId,legacyId);
  expect(page.get(billId)?.state).toBe("VERIFIED");
  expect(page.get(anotherBillId)?.state).toBe("VERIFIED");
  expect(page.get(legacyId)).toEqual({state:"UNAVAILABLE",centerId:null,centerName:null});
 });
 it("denies invalid batch IDs and does not query for an empty page",async()=>{
  const prepare=vi.fn(),reader=new BillCenterProvenanceReader({prepare} as never);
  expect((await reader.lookupBatch([])).size).toBe(0);
  await expect(reader.lookupBatch(["invalid" as never])).rejects.toThrow("BILL_ORIGIN_BATCH_INVALID");
  await expect(reader.lookupBatch(Array.from({length:101},(_,i)=>(
    "019a01a1-1111-7000-8000-"+String(i).padStart(12,"0")
  ) as never))).rejects.toThrow("BILL_ORIGIN_BATCH_INVALID");
  expect(prepare).not.toHaveBeenCalled();
 });
});
