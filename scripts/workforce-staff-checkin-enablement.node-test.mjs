import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const fixture = readFileSync(new URL("../ops/workforce-staff-checkin-staging-fixture.ts", import.meta.url), "utf8");
const guards = readFileSync(new URL("../ops/workforce-staff-checkin-staging-guards.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/workforce-staff-checkin-cross-runtime-staging-e2e.yml", import.meta.url), "utf8");
const happyWorkflow = readFileSync(new URL("../.github/workflows/workforce-staff-checkin-core-happy-staging-e2e.yml", import.meta.url), "utf8");
const authority = readFileSync(new URL("./assert-wfm-staff-checkin-cross-runtime-staging-authority.sh", import.meta.url), "utf8");
const happyForwardGuard = readFileSync(new URL("./assert-wfm-staff-checkin-happy-forward-mutation-authority.sh", import.meta.url), "utf8");
const coreOwnedHappySpec = readFileSync(new URL("../ops/workforce-staff-checkin-core-happy-staging.spec.ts.txt", import.meta.url), "utf8");

test("staff check-in fixture owns identity, policy, and active assignment setup", () => {
  assert.match(fixture, /StaffPinoriaIdentityService/);
  assert.match(fixture, /resolveOrCreate\(context, actor\.staffMemberId\)/);
  assert.match(fixture, /FIXTURE_SOURCE_SCOPE = "WFM_STAFF_CHECKIN_V1"/);
  assert.match(fixture, /WORKFORCE_TIMEKEEPING_POLICY/);
  assert.match(fixture, /INSERT INTO workforce_shift_assignments/);
  assert.match(fixture, /WFM_STAFF_CHECKIN_EMAIL = "workforce-staff-checkin-staging-probe@pino\.invalid"/);
  assert.match(fixture, /STAGING_STAFF_CHECKIN_DEDICATED_USER_OWNERSHIP_DRIFT/);
  assert.match(fixture, /STAGING_STAFF_CHECKIN_DEDICATED_STAFF_OWNERSHIP_DRIFT/);
  assert.match(guards, /STAGING_STAFF_CHECKIN_DEDICATED_ACTOR_AUTHORITY_DRIFT/);
  const authorityIndex = fixture.indexOf("await ensureActorAuthority");
  const credentialIndex = fixture.indexOf("await reconcileDedicatedActorCredentialMaterial");
  assert(authorityIndex >= 0 && credentialIndex > authorityIndex, "credential reconciliation must follow authority isolation");
  assert.match(fixture, /stored_state === "DRAFT"/);
  assert.match(fixture, /policy-publish-v1/);
  assert.doesNotMatch(fixture, /DELETE FROM workforce_unscheduled_checkin_requests/);
});

test("dedicated GJ runner proves timekeeping and unified Staff presence", () => {
  assert.match(workflow, /GJ-WFM-STAFF-CHECKIN-01/);
  assert.match(workflow, /\/api\/workforce\/timekeeping\/check-in/);
  assert.match(workflow, /\/api\/pinoria-tv\/snapshot/);
  assert.match(workflow, /TIMEKEEPING_SESSION/);
  assert.match(workflow, /actorType=="STAFF"/);
  assert.match(workflow, /\/api\/workforce\/timekeeping\/check-out/);
  assert.match(workflow, /open session belongs to another Center/);
  assert.match(workflow, /assert-wfm-staff-checkin-cross-runtime-staging-authority\.sh/);
  assert.match(workflow, /assert_safe_window/);
  assert.match(workflow, /checkin_replay/);
  assert.match(workflow, /checkout_replay/);
  assert.match(workflow, /PINO_STAGING_STAFF_EMAIL: workforce-staff-checkin-staging-probe@pino\.invalid/);
  const loginPayloadIndex = workflow.indexOf("login_payload=");
  const loginRevalidateIndex = workflow.indexOf("\n          revalidate\n", loginPayloadIndex);
  const loginPostIndex = workflow.indexOf("login_code=", loginPayloadIndex);
  assert(loginPayloadIndex >= 0 && loginRevalidateIndex > loginPayloadIndex && loginPostIndex > loginRevalidateIndex,
    "live issue/staging authority must revalidate before Staff login POST");
  assert.match(workflow, /\[ "\$checkin_code" = "201" \]/);
  assert.match(workflow, /\[ "\$checkin_replay_code" = "201" \]/);
  assert.match(workflow, /\[ "\$checkout_code" = "201" \]/);
  assert.match(workflow, /\[ "\$checkout_replay_code" = "201" \]/);
  assert.doesNotMatch(workflow, /workforce-exception-staging-probe@pino\.invalid/);
  assert.doesNotMatch(workflow, /check-in-exceptions/);
});


