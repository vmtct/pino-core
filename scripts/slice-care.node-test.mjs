import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as lib from "./slice-care-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/slice-care.mjs");
function store() {
 const p=join(mkdtempSync(join(tmpdir(),"pino-care-history-")),"records.json");
 writeFileSync(p,JSON.stringify({schemaVersion:1,records:{"PSP-HOME":{featureCode:"PSP-HOME",featureId:"piner-home-scene",domain:"PINER_SPACE",state:"ACTIVE",projectCode:"PRJ-PSP",projectName:"Piner",repo:"vmtct/pino-web",branch:"historical/feature",leaseHours:12,claimedAt:"2026-08-30T00:00:00Z",lastHeartbeatAt:"2026-08-30T00:00:00Z"}}}));
 return p;
}
function cli(...args){return spawnSync(process.execPath,[script,...args],{cwd:root,encoding:"utf8"});}
test("legacy Care query includes all pages rather than updated-last-100",()=>{
 assert.match(lib.careIssuesEndpoint({careRepository:"vmtct/pino-core"}),/per_page=100/);
 assert.match(readFileSync(join(root,"scripts/slice-care-lib.mjs"),"utf8"),/--paginate.*--slurp/);
});
test("legacy read library exposes no write or lease mutations",()=>{
 for(const fn of ["claimCare","heartbeatCare","releaseCare","waitForCareMutation","careMutationVisible"])assert.equal(lib[fn],undefined,fn);
});
test("historical list/status remain read-only facts",()=>{
 const path=store(), before=readFileSync(path,"utf8");
 const ls=cli("list","--store",path,"--json");
 assert.equal(ls.status,0,ls.stderr);
 assert.equal(JSON.parse(ls.stdout)[0].featureCode,"PSP-HOME");
 const s=cli("status","--feature","PSP-HOME","--store",path,"--json");
 assert.equal(s.status,0,s.stderr);
 assert.equal(JSON.parse(s.stdout).semanticAuthority,"NONE_LEGACY_FACTS_ONLY");
 assert.equal(JSON.parse(s.stdout).status,"STALE");
 assert.equal(readFileSync(path,"utf8"),before);
});
test("all historical Care command mutations fail before touching disk or GitHub",()=>{
 const path=store(), before=readFileSync(path,"utf8");
 for(const command of ["claim","heartbeat","release","reclaim","transfer"]){
   const r=cli(command,"--feature","PSP-HOME","--project","PRJ-PSP","--store",path);
   assert.equal(r.status,2,command);assert.match(r.stderr,/RETIRED_CARE_MUTATION/);
 }
 assert.equal(readFileSync(path,"utf8"),before);
});
