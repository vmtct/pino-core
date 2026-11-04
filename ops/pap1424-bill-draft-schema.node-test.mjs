// PAP-1424 / PAP-1425: Node-only proof for reserved migration 0166.
// Works on disposable in-memory SQLite, no Staging/Production connections.
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";

const path=new URL("../migrations/0166_bill_draft_workspace.sql",import.meta.url);
const sql=readFileSync(path,"utf8");
const id=n=>"019a4000-0000-7000-8000-"+String(n).padStart(12,"0");
const at="2026-11-04T00:00:00.000Z";
const [center,parent,other,actor,student,plan,sub,draft,item,bill]=Array.from({length:10},(_,n)=>id(n+1));
const prepare=(db,sql,...params)=>db.prepare(sql).run(...params);

function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON");
 db.exec([
 "CREATE TABLE centers(id TEXT PRIMARY KEY)",
 "CREATE TABLE parent_users(id TEXT PRIMARY KEY)",
 "CREATE TABLE access_users(id TEXT PRIMARY KEY)",
 "CREATE TABLE student_profiles(id TEXT PRIMARY KEY)",
 "CREATE TABLE product_plans(id TEXT PRIMARY KEY)",
 "CREATE TABLE subscriptions(id TEXT PRIMARY KEY, student_profile_id TEXT, product_plan_id TEXT)",
 "CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT NOT NULL)",
 "CREATE TABLE guardian_relationships(parent_user_id TEXT,student_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT)",
 "CREATE TABLE bills(id TEXT PRIMARY KEY,payer_parent_user_id TEXT,currency TEXT,bill_discount_minor INTEGER,due_on TEXT,voided_at TEXT)",
 "CREATE TABLE bill_items(id TEXT PRIMARY KEY,bill_id TEXT,subscription_id TEXT UNIQUE,student_profile_id TEXT,product_plan_id TEXT,quantity INTEGER,unit_price_minor INTEGER,discount_amount_minor INTEGER,description_snapshot TEXT)"
 ].join(";\n")+";");
 db.exec(sql);
 for(const [table,k] of [["centers",center],["parent_users",parent],["parent_users",other],["access_users",actor],["student_profiles",student],["product_plans",plan]])prepare(db,"INSERT INTO "+table+"(id) VALUES(?)",k);
 prepare(db,"INSERT INTO subscriptions(id,student_profile_id,product_plan_id) VALUES(?,?,?)",sub,student,plan);
 prepare(db,"INSERT INTO student_center_affiliations(student_profile_id,center_id) VALUES(?,?)",student,center);
 prepare(db,"INSERT INTO guardian_relationships(parent_user_id,student_id,status,effective_from,effective_until_exclusive) VALUES(?,?,?,? ,NULL)",parent,student,"ACTIVE","2026-01-01T00:00:00.000Z");
 return db;
}
function createDraft(db,k=draft,who=parent,key="a".repeat(64)){
 prepare(db,"INSERT INTO bill_drafts(id,center_id,payer_parent_user_id,created_by_user_id,updated_by_user_id,idempotency_key_hash,request_fingerprint,created_at,updated_at,due_on) VALUES(?,?,?,?,?,?,?,?,?,?)",
  k,center,who,actor,actor,key,"b".repeat(64),at,at,"2026-11-10");
}
function addItem(db,k=item,owner=draft){
 prepare(db,"INSERT INTO bill_draft_items(id,bill_draft_id,subscription_id,student_profile_id,product_plan_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?,?,?,?)",
  k,owner,sub,student,plan,3900000,100000,"12 weeks Art",at,at);
}
function issueDraft(db){
 prepare(db,"UPDATE bill_drafts SET status='ISSUED',issued_bill_id=?,issued_by_user_id=?,issued_at=?,updated_at=?,version=version+1 WHERE id=? AND version=1",
  bill,actor,at,at,draft);
}
test("0166 runs after full Core migration history without altering issued ledger triggers",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON");
 const names=readdirSync(new URL("../migrations/",import.meta.url)).filter(n=>/^[0-9]{4}_.+\.sql$/.test(n)&&n<="0166_bill_draft_workspace.sql").sort();
 assert.equal(names.at(-1),"0166_bill_draft_workspace.sql");
 assert.ok(names.includes("0165_workforce_global_shift_templates.sql"));
 for(const name of names){
  db.exec("BEGIN");
  try{db.exec(readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8"));db.exec("COMMIT");}
  catch(error){db.exec("ROLLBACK");throw new Error("Migration failure: "+name,{cause:error});}
 }
 const present=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('bills','bill_items','bill_drafts','bill_draft_items','specialty_bill_items','open_studio_walkin_bill_items') ORDER BY name").all().map(x=>x.name);
 assert.deepEqual(present,["bill_draft_items","bill_drafts","bill_items","bills","open_studio_walkin_bill_items","specialty_bill_items"]);
 const triggers=db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all().map(x=>x.name);
 for(const name of ["bill_update_guard","bill_item_update_guard","bill_draft_issue_guard","bill_draft_item_delete_guard"])assert.ok(triggers.includes(name),name);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 db.close();
});
test("Draft permits line corrections but blocks deletion, payer switch and premature Issue",()=>{
 const db=fixture();createDraft(db);addItem(db);
 prepare(db,"UPDATE bill_draft_items SET unit_price_minor=3850000,discount_amount_minor=50000 WHERE id=?",item);
 assert.equal(db.prepare("SELECT unit_price_minor FROM bill_draft_items WHERE id=?").get(item).unit_price_minor,3850000);
 assert.throws(()=>prepare(db,"UPDATE bill_drafts SET payer_parent_user_id=?,version=version+1 WHERE id=?",other,draft),/BILL_DRAFT_INVALID_UPDATE/);
 assert.throws(()=>prepare(db,"UPDATE bill_drafts SET center_id=?,version=version+1 WHERE id=?",id(21),draft),/BILL_DRAFT_INVALID_UPDATE/);
 assert.throws(()=>prepare(db,"DELETE FROM bill_drafts WHERE id=?",draft),/BILL_DRAFT_HISTORY_IMMUTABLE/);
 assert.throws(()=>issueDraft(db),/BILL_DRAFT_ISSUE_WRONG_BILL|FOREIGN KEY/);
 assert.equal(db.prepare("SELECT status FROM bill_drafts WHERE id=?").get(draft).status,"DRAFT");
 assert.throws(()=>addItem(db),/UNIQUE/);
 prepare(db,"DELETE FROM bill_draft_items WHERE id=?",item);
 assert.equal(db.prepare("SELECT count(*) n FROM bill_draft_items").get().n,0);
 db.close();
});
test("Draft items fail closed on incorrect Center and Issue detects Center transfer",()=>{
 const db=fixture();createDraft(db);
 prepare(db,"UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?",id(20),student);
 assert.throws(()=>addItem(db),/BILL_DRAFT_ITEM_CENTER_MISMATCH/);
 prepare(db,"UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?",center,student);
 addItem(db);
 prepare(db,"INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,due_on,voided_at) VALUES(?,?,'VND',0,'2026-11-10',NULL)",bill,parent);
 prepare(db,"INSERT INTO bill_items(id,bill_id,subscription_id,student_profile_id,product_plan_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot) VALUES(?,?,?,?,?,1,?,?,?)",
   id(11),bill,sub,student,plan,3900000,100000,"12 weeks Art");
 prepare(db,"UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?",id(20),student);
 assert.throws(()=>issueDraft(db),/BILL_DRAFT_ISSUE_CENTER_MISMATCH/);
 assert.equal(db.prepare("SELECT status FROM bill_drafts WHERE id=?").get(draft).status,"DRAFT");
 prepare(db,"UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?",center,student);
 issueDraft(db);
 assert.equal(db.prepare("SELECT status FROM bill_drafts WHERE id=?").get(draft).status,"ISSUED");
 db.close();
});
test("Draft line requires current parent guardian authority even when Center matches",()=>{
 const db=fixture();
 createDraft(db,id(13),other,"c".repeat(64));
 assert.throws(()=>addItem(db,id(14),id(13)),/BILL_DRAFT_ITEM_GUARDIAN_MISMATCH/);
 createDraft(db); 
 prepare(db,"UPDATE guardian_relationships SET status='INACTIVE' WHERE parent_user_id=?",parent);
 assert.throws(()=>addItem(db),/BILL_DRAFT_ITEM_GUARDIAN_MISMATCH/);
 prepare(db,"UPDATE guardian_relationships SET status='ACTIVE',effective_until_exclusive=? WHERE parent_user_id=?",at,parent);
 assert.throws(()=>addItem(db),/BILL_DRAFT_ITEM_GUARDIAN_MISMATCH/);
 db.close();
});
test("Issue re-checks current parent guardian proof after a Draft was created",()=>{
 const db=fixture();createDraft(db);addItem(db);
 prepare(db,"INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,due_on,voided_at) VALUES(?,?,'VND',0,'2026-11-10',NULL)",bill,parent);
 prepare(db,"INSERT INTO bill_items(id,bill_id,subscription_id,student_profile_id,product_plan_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot) VALUES(?,?,?,?,?,1,?,?,?)",id(11),bill,sub,student,plan,3900000,100000,"12 weeks Art");
 prepare(db,"UPDATE guardian_relationships SET status='INACTIVE' WHERE parent_user_id=?",parent);
 assert.throws(()=>issueDraft(db),/BILL_DRAFT_ISSUE_GUARDIAN_MISMATCH/);
 assert.equal(db.prepare("SELECT status FROM bill_drafts WHERE id=?").get(draft).status,"DRAFT");
 prepare(db,"UPDATE guardian_relationships SET status='ACTIVE' WHERE parent_user_id=?",parent);
 issueDraft(db);
 assert.equal(db.prepare("SELECT status FROM bill_drafts WHERE id=?").get(draft).status,"ISSUED");
 db.close();
});
test("Issue requires exact immutable Bill/items; issued Draft cannot be edited or removed",()=>{
 const db=fixture();createDraft(db);addItem(db);
 prepare(db,"INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,due_on,voided_at) VALUES(?,?,'VND',0,'2026-11-10',NULL)",bill,other);
 assert.throws(()=>issueDraft(db),/BILL_DRAFT_ISSUE_WRONG_BILL/);
 prepare(db,"DELETE FROM bills WHERE id=?",bill);
 prepare(db,"INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,due_on,voided_at) VALUES(?,?,'VND',0,'2026-11-10',NULL)",bill,parent);
 prepare(db,"INSERT INTO bill_items(id,bill_id,subscription_id,student_profile_id,product_plan_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot) VALUES(?,?,?,?,?,1,?,?,?)",
  id(11),bill,sub,student,plan,3900000,90000,"12 weeks Art");
 assert.throws(()=>issueDraft(db),/BILL_DRAFT_ISSUE_ITEMS_MISMATCH/);
 prepare(db,"UPDATE bill_items SET discount_amount_minor=100000 WHERE bill_id=?",bill);
 issueDraft(db);
 assert.equal(db.prepare("SELECT status FROM bill_drafts WHERE id=?").get(draft).status,"ISSUED");
 assert.throws(()=>prepare(db,"UPDATE bill_draft_items SET unit_price_minor=1 WHERE id=?",item),/BILL_DRAFT_ITEM_NOT_EDITABLE/);
 assert.throws(()=>prepare(db,"DELETE FROM bill_draft_items WHERE id=?",item),/BILL_DRAFT_ITEM_NOT_EDITABLE/);
 assert.throws(()=>prepare(db,"UPDATE bill_drafts SET status='DRAFT',version=version+1 WHERE id=?",draft),/BILL_DRAFT_INVALID_UPDATE/);
 assert.throws(()=>prepare(db,"DELETE FROM bill_drafts WHERE id=?",draft),/BILL_DRAFT_HISTORY_IMMUTABLE/);
 assert.throws(()=>addItem(db,id(12)),/BILL_DRAFT_ITEM_NOT_EDITABLE/);
 createDraft(db,id(13),parent,"c".repeat(64));
 assert.throws(()=>addItem(db,id(14),id(13)),/BILL_DRAFT_ITEM_ALREADY_BILLED/);
 db.close();
});
