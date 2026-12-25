import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {validateClosingAdmissionEnvironment} from "./pap3015-closing-staging-identities.ts";
const valid={PAP3015_STAGING_PERMISSION_ADMISSION:"RECONCILE_PAP3015_STAGING_EXACT_FOUR_CLOSING_IDENTITIES_ONLY",PINO_TARGET_ENV:"staging",GITHUB_ACTIONS:"true",GITHUB_ACTOR:"vmtct",GITHUB_TRIGGERING_ACTOR:"vmtct",GITHUB_REF:"refs/heads/main",GITHUB_REPOSITORY:"vmtct/pino-core",CORE_SHA:"a".repeat(40),CLOUDFLARE_API_TOKEN:"synthetic-not-a-token"};
test("PAP-3015 manual admission wrapper rejects every absent or altered admission field before DB access",()=>{
 assert.equal(validateClosingAdmissionEnvironment(valid).sha,valid.CORE_SHA);
 for(const key of Object.keys(valid)){
  const absent={...valid};delete absent[key];assert.throws(()=>validateClosingAdmissionEnvironment(absent),/GUARDED_STAGING_ADMISSION_REQUIRED/);
  assert.throws(()=>validateClosingAdmissionEnvironment({...valid,[key]:""}),/GUARDED_STAGING_ADMISSION_REQUIRED/);
 }
 for(const [key,value] of Object.entries({PINO_TARGET_ENV:"production",GITHUB_ACTOR:"other",GITHUB_TRIGGERING_ACTOR:"other",GITHUB_REF:"refs/heads/feature",GITHUB_REPOSITORY:"other/repo",CORE_SHA:"not-a-sha",PAP3015_STAGING_PERMISSION_ADMISSION:"generic"}))assert.throws(()=>validateClosingAdmissionEnvironment({...valid,[key]:value}),/GUARDED_STAGING_ADMISSION_REQUIRED/);
});
test("PAP-3015 workflow retains exact predecessor guards, dedicated Staging write secret and manual-only trigger",()=>{
 const w=readFileSync(new URL("../.github/workflows/pap3015-closing-staging-identities.yml",import.meta.url),"utf8");
 assert.match(w,/on:\r?\n  workflow_dispatch:/);
 assert.doesNotMatch(w,/^\s{2}(push|pull_request|schedule|workflow_call):/m);
 assert.equal((w.match(/test "\$GITHUB_ACTOR" = "vmtct"/g)??[]).length,2);
 assert.equal((w.match(/test "\$GITHUB_TRIGGERING_ACTOR" = "vmtct"/g)??[]).length,2);
 for(const x of ["pino-core-staging-worker-mutation","refs/heads/main","ci.yml/runs?head_sha=","candidate-staging-deploy.yml/runs?head_sha=","percentage == 100","a1eb92f1-66b8-4f03-a01b-73dfec1480f4","STAFF_PASSWORD_PEPPER","CLOUDFLARE_D1_STAGING_WRITE_TOKEN","pap3015-closing-identity-rehearsal.node-test.mjs","pap3015-closing-staging-identities.node-test.mjs","RECONCILE_PAP3015_STAGING_EXACT_FOUR_CLOSING_IDENTITIES_ONLY"])assert.ok(w.includes(x),x);
 assert.doesNotMatch(w,/CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN|pino-core-production|sync-permission-registry/);
});