test("Core-owned happy runner keeps credential custody in Core and runs guarded Core spec on exact Team app source", () => {
  assert.match(happyWorkflow, /\[GPT\] Workforce staff check-in core-owned happy staging E2E/);
  assert.match(happyWorkflow, /PINO_STAGING_STAFF_PASSWORD: \$\{\{ secrets\.PINO_STAGING_STAFF_PASSWORD \}\}/);
  assert.match(happyWorkflow, /repository: vmtct\/pino-team-os/);
  assert.match(happyWorkflow, /ref: \$\{\{ steps\.gate\.outputs\.team_sha \}\}/);
  assert.match(happyWorkflow, /CORE_FIXTURE_RUN_ID/);
  assert.match(happyWorkflow, /RUN_WORKFORCE_STAFF_CHECKIN_CORE_HAPPY_STAGING_E2E/);
  assert.match(happyWorkflow, /workforce-staff-checkin-staging-fixture\.yml/);
  assert.match(happyWorkflow, /e2e\/wfm-staff-checkin-core-owned-happy-staging\.spec\.ts/);
  assert.match(happyWorkflow, /UI_DRIVEN_API_VERIFIED/);
  assert.match(happyWorkflow, /PINO_HAPPY_RECEIPT_PATH/);
  assert.match(happyWorkflow, /assert-wfm-staff-checkin-cross-runtime-staging-authority\.sh/);
  assert.match(happyWorkflow, /No Production mutation was performed/);
  assert.doesNotMatch(happyWorkflow, /PINO_CORE_RELEASE_READ_TOKEN/);
  assert.match(authority, /EXPECTED_ISSUE_TITLE=/);
  assert.match(authority, /"\$EXPECTED_ISSUE_TITLE" "\$AUTH_BODY_HASH"/);
  assert.ok(happyWorkflow.includes("wfm-staff-checkin-core-owned-happy-staging.spec.ts"));
  assert.ok(happyWorkflow.includes("PINO_HAPPY_AUTHORITY_SCRIPT"));
  assert.ok(happyWorkflow.includes('checks.staff_login_ui=="PASS"'));
  assert.ok(happyForwardGuard.includes("local_minute_after"));
  assert.ok(happyForwardGuard.includes("23:30"));
  assert.ok(happyForwardGuard.includes("assert-wfm-staff-checkin-cross-runtime-staging-authority.sh"));
  assert.ok(coreOwnedHappySpec.includes('assertForwardMutationAuthority("staff-login")'));
  assert.ok(coreOwnedHappySpec.includes('assertForwardMutationAuthority("briefing-acknowledge")'));
  assert.ok(coreOwnedHappySpec.includes('assertForwardMutationAuthority("check-in")'));
  assert.ok(coreOwnedHappySpec.includes("cleanup may only compensate this run"));
  assert.ok(coreOwnedHappySpec.includes("expectedSessionId: cleanupCurrent.data.id"));
  assert.ok(happyWorkflow.includes("CORE_CI_RUN_ID"));
  assert.ok(authority.includes('CORE_CI_RUN_ID="${CORE_CI_RUN_ID:-}"'));
  assert.ok(authority.includes('CORE_FIXTURE_RUN_ID="${CORE_FIXTURE_RUN_ID:-}"'));
  assert.ok(authority.includes('Core prerequisite authority must bind both CI and fixture run ids'));
  assert.ok(authority.includes("open-studio-core-staging-deploy.yml"));
});
