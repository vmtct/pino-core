// PAP-1527 / PAP-1362 / PLT-BILL-HO: independently proven PII in BO Center Bills.
import {describe,expect,it,vi} from "vitest";
import {BillTableIdentityProjection} from "../src/modules/billing/application/bill-table-identity-projection";

const at="2026-11-06T07:00:00.000Z";
const center="019a01a1-1111-7000-8000-111111111111" as never;
const user="019a01a1-1111-7000-8000-222222222222" as never;
const draft="019a01a1-1111-7000-8000-333333333333";
const parent="019a01a1-1111-7000-8000-444444444444";
const student="019a01a1-1111-7000-8000-555555555555";
const original=()=>({
 scopeCenterId:center,
 items:[{
  draftId:draft,payerParentUserId:parent,
  payerDisplay:{state:"REDACTED",label:null},
  students:[{studentProfileId:student,display:{state:"REDACTED",label:null}}],
 }],
});
const valid={draftId:draft,payerId:parent,parentName:"Phụ huynh A",
 studentId:student,studentName:"Học viên B"};
function harness(parentGrant:boolean,studentGrant:boolean,rows:unknown[]){
 const sqls:string[]=[];
 const db={prepare:(sql:string)=>{
  sqls.push(sql);
  return {bind:(...args:unknown[])=>{
   if(sql.includes("SELECT 1 allowed")){
    const key=args.at(-1);
    const allowed=key==="identity.parent_directory.view"?parentGrant:
      key==="student.profile.view"?studentGrant:false;
    return {first:()=>Promise.resolve(allowed?{allowed:1}:null)};
   }
   return {all:()=>Promise.resolve({results:rows})};
  }};
 }};
 return {reader:new BillTableIdentityProjection(db as never),sqls};
}
describe("PAP-1527 Core Bill subject identity privacy boundary",()=>{
 it("never queries subject names when neither independent Center permission exists",async()=>{
  const {reader,sqls}=harness(false,false,[valid]);
  const page=await reader.enrich(original() as never,user,center,at);
  expect(page.items[0]?.payerDisplay).toEqual({state:"REDACTED",label:null});
  expect(page.items[0]?.students[0]?.display).toEqual({state:"REDACTED",label:null});
  expect(sqls).toHaveLength(2);
  expect(sqls.every(sql=>sql.includes("SELECT 1 allowed"))).toBe(true);
 });
 it("displays real names ONLY on both explicit grants AND current row linkage",async()=>{
  const {reader,sqls}=harness(true,true,[valid]);
  const page=await reader.enrich(original() as never,user,center,at);
  expect(page.items[0]?.payerDisplay).toEqual({state:"VERIFIED",label:"Phụ huynh A"});
  expect(page.items[0]?.students[0]?.display).toEqual({state:"VERIFIED",label:"Học viên B"});
  const sql=sqls.find(s=>s.includes("SELECT DISTINCT d.id draftId"))??"";
  expect(sql).toContain("gr.status='ACTIVE'");
  expect(sql).toContain("gr.effective_from<=?");
  expect(sql).toContain("student_center_affiliations sca");
  expect(sql).toContain("sca.center_id=d.center_id");
  expect(sql).toContain("d.center_id=? AND d.id IN");
  expect(sql).toContain("bill_draft_items di");
  expect(sql).toContain("bill_issue_authorizations ia");
  expect(sql).toContain("ia.bill_id=d.issued_bill_id");
  expect(sql).toContain("b.payer_parent_user_id=d.payer_parent_user_id");
 });
 it("parent permission cannot disclose Student without independent student permission",async()=>{
  const {reader}=harness(true,false,[valid]);
  const page=await reader.enrich(original() as never,user,center,at);
  expect(page.items[0]?.payerDisplay.state).toBe("VERIFIED");
  expect(page.items[0]?.students[0]?.display).toEqual({state:"REDACTED",label:null});
 });
 it("student permission cannot disclose payer without independent parent permission",async()=>{
  const {reader}=harness(false,true,[valid]);
  const page=await reader.enrich(original() as never,user,center,at);
  expect(page.items[0]?.payerDisplay).toEqual({state:"REDACTED",label:null});
  expect(page.items[0]?.students[0]?.display.state).toBe("VERIFIED");
 });
 it("refuses unrelated, missing, inactive-guardian or foreign-Bill relation results",async()=>{
  for(const rows of [
   [],[{...valid,draftId:"019a01a1-1111-7000-8000-666666666666"}],
   [{...valid,payerId:"019a01a1-1111-7000-8000-777777777777"}],
   [{...valid,studentId:"019a01a1-1111-7000-8000-888888888888"}],
  ]){
   const {reader}=harness(true,true,rows);
   const page=await reader.enrich(original() as never,user,center,at);
   expect(page.items[0]?.payerDisplay.state).toBe("REDACTED");
   expect(page.items[0]?.students[0]?.display.state).toBe("REDACTED");
  }
 });
 it("never accepts malformed or control-character subject names",async()=>{
  for(const value of ["", " fake", "fake ", "x".repeat(161), "name\nsecret"]){
   const {reader}=harness(true,true,[{...valid,parentName:value,studentName:value}]);
   const page=await reader.enrich(original() as never,user,center,at);
   expect(page.items[0]?.payerDisplay.state).toBe("REDACTED");
   expect(page.items[0]?.students[0]?.display.state).toBe("REDACTED");
  }
 });
 it("fails closed for unexpected page Center or noncanonical timestamp",async()=>{
  const {reader,sqls}=harness(true,true,[valid]);
  await expect(reader.enrich(original() as never,user,"019a01a1-1111-7000-8000-999999999999" as never,at))
   .rejects.toThrow("BILL_IDENTITY_PROJECTION_SCOPE_INVALID");
  await expect(reader.enrich(original() as never,user,center,"2026-11-06"))
   .rejects.toThrow("BILL_IDENTITY_PROJECTION_SCOPE_INVALID");
  expect(sqls).toHaveLength(0);
 });
});
