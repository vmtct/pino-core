// PAP-1406 / PAP-1409 / PAP-220 — synthetic SQLite schema negatives.
// This is NOT a populated Staging D1 clone rehearsal or runtime E2E receipt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const sql = readFileSync(new URL("../migrations/0168_workforce_staff_center_registration.sql", import.meta.url), "utf8");
const id = n => String(n).repeat(8) + "-" + String(n).repeat(4) + "-7" + String(n).repeat(3) + "-8" + String(n).repeat(3) + "-" + String(n).repeat(12);
const centerA=id("1"), centerB=id("2"), staffA=id("3"), actor=id("4");
const time="2026-11-05T00:00:00.000Z";
const sha="a".repeat(64), otherSha="b".repeat(64);

function fixture() {
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY); CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);");
  db.prepare("INSERT INTO centers(id) VALUES(?),(?)").run(centerA,centerB);
  db.prepare("INSERT INTO access_users(id) VALUES(?)").run(actor);
  db.prepare("INSERT INTO workforce_staff_members(id) VALUES(?)").run(staffA);
  db.exec("CREATE TABLE workforce_staff_registration_requests (id TEXT PRIMARY KEY, status TEXT);");
  db.prepare("INSERT INTO workforce_staff_registration_requests VALUES(?,?)").run(id("6"),"APPROVED");
  db.exec(sql);
  return db;
}
function link(db, center=centerA, token=sha) {
  db.prepare("INSERT INTO workforce_staff_center_registration_links(center_id,token_sha256,created_at,updated_at) VALUES(?,?,?,?)")
    .run(center,token,time,time);
}
function apply(db, { request=id("5"), center=centerA, email="synthetic@example.invalid", status="PENDING", reviewer=null, staff=null, reason=null }={}) {
  db.prepare("INSERT INTO workforce_staff_center_registration_requests(id,center_id,status,display_label,email_normalized,consent_policy_version,consented_at,submitted_at,pending_email_key,reviewed_at,reviewed_by_user_id,approved_staff_member_id,rejection_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(request,center,status,"Synthetic Staff",email,"v1",time,time,status==="PENDING"?email:null,status==="PENDING"?null:time,reviewer,staff,reason);
}
test("0168 creates isolated Center schema and preserves historical global records",()=>{
  const db=fixture();
  assert.equal(db.prepare("SELECT count(*) n FROM workforce_staff_registration_requests").get().n,1);
  assert.equal(db.prepare("SELECT count(*) n FROM workforce_staff_center_registration_requests").get().n,0);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  const defs=db.prepare("PRAGMA table_info('workforce_staff_center_registration_requests')").all().map(x=>x.name);
  for (const prohibited of ["approved_access_user_id","password","pin","password_hash","role_ids"]) assert.ok(!defs.includes(prohibited));
  db.close();
});
test("one OFF-by-default link per Center, strict foreign key and unique SHA digest",()=>{
  const db=fixture();link(db);
  assert.equal(db.prepare("SELECT enabled FROM workforce_staff_center_registration_links WHERE center_id=?").get(centerA).enabled,0);
  assert.throws(()=>link(db,centerA,otherSha),/UNIQUE/);
  assert.throws(()=>link(db,centerB,sha),/UNIQUE/);
  assert.throws(()=>link(db,id("7"),otherSha),/FOREIGN KEY/);
  assert.throws(()=>link(db,centerB,"NOT_HEX"),/CHECK/);
  db.close();
});
test("pending uniqueness is Center-scoped; cross-Center applications coexist",()=>{
  const db=fixture();link(db);link(db,centerB,otherSha);
  apply(db);
  assert.throws(()=>apply(db,{request:id("7")}),/UNIQUE/);
  apply(db,{request:id("8"),center:centerB});
  assert.equal(db.prepare("SELECT count(*) n FROM workforce_staff_center_registration_requests WHERE status='PENDING'").get().n,2);
  assert.throws(()=>apply(db,{request:id("9"),center:centerA,email:"INVALID@EXAMPLE.INVALID"}),/CHECK/);
  db.close();
});
test("APPROVED requires Staff not Access; illegal review transitions fail closed",()=>{
  const db=fixture();link(db);
  assert.throws(()=>apply(db,{status:"APPROVED",reviewer:actor}),/CHECK/);
  apply(db,{status:"APPROVED",reviewer:actor,staff:staffA});
  assert.equal(db.prepare("SELECT approved_staff_member_id FROM workforce_staff_center_registration_requests").get().approved_staff_member_id,staffA);
  assert.throws(()=>apply(db,{request:id("7"),status:"REJECTED",reviewer:actor}),/CHECK/);
  apply(db,{request:id("7"),status:"REJECTED",reviewer:actor,reason:"Synthetic rejection"});
  assert.equal(db.prepare("SELECT count(*) n FROM workforce_staff_center_registration_requests").get().n,2);
  db.close();
});
test("links log unique versioned audit and exactly-once review receipt",()=>{
  const db=fixture();link(db);apply(db);
  const audit=db.prepare("INSERT INTO workforce_staff_center_registration_link_events(id,center_id,actor_user_id,previous_enabled,next_enabled,resulting_version,idempotency_key_hash,changed_at) VALUES(?,?,?,?,?,?,?,?)");
  audit.run(id("7"),centerA,actor,0,1,2,sha,time);
  assert.throws(()=>audit.run(id("8"),centerA,actor,1,0,2,otherSha,time),/UNIQUE/);
  const receipt=db.prepare("INSERT INTO workforce_staff_center_registration_review_commands(id,registration_request_id,command_type,idempotency_key_hash,request_fingerprint,result_json,created_by_user_id,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)");
  receipt.run(id("7"),id("5"),"APPROVE",sha,otherSha,'{"ok":true}',actor,"synthetic-trace",time);
  assert.throws(()=>receipt.run(id("8"),id("5"),"REJECT",otherSha,sha,'{}',actor,"other",time),/UNIQUE/);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  db.close();
});
test("private R2 documents cannot duplicate sides or refer to nonexistent requests",()=>{
  const db=fixture();link(db);apply(db);
  const doc=db.prepare("INSERT INTO workforce_staff_center_registration_documents(id,registration_request_id,document_kind,side,object_key,mime_type,byte_size,sha256,etag,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)");
  doc.run(id("7"),id("5"),"government_id","front","private/mock/front","image/jpeg",32,sha,"fixture",time);
  assert.throws(()=>doc.run(id("8"),id("5"),"government_id","front","private/mock/other","image/jpeg",32,otherSha,"fixture",time),/UNIQUE/);
  assert.throws(()=>doc.run(id("8"),id("9"),"government_id","back","private/mock/back","image/jpeg",32,otherSha,"fixture",time),/FOREIGN KEY/);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  db.close();
});

test("0168 Staging guard admits exact bytes only after actual 0167 ledger", async()=>{
  const { verifyStagingMigrationLedger } = await import("../scripts/staging-cd-guard.mjs");
  const prior="0167_bill_draft_issue_price_authority.sql";
  const target="0168_workforce_staff_center_registration.sql";
  const sources={
    [prior]:"CREATE TABLE mock_bill_predecessor(id TEXT);",
    [target]:sql,
  };
  const before=verifyStagingMigrationLedger({
    mode:"before",
    appliedNames:[prior],
    migrationSources:sources,
  });
  assert.equal(before.result,"PASS");
  assert.deepEqual(before.pending,[target]);
  const after=verifyStagingMigrationLedger({
    mode:"after",
    appliedNames:[prior,target],
    migrationSources:sources,
  });
  assert.equal(after.result,"PASS");
  assert.deepEqual(after.pending,[]);
  // Even a comment-only change cannot fall through generic additive DDL.
  assert.throws(()=>verifyStagingMigrationLedger({
    mode:"before",
    appliedNames:[prior],
    migrationSources:{...sources,[target]:sql+"\n-- drift"},
  }),/STAGING_CD_HOLD: requires exact Staff Center 0168 admission/);
  assert.throws(()=>verifyStagingMigrationLedger({
    mode:"before",
    appliedNames:["0166_bill_draft_workspace.sql"],
    migrationSources:{
      "0166_bill_draft_workspace.sql":"CREATE TABLE mock_previous(id TEXT);",
      [target]:sql,
    },
  }),/STAGING_CD_HOLD: requires exact Staff Center 0168 admission/);
});
