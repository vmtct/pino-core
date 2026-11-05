// PAP-220 / PAP-1406 — synthetic harness tests ONLY; never substitute for real Staging-clone receipt.
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {rehearseStaffCenter0168} from "./pap1406-staff-center-0168-staging-clone-rehearsal.mjs";

const sql = readFileSync(new URL("../migrations/0168_workforce_staff_center_registration.sql", import.meta.url));

function populatedSyntheticDump({predecessor=true,includeTarget=false,rows=true}={}) {
  const parts=[
    "CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL);",
    "INSERT INTO d1_migrations VALUES(1,'"+(predecessor?"0167_bill_draft_issue_price_authority.sql":"0166_bill_draft_workspace.sql")+"');",
    "CREATE TABLE centers(id TEXT PRIMARY KEY);",
    "CREATE TABLE access_users(id TEXT PRIMARY KEY);",
    "CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);",
    "CREATE TABLE workforce_staff_registration_requests(id TEXT PRIMARY KEY, status TEXT);",
    "INSERT INTO workforce_staff_registration_requests VALUES('legacy-id','APPROVED');",
  ];
  for(let i=0;i<251;i++){
    const name="test_legacy_"+i;
    parts.push("CREATE TABLE "+name+"(id INTEGER PRIMARY KEY, label TEXT);");
    if(rows) for(let j=0;j<5;j++)parts.push("INSERT INTO "+name+"(id,label) VALUES("+j+",'synthetic');");
  }
  if(includeTarget)parts.push("CREATE TABLE workforce_staff_center_registration_links(center_id TEXT PRIMARY KEY);");
  return Buffer.from(parts.join("\n"));
}

test("0168 safe in-memory rehearsal preserves all synthetic historic rows/schema and adds five empty tables",()=>{
  const result=rehearseStaffCenter0168(populatedSyntheticDump(),sql);
  assert.equal(result.result,"PASS");
  assert.equal(result.sourceLedgerHead,"0167_bill_draft_issue_price_authority.sql");
  assert.equal(result.historicalRowsPreserved,1257);
  assert.equal(result.newEmptyTables,5);
  assert.equal(result.foreignKeyViolationsBefore,0);
  assert.equal(result.foreignKeyViolationsAfter,0);
  assert.equal(result.integrityAfter,"ok");
});
test("rehearsal rejects missing predecessor 0167",()=>{
  assert.throws(()=>rehearseStaffCenter0168(populatedSyntheticDump({predecessor:false}),sql),/0167/);
});
test("rehearsal rejects partial/full prior 0168 schema",()=>{
  assert.throws(()=>rehearseStaffCenter0168(populatedSyntheticDump({includeTarget:true}),sql),/already exists/);
});
test("rehearsal rejects unpopulated or schema-only snapshots",()=>{
  assert.throws(()=>rehearseStaffCenter0168(populatedSyntheticDump({rows:false}),sql),/unpopulated/);
});
test("rehearsal fails closed on SQL byte drift",()=>{
  assert.throws(()=>rehearseStaffCenter0168(populatedSyntheticDump(),Buffer.concat([sql,Buffer.from("\n-- modified")])),/exact bytes changed/);
});
