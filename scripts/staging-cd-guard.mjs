#!/usr/bin/env node
// PAP-1045: fail-closed automatic staging migration admission.
// CLI: node scripts/staging-cd-guard.mjs before|after ledger.json migrations/ receipt.json
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

function fail(message) { throw new Error("STAGING_CD_HOLD: " + message); }

// PAP-1061: approval for a single, immutable, rehearsed three-table rebuild.
// Never add PRAGMA/INSERT/DROP TABLE/ALTER RENAME to the general additive allowlist.
export const PAP1061_0143_SHA256 = "f147d7a8aeb68cf9a601ccfd2fd0cfc290853e987988a218b906e3e7d8fcb11e";
const PAP1061_0143_FILE = "0143_optional_staff_registration_pii.sql";
const PAP1061_0142_LEDGER_HEAD = "0142_student_center_affiliations.sql";

export function verifyStagingMigrationLedger({ mode, appliedNames, migrationSources, approvedPAP1061Sha256 = null }) {
  if (!["before", "after"].includes(mode)) fail("invalid migration mode");
  if (!Array.isArray(appliedNames) || !migrationSources || typeof migrationSources !== "object") fail("invalid ledger/manifest");
  const files=Object.keys(migrationSources).sort();
  if (!files.length || files.some(name=>!/^[0-9]{4}_[a-z0-9_]+\.sql$/.test(name))) fail("invalid migration manifest");
  if (new Set(appliedNames).size !== appliedNames.length) fail("duplicate D1 ledger rows");
  if (appliedNames.length > files.length) fail("database ahead of source migrations");
  appliedNames.forEach((name,i) => {
    if (name !== files[i]) fail("non-prefix ledger divergence at " + (i+1) + ": " + name + " != " + files[i]);
  });
  const pending=files.slice(appliedNames.length);
  const allowed=[
    /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[a-z_]/i,
    /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[a-z_]/i,
    /^CREATE\s+VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?[a-z_]/i,
    /^DROP\s+TRIGGER\s+IF\s+EXISTS\s+pinoria_character_loadout_update_learner_guard$/i,
    /^ALTER\s+TABLE\s+[a-z_]\w*\s+ADD\s+COLUMN\s+[a-z_]/i
  ];
  for (const file of pending) {
    const contents=String(migrationSources[file]);
    if (file === PAP1061_0143_FILE) {
      const actualSha256=createHash("sha256").update(contents).digest("hex");
      if (pending.length !== 1 || appliedNames.at(-1) !== PAP1061_0142_LEDGER_HEAD ||
          actualSha256 !== PAP1061_0143_SHA256 ||
          approvedPAP1061Sha256 !== PAP1061_0143_SHA256) {
        fail("requires exact-hash PAP-1061 rehearsal admission: " + file);
      }
      continue;
    }
    const withoutComments=contents.replace(/\/\*[\s\S]*?\*\//g,"").replace(/^\s*--[^\n]*$/gm,"").trim();
    const statements=withoutComments.split(";").map(s=>s.trim()).filter(Boolean);
    if (!statements.length) fail("empty migration " + file);
    for(const statement of statements) {
      if (!allowed.some(regex=>regex.test(statement))) fail("requires explicit migration admission: " + file + ": " + statement.slice(0,90));
    }
  }
  if(mode==="after" && pending.length) fail("not all migrations applied: " + pending.join(","));
  const hash=createHash("sha256");
  for(const file of files) {
    hash.update(file+"\n"+createHash("sha256").update(String(migrationSources[file])).digest("hex")+"\n");
  }
  return {kind:"STAGING_CD_MIGRATION_GUARD",mode,
    ledgerHead:appliedNames.at(-1)??null,ledgerCount:appliedNames.length,
    sourceHead:files.at(-1),sourceCount:files.length,pending,
    manifestSha256:hash.digest("hex"),result:"PASS"};
}

function main() {
  const [mode,receiptPath,dir,outputPath]=process.argv.slice(2);
  if (!mode||!receiptPath||!dir) fail("expected before|after ledger.json migrations-dir [output.json]");
  const receipt=JSON.parse(readFileSync(receiptPath,"utf8"));
  if (!Array.isArray(receipt)||!receipt[0]?.success||!Array.isArray(receipt[0].results)) fail("untrusted D1 ledger response");
  const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")).map(n=>[n,readFileSync(join(dir,n),"utf8")]));
  const result=verifyStagingMigrationLedger({mode,appliedNames:receipt[0].results.map(r=>r.name),migrationSources:sources,
    approvedPAP1061Sha256:process.env.PAP1061_STAGING_0143_APPROVED_SHA256 || null});
  if (outputPath)writeFileSync(outputPath,JSON.stringify(result,null,2)+"\n");
  console.log(JSON.stringify(result));
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) main();
