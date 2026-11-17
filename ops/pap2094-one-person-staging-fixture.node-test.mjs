import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const s=readFileSync(new URL("./pap2094-one-person-staging-fixture.ts",import.meta.url),"utf8");
const w=readFileSync(new URL("../.github/workflows/pap2094-one-person-staging-fixture.yml",import.meta.url),"utf8");
test("PAP-2094 exactly one distinct QA identities satisfy immutable PAP-1232 fixture admission",()=>{
 assert.match(s,/\["F"\]\.map/);
 assert.match(s,/\[QA PAP-1232\] PAP-2094 Starter Second Center Create /);
 assert.match(s,/\[QA PAP-1232\] PAP-2094 Starter Second Center Guardian /);
 assert.match(s,/@example\.invalid/);
 assert.match(s,/one-shot:v1:" \+ fixture\.suffix/);
 assert.match(s,/receipts\.length === 1/);
 assert.ok(s.indexOf("for (const f of FIXTURES)")<s.indexOf("for (const fixture of FIXTURES)"));
});
test("canonical service only and independent readbacks, zero Self, Starter and ACL writes",()=>{
 assert.match(s,/new StudentIntakeService\(db\)\.create\(context/);
 assert.match(s,/new StagingCenterAffiliationFixtureService\(db\)\.create\(context/);
 assert.match(s,/new PersonIdentityService\(db\)\.ensureForStudent\(context, studentId\)/);
 assert.match(s,/SELF_MUST_BE_ABSENT/);
 assert.match(s,/UNAUTHORIZED_COUNT_DELTA_/);
 assert.match(s,/BUSINESS_AUDIT_READBACK_MISSING/);
 assert.doesNotMatch(s,/db\.prepare\(\s*["''](?:INSERT|UPDATE|DELETE)/);
 assert.doesNotMatch(s,/PinoriaSelfService|ensureForPerson/);
});
test("Staging only; protected exact SHA and both serialization lanes",()=>{
 assert.match(s,/PINO_TARGET_ENV === "staging"/);
 assert.match(s,/PAP2094_FIXTURE_ADMISSION === ADMISSION/);
 assert.match(s,/GITHUB_ACTOR === "vmtct"/);
 assert.match(s,/0181_pinoria_starter_personal_slots\.sql/);
 assert.match(w,/workflow_dispatch:/);
 assert.doesNotMatch(w,/(^|\n)\s+(?:push|pull_request|schedule|workflow_run):/);
 assert.match(w,/group: pino-core-staging-d1-mutation/);
 assert.match(w,/group: pino-core-staging-worker-mutation/);
 assert.equal((w.match(/candidate-staging-deploy\.yml\/runs/g)||[]).length,2);
 assert.match(w,/CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
 assert.match(w,/actions\/upload-artifact@v4/);
 assert.doesNotMatch(w,/wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION/);
});
test("one-shot preflight and fail-safe do not overwrite consumed fixture",()=>{
 assert.match(s,/EXACT_QA_STUDENT_ALREADY_EXISTS_NO_RETRY/);
 assert.match(s,/QA_PARENT_EMAIL_ALREADY_EXISTS_NO_RETRY/);
 assert.match(s,/FAIL_SAFE_OR_PARTIAL_WRITE/);
 assert.doesNotMatch(s,/PAP1825|pap1825/);
});
test("PAP-2094 exact second Center only, preserved previous fixture",()=>{assert.match(s,/019d1000-0001-7000-8000-000000000001/);assert.match(s,/center.display_name === "Pinoria Staging Fixture"/);assert.doesNotMatch(s,/01a0b29a-3acd-7a18-a0f2-cf6016548ab5|PAP-2068/);assert.match(s,/EXACT_SECOND_CENTER_ONE_QA_STUDENT_GUARDIAN_PERSON_STAGING_ONLY/);assert.match(w,/EXACT_SECOND_CENTER_ONE_QA_STUDENT_GUARDIAN_PERSON_STAGING_ONLY/);});
