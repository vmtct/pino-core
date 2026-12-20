import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {independentSaleBillCenterSql} from "../src/modules/billing/application/independent-sale-bill-center.ts";

const id=n=>`019a0000-0000-7000-8000-${String(n).padStart(12,"0")}`;
const a=id(1),b=id(2),bill=id(3),student=id(4),plan=id(5);
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec(`CREATE TABLE bills(id TEXT PRIMARY KEY);
 CREATE TABLE bill_items(bill_id TEXT,subscription_id TEXT,student_profile_id TEXT,product_plan_id TEXT);
 CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,product_plan_id TEXT,commercial_reference TEXT);
 CREATE TABLE bill_drafts(issued_bill_id TEXT);
 CREATE TABLE specialty_bill_items(bill_id TEXT);
 CREATE TABLE open_studio_walkin_bill_items(bill_id TEXT);`);
 db.prepare("INSERT INTO bills VALUES(?)").run(bill);
 const line=(n,center=a,ref="bill:"+bill,s=student,p=plan)=>{
  const sub=id(n);
  db.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,?)").run(sub,center,s,p,ref);
  db.prepare("INSERT INTO bill_items VALUES(?,?,?,?)").run(bill,sub,student,plan);
 };
 const read=()=>db.prepare(independentSaleBillCenterSql).get(bill)?.center_id??null;
 return {db,line,read};
}
test("one or multiple exact immutable same-Center lines admit only that Center",()=>{
 const f=fixture(); assert.equal(f.read(),null);
 f.line(10); assert.equal(f.read(),a);
 f.line(11); assert.equal(f.read(),a);
});
test("mixed, missing or contradictory ownership fails closed",()=>{
 for(const variant of ["mixed","null","missing","wrongRef","wrongStudent","wrongPlan"]){
  const f=fixture();f.line(10);
  if(variant==="mixed")f.line(11,b);
  if(variant==="null")f.line(11,null);
  if(variant==="missing")f.db.prepare("INSERT INTO bill_items VALUES(?,?,?,?)").run(bill,id(11),student,plan);
  if(variant==="wrongRef")f.line(11,a,"bill:"+id(99));
  if(variant==="wrongStudent")f.line(11,a,"bill:"+bill,id(99));
  if(variant==="wrongPlan")f.line(11,a,"bill:"+bill,student,id(99));
  assert.equal(f.read(),null,variant);
 }
});
test("Draft, Specialty and Walk-in overlap cannot enter independent Sale lane",()=>{
 for(const table of ["bill_drafts","specialty_bill_items","open_studio_walkin_bill_items"]){
  const f=fixture();f.line(10);
  f.db.prepare("INSERT INTO "+table+" VALUES(?)").run(bill);
  assert.equal(f.read(),null,table);
 }
});
