import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import assert from "node:assert/strict";
import {IssuedBillTableReadService,issuedBillTablePage} from "../src/modules/billing/application/issued-bill-table-read-service.ts";

const id=n=>`019a0000-0000-7000-8000-${String(n).padStart(12,"0")}`;
const center=id(1),other=id(2),payer=id(3),student=id(4),plan=id(5),at="2026-11-01T00:00:00.000Z";
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`
 CREATE TABLE bills(id TEXT PRIMARY KEY,payer_parent_user_id TEXT,created_at TEXT,updated_at TEXT,version INTEGER,currency TEXT,voided_at TEXT,bill_discount_minor INTEGER);
 CREATE TABLE bill_drafts(id TEXT PRIMARY KEY,center_id TEXT,payer_parent_user_id TEXT,status TEXT,issued_bill_id TEXT UNIQUE,version INTEGER);
 CREATE TABLE bill_items(bill_id TEXT,subscription_id TEXT UNIQUE,student_profile_id TEXT,product_plan_id TEXT,quantity INTEGER,unit_price_minor INTEGER,discount_amount_minor INTEGER);
 CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,product_plan_id TEXT,commercial_reference TEXT);
 CREATE TABLE payment_transactions(bill_id TEXT,version INTEGER,updated_at TEXT,status TEXT,voided_at TEXT,transaction_kind TEXT,amount_minor INTEGER,occurred_at TEXT);
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE parent_user_identity_view(id TEXT,person_id TEXT,display_name TEXT,status TEXT);
 CREATE TABLE student_profile_identity_view(id TEXT,person_id TEXT,display_name TEXT,status TEXT);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
 CREATE TABLE guardian_relationships(student_id TEXT,parent_user_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);
 CREATE TABLE bill_issue_authorizations(draft_id TEXT,bill_id TEXT,center_id TEXT);
 CREATE TABLE specialty_bill_items(bill_id TEXT);
 CREATE TABLE open_studio_walkin_bill_items(bill_id TEXT);
 `);
 let reads=0;
 const db={prepare(q){return {bind(...args){return {async all(){reads++;return {results:sql.prepare(q).all(...args)}}}}}}};
 const service=new IssuedBillTableReadService(db,()=>new Date("2026-11-02T00:00:00.000Z"));
 const bill=(n,discount=0)=>{const b=id(n);sql.prepare("INSERT INTO bills VALUES(?,?,?,?,1,'VND',NULL,?)").run(b,payer,at,at,discount);return b;};
 const line=(b,n,c=center,ref="bill:"+b)=>{let s=id(n);sql.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,?)").run(s,c,student,plan,ref);sql.prepare("INSERT INTO bill_items VALUES(?,?,?,?,1,1200,100)").run(b,s,student,plan);};
 const draft=(n,b=null,c=center)=>{sql.prepare("INSERT INTO bill_drafts VALUES(?,?,?,?,?,1)").run(id(n),c,payer,b?"ISSUED":"DRAFT",b);return id(n);};
 const payment=(b,kind,amount,status="CONFIRMED")=>sql.prepare("INSERT INTO payment_transactions VALUES(?,1,?,?,?, ?,?,?)").run(b,at,status,status==="VOID"?at:null,kind,amount,at);
 const page=(limit=100,after=null,scope=center,identity={parent:false,student:false})=>service.page(scope,{limit,after},identity);
 return {sql,bill,line,draft,payment,page,reads:()=>reads};
}
test("issued-only union deduplicates issued Draft, includes Sale, omits draft, foreign/unknown/mixed",async()=>{
 const f=fixture(),sale=f.bill(10,50),issued=f.bill(11),mixed=f.bill(12),foreign=f.bill(13),unknown=f.bill(14),special=f.bill(15);
 f.line(sale,100);f.line(sale,101);f.line(issued,102);f.draft(50,issued);f.draft(51);
 f.line(mixed,103);f.line(mixed,104,other);f.line(foreign,105,other);f.line(unknown,106,null);
 f.line(special,107);f.sql.prepare("INSERT INTO specialty_bill_items VALUES(?)").run(special);
 const r=await f.page();assert.equal(f.reads(),1);assert.equal(r.coverage,"CENTER_BOUND_ISSUED_SUBSCRIPTION_BILLS");
 assert.deepEqual(r.items.map(i=>i.billId),[issued,sale]);assert.equal(r.items[0].creationSource,"BILL_DRAFT");
 const row=r.items[1];assert.equal(row.draftId,null);assert.equal(row.freshness.draftVersion,null);assert.equal(row.creationSource,"INDEPENDENT_SALE");
 assert.equal(row.netAmountMinor,2150);assert.equal(row.subscriptionLineCount,2);assert.equal(row.distinctStudentCount,1);
 assert.deepEqual(row.payerDisplay,{state:"REDACTED",label:null});
 assert.deepEqual((await f.page(100,null,other)).items.map(x=>x.billId),[foreign]);
});
test("stable immutable cursor across equal timestamps, no missing or duplicate ids",async()=>{
 const f=fixture();for(let n=10;n<15;n++){const b=f.bill(n);f.line(b,n+100);}
 const seen=[];let cursor=null;
 do{const r=await f.page(2,cursor);seen.push(...r.items.map(x=>x.billId));cursor=r.nextCursor;assert.equal(r.hasMore,!!cursor);}while(cursor);
 assert.deepEqual(seen,[14,13,12,11,10].map(id));
 assert.throws(()=>issuedBillTablePage("billing?after="+encodeURIComponent("DRAFT~"+at+"~"+id(10))));
});
test("financial ledger with payments/refunds/void history and inconsistent balance fails closed",async()=>{
 const f=fixture(),b=f.bill(10);f.line(b,11);f.payment(b,"PAYMENT",1100);f.payment(b,"REFUND",100);f.payment(b,"PAYMENT",300,"VOID");
 let row=(await f.page()).items[0];assert.equal(row.status,"PARTIALLY_PAID");assert.equal(row.collectedAmountMinor,1000);assert.equal(row.balanceMinor,100);assert.equal(row.latestConfirmedPaymentAt,at);
 f.payment(b,"PAYMENT",100);row=(await f.page()).items[0];assert.equal(row.status,"PAID");
 f.payment(b,"PAYMENT",1);await assert.rejects(f.page(),{code:"BILLING_FINANCIAL_CONFLICT"});
});
test("separate identity scopes, verified relationship and canonical names only",async()=>{
 const f=fixture(),b=f.bill(10);f.line(b,11);
 f.sql.prepare("INSERT INTO centers VALUES(?,'active')").run(center);
 f.sql.prepare("INSERT INTO parent_user_identity_view VALUES(?,?,'Parent','ACTIVE')").run(payer,id(60));
 f.sql.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,'Student','ACTIVE')").run(student,id(61));
 f.sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);
 f.sql.prepare("INSERT INTO guardian_relationships VALUES(?,?,'ACTIVE',?,NULL)").run(student,payer,at);
 let r=(await f.page(100,null,center,{parent:false,student:true})).items[0];assert.equal(r.payerDisplay.state,"REDACTED");assert.equal(r.students[0].display.label,"Student");
 r=(await f.page(100,null,center,{parent:true,student:false})).items[0];assert.equal(r.payerDisplay.label,"Parent");assert.equal(r.students[0].display.state,"REDACTED");
 f.sql.exec("DELETE FROM student_center_affiliations");r=(await f.page(100,null,center,{parent:true,student:true})).items[0];assert.equal(r.payerDisplay.state,"REDACTED");assert.equal(r.students[0].display.state,"REDACTED");
 assert.equal(r.billId,b); // financial Center does not shift when affiliation changes
});
