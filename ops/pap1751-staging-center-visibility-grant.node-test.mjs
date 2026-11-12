// PAP-1751 / PAP-650: pure negative tests; never open Staging credentials or write D1.
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { validateExactRolePreflight } from "./pap1751-staging-center-visibility-grant.ts";

const src = readFileSync(new URL("./pap1751-staging-center-visibility-grant.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/pap1751-staging-center-visibility-grant.yml", import.meta.url), "utf8");
const role = {
  id: "01a1909e-ce91-7b01-aebc-62deb2f51fa9",
  role_key: "pap1243-tvlaunch-cantho-qa-staging", role_type: "custom",
  status: "active", updated_at: "2026-10-31T06:21:29.105Z",
};
const assignment = {
  id: "01a19b43-4a06-7ce2-a8f4-57e544e98517",
  scope_type: "CENTER", scope_id: "01a0b29a-3acd-7a18-a0f2-cf6016548ab5",
  status: "active", effective_from: "2026-11-02T07:57:20.774Z",
  effective_until: null, user_status: "active", staff_status: "active",
};
const instant = "2026-11-11T01:00:00.000Z";

test("only exact PAP-1243 Staff role, Center Cần Thơ, and inherited tv.launch pass", () => {
  assert.doesNotThrow(() => validateExactRolePreflight(role, [assignment], ["tv.launch"], instant));
});

test("fail closed for wrong role, role type, Center, extra/expired/inactive assignments", () => {
  assert.throws(() => validateExactRolePreflight({...role,id:"019d1000-0001-7000-8000-000000000001"},[assignment],["tv.launch"],instant), /UNEXPECTED_ROLE_IDENTITY/);
  assert.throws(() => validateExactRolePreflight({...role,role_type:"system"},[assignment],["tv.launch"],instant), /ROLE_NOT_ACTIVE_CUSTOM/);
  assert.throws(() => validateExactRolePreflight(role,[{...assignment,scope_type:"GLOBAL"}],["tv.launch"],instant), /CENTER_SCOPE_DRIFT/);
  assert.throws(() => validateExactRolePreflight(role,[{...assignment,scope_id:"019d1000-0001-7000-8000-000000000001"}],["tv.launch"],instant), /CENTER_SCOPE_DRIFT/);
  assert.throws(() => validateExactRolePreflight(role,[assignment,assignment],["tv.launch"],instant), /EXACTLY_ONE_ACTIVE_ASSIGNMENT/);
  assert.throws(() => validateExactRolePreflight(role,[{...assignment,effective_until:"2026-11-09T00:00:00.000Z"}],["tv.launch"],instant), /NOT_EFFECTIVE/);
  assert.throws(() => validateExactRolePreflight(role,[{...assignment,staff_status:"inactive"}],["tv.launch"],instant), /STAFF_IDENTITY_INACTIVE/);
  assert.throws(() => validateExactRolePreflight(role,[{...assignment,user_status:"inactive"}],["tv.launch"],instant), /STAFF_IDENTITY_INACTIVE/);
  assert.throws(() => validateExactRolePreflight(role,[assignment],["tv.launch","billing.manage"],instant), /PERMISSION_SET_DRIFT/);
  assert.throws(() => validateExactRolePreflight(role,[assignment],["pinoria.tv.visibility.list"],instant), /PERMISSION_SET_DRIFT/);
  assert.throws(() => validateExactRolePreflight(role,[],["tv.launch"],instant), /EXACTLY_ONE_ACTIVE_ASSIGNMENT/);
});

test("writer uses canonical Founder AccessService CAS and audit, never direct grant SQL", () => {
  assert.match(src,/AccessService/);
  assert.match(src,/access\.updateRole\(/);
  assert.match(src,/expectedUpdatedAt: role\.updated_at/);
  assert.match(src,/ACCESS_ROLE_UPDATED/);
  assert.match(src,/GLOBAL_FOUNDER_AUTHORITY_MISSING/);
  assert.match(src,/BASELINE_GRANTS = 124/);
  assert.match(src,/BASELINE_ASSIGNMENTS = 80/);
  assert.match(src,/GRANT_PAP1751_TV_VISIBILITY_LIST_TO_PAP1243_QA_CANTHO_STAGING_EXACT_ONE/);
  assert.match(src,/PINO_TARGET_ENV === "staging"/);
  assert.match(src,/productionMutation: false/);
  assert.doesNotMatch(src,/db\.prepare\(\s*[`"']\s*(?:INSERT|UPDATE|DELETE)\s+(?:INTO\s+|FROM\s+)?access_(?:role_permissions|role_assignments|roles)/i);
  assert.doesNotMatch(src,/node:child_process|spawn\(|execFileSync/);
});

test("manual release gate requires exact Main CI, official CD, Founder actor, D1 secret and serialized lease", () => {
  assert.match(workflow,/workflow_dispatch:/);
  assert.doesNotMatch(workflow,/types: \[opened\]|push:|pull_request:/);
  assert.match(workflow,/pino-core-staging-worker-mutation/);
  assert.match(workflow,/test "\$GITHUB_ACTOR" = "vmtct"/);
  assert.match(workflow,/test "\$GITHUB_REF" = "refs\/heads\/main"/);
  assert.match(workflow,/test "\$ADMISSION_INPUT" = "\$EXPECTED_ADMISSION"/);
  assert.match(workflow,/GRANT_PAP1751_TV_VISIBILITY_LIST_TO_PAP1243_QA_CANTHO_STAGING_EXACT_ONE/);
  assert.match(workflow,/head_sha=\$CORE_SHA/);
  assert.match(workflow,/Staging CD/);
  assert.match(workflow,/CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow,/PIN0_TARGET_ENV|PINO_TARGET_ENV: staging/);
  assert.match(workflow,/pap1751-staging-center-visibility-grant\.node-test\.mjs/);
  assert.doesNotMatch(workflow,/wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION|workflow_call/);
});
