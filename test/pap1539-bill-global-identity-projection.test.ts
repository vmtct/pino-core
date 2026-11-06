// PAP-1539 / PAP-1362 / PLT-BILL-HO — explicit HO GLOBAL Bill PII proof.
import {describe,expect,it} from "vitest";
import {BillGlobalIdentityProjection} from "../src/modules/billing/application/bill-global-identity-projection";

const at="2026-11-06T07:00:00.000Z";
const user="019a01a1-1111-7000-8000-111111111111" as never;
const billId="019a01a1-1111-7000-8000-222222222222";
const payer="019a01a1-1111-7000-8000-333333333333";
const student="019a01a1-1111-7000-8000-444444444444";
const bill=()=>({bill:{id:billId,payerParentUserId:payer},
 items:[{studentProfileId:student}]} as never);
const proof={billId,payerId:payer,parentName:"Parent A",
 studentId:student,studentName:"Student B"};
function fixture(hasGrant:boolean,rows:unknown[]){
 const sqls:string[]=[];
 const db={prepare:(sql:string)=>{
  sqls.push(sql);
  return {bind:()=>({
   first:()=>Promise.resolve(hasGrant?{authorized:1}:null),
   all:()=>Promise.resolve({results:rows}),
  })};
 }};
 return {subject:new BillGlobalIdentityProjection(db as never),sqls};
}
describe("PAP-1539 HO Founder independent Global subject identity",()=>{
 it("fails closed with Founder-only/billing.view-only (no independent GLOBAL grant)",async()=>{
  const {subject,sqls}=fixture(false,[proof]);
  const output=await subject.project(user,[bill()],at);
  expect(output.get(billId)?.payerDisplay).toEqual({state:"REDACTED",label:null});
  expect(output.get(billId)?.students[0]?.display).toEqual({state:"REDACTED",label:null});
  expect(sqls).toHaveLength(1);
  expect(sqls[0]).toContain("SELECT 1 authorized");
 });
 it("allows only explicitly granted and canonical Issue/Guardian/Center linked subjects",async()=>{
  const {subject,sqls}=fixture(true,[proof]);
  const output=await subject.project(user,[bill()],at);
  expect(output.get(billId)?.payerDisplay).toEqual({state:"VERIFIED",label:"Parent A"});
  expect(output.get(billId)?.students[0]?.display).toEqual({state:"VERIFIED",label:"Student B"});
  const sql=sqls.find(s=>s.includes("SELECT DISTINCT b.id billId"))??"";
  expect(sql).toContain("bill_issue_authorizations ia");
  expect(sql).toContain("d.status='ISSUED'");
  expect(sql).toContain("b.payer_parent_user_id=d.payer_parent_user_id");
  expect(sql).toContain("student_center_affiliations sca");
  expect(sql).toContain("sca.center_id=ia.center_id");
  expect(sql).toContain("gr.status='ACTIVE'");
  expect(sql).toContain("gr.effective_from<=?");
  expect(sql).toContain("gr.effective_until_exclusive>?");
  expect(sql).not.toContain("INSERT");
  expect(sql).not.toContain("UPDATE");
 });
 it("never displays unrelated or mismatched Bill/payee/Student evidence",async()=>{
  for(const rows of [[],
   [{...proof,billId:"019a01a1-1111-7000-8000-555555555555"}],
   [{...proof,payerId:"019a01a1-1111-7000-8000-666666666666"}],
   [{...proof,studentId:"019a01a1-1111-7000-8000-777777777777"}],
  ]){
   const {subject}=fixture(true,rows);
   const output=await subject.project(user,[bill()],at);
   expect(output.get(billId)?.payerDisplay.state).toBe("REDACTED");
   expect(output.get(billId)?.students[0]?.display.state).toBe("REDACTED");
  }
 });
 it("redacts null, whitespace, overlength or control-character labels",async()=>{
  for(const name of [null,""," wrong","wrong ","x".repeat(161),"name\nsecret"]){
   const {subject}=fixture(true,[{...proof,parentName:name,studentName:name}]);
   const output=await subject.project(user,[bill()],at);
   expect(output.get(billId)?.payerDisplay.state).toBe("REDACTED");
   expect(output.get(billId)?.students[0]?.display.state).toBe("REDACTED");
  }
 });
 it("rejects invalid time and bounded page overflow before any SQL",async()=>{
  const {subject,sqls}=fixture(true,[]);
  await expect(subject.project(user,[bill()],"2026-11-06")).rejects.toThrow("HO_BILL_IDENTITY_SCOPE_INVALID");
  await expect(subject.project(user,Array.from({length:101},()=>bill()),at))
   .rejects.toThrow("HO_BILL_IDENTITY_SCOPE_INVALID");
  expect(sqls).toHaveLength(0);
 });
});
