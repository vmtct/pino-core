import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migration = file => readFileSync(new URL("../migrations/" + file, import.meta.url), "utf8");
const id = n => "019d1000-0001-7000-8000-" + String(n).padStart(12,"0");

function seededLegacyRegistration(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);");
 db.exec(migration("0066_workforce_staff_registration_requests.sql"));
 db.exec(migration("0075_workforce_staff_registration_local_password.sql"));
 db.prepare("INSERT INTO access_users(id) VALUES(?)").run(id(900));
 db.prepare("INSERT INTO workforce_staff_members(id) VALUES(?)").run(id(901));
 const staff = db.prepare(`INSERT INTO workforce_staff_registration_requests(
  id,status,display_label,email_normalized,mobile,pii_ciphertext,pii_key_version,
  government_id_last4,bank_account_last4,pending_email_key,submitted_at,reviewed_at,
  reviewed_by_user_id,approved_staff_member_id,approved_access_user_id,rejection_reason,version,
  password_hash,password_salt,password_kdf,password_iterations,password_pepper_version)
  VALUES(?,'APPROVED',? ,? ,? ,?,1,'6789','1234',NULL,'2026-01-01','2026-01-02',?,?,?,NULL,2,?,?,?,?,1)`);
 const doc=db.prepare(`INSERT INTO workforce_staff_registration_documents(
  id,registration_request_id,document_kind,side,object_key,mime_type,byte_size,
  sha256,etag,created_at) VALUES(?,?,'government_id',?,?,'image/jpeg',128,?,'etag','2026-01-01')`);
 const review=db.prepare(`INSERT INTO workforce_staff_registration_review_commands(
  id,registration_request_id,command_type,idempotency_key_hash,request_fingerprint,
  result_json,created_by_user_id,request_id,created_at)
  VALUES(?,?,'APPROVE',?,?,?,?,'request','2026-01-02')`);
 const reservation=db.prepare(`INSERT INTO workforce_staff_registration_upload_reservations(
  registration_request_id,status,intake_settings_version,front_object_key,back_object_key,
  created_at,updated_at,finalized_at)
  VALUES(?,'FINALIZED',1,? ,?,'2026-01-01','2026-01-02','2026-01-02')`);
 for(let i=1;i<=37;i++){
   const rid=id(i),email="synthetic-"+i+"@pino.invalid";
   staff.run(rid,"Synthetic "+i,email,"0900000000","v1."+("a".repeat(90)),
     id(900),id(901),id(900),"A".repeat(43),"B".repeat(22),"PBKDF2_SHA256",120000);
   doc.run(id(100+i),rid,"front","front-"+i,"a".repeat(64));
   doc.run(id(200+i),rid,"back","back-"+i,"b".repeat(64));
   review.run(id(300+i),rid,i.toString(16).padStart(64,"a"),String(i).padStart(64,"b"),
     '{"status":"APPROVED"}',id(900));
   reservation.run(rid,"front-"+i,"back-"+i);
 }
 assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
 return db;
}
test("0143 migrates 37 approved records, 74 attached documents, 37 reviews and reservations without FK loss",()=>{
 const db=seededLegacyRegistration();
 try{
  db.exec("BEGIN IMMEDIATE");
  db.exec(migration("0143_optional_staff_registration_pii.sql"));
  db.exec("COMMIT");
  for(const [table,count] of [
    ["workforce_staff_registration_requests",37],
    ["workforce_staff_registration_documents",74],
    ["workforce_staff_registration_review_commands",37],
    ["workforce_staff_registration_upload_reservations",37],
  ]) assert.equal(db.prepare("SELECT count(*) n FROM "+table).get().n,count,table);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  const retained=db.prepare("SELECT status,version,password_hash FROM workforce_staff_registration_requests WHERE id=?").get(id(1));
  assert.equal(retained.status,"APPROVED");
  assert.equal(retained.version,2);
  assert.equal(retained.password_hash,"A".repeat(43));
  const columns=db.prepare("PRAGMA table_info(workforce_staff_registration_requests)").all();
  for(const name of ["mobile","pii_ciphertext","government_id_last4","bank_account_last4"]){
    assert.equal(columns.find(c=>c.name===name)?.notnull,0,name+" optional");
  }
  const now="2026-10-27";
  const insert=db.prepare(`INSERT INTO workforce_staff_registration_requests(
    id,status,display_label,email_normalized,mobile,pii_ciphertext,pii_key_version,
    government_id_last4,bank_account_last4,pending_email_key,submitted_at)
    VALUES(?,'PENDING','Minimal',?,NULL,NULL,1,NULL,NULL,?,?)`);
  insert.run(id(500),"minimal@pino.invalid","minimal@pino.invalid",now);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  assert.throws(()=>insert.run(id(501),"minimal@pino.invalid","minimal@pino.invalid",now));
  assert.throws(()=>db.exec("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized) VALUES('invalid','PENDING','x',NULL)"));
 }finally{db.close();}
});
