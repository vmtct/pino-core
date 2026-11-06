// PAP-1499 / Epic PAP-1097 — negative source guards and optional historical simulation.
// Optional private export test creates the 0168 ledger row ONLY in memory and
// MUST NOT be represented as a fresh post-0168 Cloudflare Staging export.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verify0169OnIsolatedDatabase, verify0169ExportBytes } from "./pap1499-0169-current-staging-clone-rehearsal.mjs";
const migration=readFileSync(fileURLToPath(new URL("../migrations/0169_pinoria_self_active_set_overlay.sql",import.meta.url)));
function small(name){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,applied_at TEXT)");
  db.prepare("INSERT INTO d1_migrations(name,applied_at) VALUES(?,?)").run(name,"2026-11-05 09:36:12");
  return db;
}
test("PAP-1499 current runner refuses old 0167 export",()=>{
  const db=small("0167_bill_draft_issue_price_authority.sql");
  try{assert.throws(()=>verify0169OnIsolatedDatabase(db,migration),/Source is not post-0168/)}
  finally{db.close()}
});
test("PAP-1499 current runner refuses unpopulated 0168-only synthetic ledger",()=>{
  const db=small("0168_workforce_staff_center_registration.sql");
  try{assert.throws(()=>verify0169OnIsolatedDatabase(db,migration),/Expected populated post-0168 schema/)}
  finally{db.close()}
});
test("PAP-1499 historical 0167 populated export plus simulated 0168 ledger is NOT a current snapshot",
  {skip:!process.env.PAP1499_HISTORICAL_0167_EXPORT},
  ()=>{
    const db=new DatabaseSync(":memory:");
    try{
      db.exec("PRAGMA foreign_keys=OFF");
      db.exec(readFileSync(process.env.PAP1499_HISTORICAL_0167_EXPORT).toString("utf8"));
      db.exec("PRAGMA foreign_keys=ON");
      const oldLedger=db.prepare("SELECT name FROM d1_migrations ORDER BY id").all();
      assert.equal(oldLedger.at(-1)?.name,"0167_bill_draft_issue_price_authority.sql");
      db.exec(readFileSync(fileURLToPath(new URL("../migrations/0168_workforce_staff_center_registration.sql",import.meta.url))).toString("utf8"));
      // Synthetic migration-bookkeeping in isolated SQLite only, never D1.
      db.prepare("INSERT INTO d1_migrations(name,applied_at) VALUES(?,?)")
        .run("0168_workforce_staff_center_registration.sql","2026-11-05 09:36:12");
      const result=verify0169OnIsolatedDatabase(db,migration);
      assert.equal(result.result,"PASS");
      assert.equal(result.liveD1Mutation,false);
      assert.ok(result.priorRowsPreserved>4000);
      assert.equal(result.newTablesEmpty,4);
      console.log("HISTORICAL_SYNTHETIC_POST0168_TEST_ONLY_NOT_CURRENT_STAGING");
    }finally{db.close()}
  });
