import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import assert from "node:assert/strict";
import {subscriptionBillRelation} from "../src/modules/billing/application/subscription-bill-relation.ts";
const id=n=>`019a0000-0000-7000-8000-${String(n).padStart(12,"0")}`;
const center=id(1),other=id(2),sub=id(3),bill=id(4),student=id(5),plan=id(6),item=id(7);
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE bills(id TEXT PRIMARY KEY);
 CREATE TABLE bill_items(id TEXT PRIMARY KEY,bill_id TEXT,subscription_id TEXT,student_profile_id TEXT,product_plan_id TEXT,quantity INTEGER,unit_price_minor INTEGER,discount_amount_minor INTEGER,description_snapshot TEXT);
 CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,product_plan_id TEXT,commercial_reference TEXT);
 CREATE TABLE bill_drafts(issued_bill_id TEXT,center_id TEXT,status TEXT);
 CREATE TABLE specialty_bill_items(bill_id TEXT);
 CREATE TABLE open_studio_walkin_bill_items(bill_id TEXT);`);
 const db={prepare(q){return {bind(...args){return {async all(){return {results:sql.prepare(q).all(...args)}}}}}}};
 sql.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,?)").run(sub,center,student,plan,"bill:"+bill);
 sql.prepare("INSERT INTO bills VALUES(?)").run(bill);
 const line=()=>sql.prepare("INSERT INTO bill_items VALUES(?,?,?,?,?,2,1200,100,'Item')").run(item,bill,sub,student,plan);
 return {sql,line,read:(c=center,s=sub)=>subscriptionBillRelation(db,c,s)};
}
test("reverse exact line and own amount, distinguish empty from denied",async()=>{
 const f=fixture();assert.deepEqual((await f.read()).items,[]);
 f.line();const r=await f.read();assert.equal(r.subscriptionId,sub);assert.equal(r.scopeCenterId,center);
 assert.deepEqual(r.items,[{itemId:item,billId:bill,subscriptionId:sub,quantity:2,unitPriceMinor:1200,discountAmountMinor:100,netItemAmountMinor:2300,descriptionSnapshot:"Item"}]);
 await assert.rejects(f.read(other),{code:"PLATFORM_NOT_FOUND"});
});
test("mixed or contradictory sale relation is an error, not empty",async()=>{
 const f=fixture();f.line();f.sql.prepare("UPDATE subscriptions SET commercial_reference=? WHERE id=?").run("bill:"+id(99),sub);
 await assert.rejects(f.read(),{code:"BILLING_FINANCIAL_CONFLICT"});
});
test("issued Draft relation remains authorized solely for corresponding Center",async()=>{
 const f=fixture();f.line();f.sql.prepare("UPDATE subscriptions SET commercial_reference=NULL WHERE id=?").run(sub);
 f.sql.prepare("INSERT INTO bill_drafts VALUES(?,?,'ISSUED')").run(bill,center);
 assert.equal((await f.read()).items[0].billId,bill);
 f.sql.prepare("UPDATE bill_drafts SET center_id=?").run(other);
 await assert.rejects(f.read(),{code:"BILLING_FINANCIAL_CONFLICT"});
});
