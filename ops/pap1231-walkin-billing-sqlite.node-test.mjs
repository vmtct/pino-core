import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const migration=readFileSync(new URL("../migrations/0151_open_studio_walkin_billing.sql",import.meta.url),"utf8");
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE centers(id TEXT PRIMARY KEY);
 CREATE TABLE parent_users(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE parent_contact_identifiers(id TEXT PRIMARY KEY,parent_user_id TEXT,verified_at TEXT,retired_at TEXT);
 CREATE TABLE open_studio_parent_center_proofs(id TEXT PRIMARY KEY,parent_user_id TEXT,center_id TEXT,verified_contact_id TEXT,verified_at TEXT,revoked_at TEXT);
 CREATE TABLE bills(id TEXT PRIMARY KEY,payer_parent_user_id TEXT,currency TEXT,voided_at TEXT,bill_discount_minor INTEGER);
 CREATE TABLE bill_items(id TEXT,bill_id TEXT,quantity INTEGER,unit_price_minor INTEGER,discount_amount_minor INTEGER);
 CREATE TABLE specialty_bill_items(id TEXT,bill_id TEXT,quantity INTEGER,unit_price_minor INTEGER,discount_amount_minor INTEGER);
 CREATE TABLE payment_transactions(id TEXT PRIMARY KEY,bill_id TEXT,transaction_kind TEXT,amount_minor INTEGER,status TEXT);
 CREATE TRIGGER payment_transaction_confirmed_insert_guard BEFORE INSERT ON payment_transactions
 BEGIN SELECT 1; END;
 CREATE TRIGGER payment_transaction_void_financial_guard BEFORE UPDATE OF status ON payment_transactions
 BEGIN SELECT 1; END;`);
 db.exec(migration);
 for(const [table,id] of [["centers","center-a"],["centers","center-b"],["access_users","actor-a"]]){
  db.prepare("INSERT INTO "+table+"(id) VALUES(?)").run(id);
 }
 db.prepare("INSERT INTO parent_users VALUES('parent-a','ACTIVE')").run();
 db.prepare("INSERT INTO parent_contact_identifiers VALUES('contact-a','parent-a','2026-10-30T00:00:00.000Z',NULL)").run();
 db.prepare("INSERT INTO open_studio_parent_center_proofs VALUES('proof-a','parent-a','center-a','contact-a','2026-10-30T00:00:00.000Z',NULL)").run();
 db.prepare("INSERT INTO bills VALUES('bill-a','parent-a','VND',NULL,0)").run();
 return db;
}
const billItem=(db,{center="center-a",proof="proof-a",id="item-a"}={})=>db.prepare(
 "INSERT INTO open_studio_walkin_bill_items(id,bill_id,center_id,parent_user_id,parent_center_proof_id,path_code,child_name,created_by_user_id,created_at) VALUES(?,'bill-a',?,'parent-a',?,'AC',NULL,'actor-a','2026-10-31T00:00:00.000Z')"
).run(id,center,proof);
test("PAP-1231 migration applies and one 190k bill item is immutable, verified, same-Center",()=>{
 const db=fixture();
 try{
  assert.throws(()=>billItem(db,{center:"center-b"}),/OS_BILL_UNVERIFIED_CENTER/);
  billItem(db);
  assert.equal(db.prepare("SELECT unit_price_minor AS n FROM open_studio_walkin_bill_items").get().n,190000);
  assert.throws(()=>billItem(db,{id:"item-b"}),/UNIQUE constraint failed/);
  assert.throws(()=>db.prepare("DELETE FROM open_studio_walkin_bill_items WHERE id='item-a'").run(),/OS_BILL_ITEM_IMMUTABLE/);
 }finally{db.close()}
});
test("PAP-1231 canonical payment trigger limits walk-in charge and no extra payment",()=>{
 const db=fixture();
 try{
  billItem(db);
  db.prepare("INSERT INTO payment_transactions VALUES('txn-a','bill-a','PAYMENT',190000,'CONFIRMED')").run();
  assert.throws(()=>db.prepare("INSERT INTO payment_transactions VALUES('txn-b','bill-a','PAYMENT',1,'CONFIRMED')").run(),/BILLING_PAYMENT_EXCEEDS_BALANCE/);
  assert.equal(db.prepare("SELECT COALESCE(SUM(amount_minor),0) n FROM payment_transactions WHERE status='CONFIRMED'").get().n,190000);
  db.prepare("INSERT INTO payment_transactions VALUES('refund-a','bill-a','REFUND',190000,'CONFIRMED')").run();
  assert.throws(()=>db.prepare("INSERT INTO payment_transactions VALUES('refund-b','bill-a','REFUND',1,'CONFIRMED')").run(),/BILLING_REFUND_EXCEEDS_COLLECTED/);
 }finally{db.close()}
});
