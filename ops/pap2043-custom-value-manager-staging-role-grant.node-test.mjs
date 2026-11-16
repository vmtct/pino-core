// PAP-2043 / Epic PAP-1665: local-only negative scope tests, never connect to Staging.
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

const script=readFileSync(new URL("./pap2043-custom-value-manager-staging-role-grant.ts",import.meta.url),"utf8");
const workflow=readFileSync(new URL("../.github/workflows/pap2043-custom-value-manager-staging-role-grant.yml",import.meta.url),"utf8");

test("custom attribute value grant affects exactly one pre-assigned staging Center Manager role",()=>{
 assert.ok(script.includes('const PERMISSIONS = ["identity.parent_custom_attribute.manage","student.custom_attribute.manage"] as const'));
 assert.ok(script.includes('const TARGETS = ["pino-center-manager-staging"] as const'));
 assert.ok(script.includes('const CENTER_ID = "01a0b29a-3acd-7a18-a0f2-cf6016548ab5"'));
 assert.ok(script.includes('definition.surfaceApplicability === "BO"'));
 assert.ok(script.includes('JSON.stringify(definition.allowedScopes) === JSON.stringify(["CENTER"])'));
 assert.ok(script.includes('assignments.length===1 && assignments[0]!.scope_type==="CENTER"'));
 assert.ok(script.includes('assignments[0]!.scope_id===CENTER_ID'));
 assert.ok(script.includes("PERMISSION_IDENTITY_NOT_MATERIALIZED"));
 assert.ok(script.includes("ROLE_PERMISSION_ALREADY_PRESENT"));
 assert.ok(script.includes("UNEXPECTED_EXISTING_CUSTOM_VALUE_GRANTS"));
 assert.ok(!script.includes("pino-center-staff-self-service-staging"));
});

test("grant uses Core AccessService with audited, incremental, CAS-bound role update",()=>{
 assert.ok(script.includes("new AccessService(db)"));
 assert.ok(script.includes("await access.authorize(founder, \"access.role.edit\", {})"));
 assert.ok(script.includes("await access.updateRole("));
 assert.ok(script.includes("expectedUpdatedAt:item.role.updated_at"));
 assert.ok(script.includes("permissionKeys:[...item.keys, ...PERMISSIONS]"));
 assert.ok(script.includes("afterGrants===beforeGrants+PERMISSIONS.length"));
 assert.ok(script.includes("afterAssignments===beforeAssignments"));
 assert.ok(script.includes("changedAuditRows.length===1"));
 assert.ok(script.includes("await access.authorize(target, permission, {centerId:"));
 assert.ok(script.includes("CROSS_CENTER_NEGATIVE_ACL_FAILED"));
 assert.doesNotMatch(script,/INSERT INTO access_role_permissions|DELETE FROM access_role_permissions|UPDATE access_role_permissions|node:child_process/i);
});

test("workflow denies other actors, SHA/CI drift, unsigned grant, production binding",()=>{
 assert.ok(workflow.includes('test "$GITHUB_ACTOR" = "vmtct"'));
 assert.ok(workflow.includes('test "$GITHUB_REF" = "refs/heads/main"'));
 assert.ok(workflow.includes('test "$ADMISSION_INPUT" = "$EXPECTED_ADMISSION"'));
 assert.ok(workflow.includes("EXPECTED_ADMISSION: GRANT_CUSTOM_VALUE_EXACT_TWO_TO_QA_MANAGER_STAGING_CENTER_ONLY"));
 assert.ok(workflow.includes("PINO_CUSTOM_VALUE_CENTER_ACL_ADMISSION: GRANT_CUSTOM_VALUE_EXACT_TWO_TO_QA_MANAGER_STAGING_CENTER_ONLY"));
 assert.ok(workflow.includes("pino-core-staging-worker-mutation"));
 assert.ok(workflow.includes("CLOUDFLARE_D1_STAGING_WRITE_TOKEN"));
 assert.ok(workflow.includes("ops/pap2043-custom-value-manager-staging-role-grant.ts"));
 assert.ok(workflow.includes("ops/pap2043-custom-value-manager-staging-role-grant.node-test.mjs"));
 assert.ok(workflow.includes("status==\"completed\" and .conclusion==\"success\""));
 assert.doesNotMatch(workflow,/CLOUDFLARE_D1_PRODUCTION|--env production|wrangler deploy|workflow_call|pull_request_target/i);
});
test("requires native Student and Parent reads before role update and verifies effective BO authority",()=>{
 assert.ok(script.includes('const REQUIRED_READ_KEYS = ["team.bo.access","student.profile.view","membership.subscription.view","identity.parent_directory.view"] as const'));
 assert.ok(script.includes('NATIVE_READ_PREREQUISITES_MISSING'));
 assert.ok(script.indexOf('await access.authorizeSurface(actor,"BO"')<script.indexOf('await access.updateRole('));
 assert.ok(script.includes('negativeCenterId=foreignCenter?.id'));
 assert.ok(script.includes('definition?.accessKind === "mutation"'));
 assert.ok(script.includes('definition.domain === (permission === "identity.parent_custom_attribute.manage" ? "identity" : "student")'));
 assert.doesNotMatch(script,/INSERT INTO access_role_assignments|UPDATE access_role_assignments|DELETE FROM access_role_assignments|ensurePermissionRegistry|founder_manager_role_bindings/i);
});

test("readback principal preserves canonical linked staff identity before and after grant",()=>{
 assert.ok(script.includes("SELECT a.user_id,u.staff_member_id,u.status AS user_status"));
 assert.ok(script.includes('parseCanonicalId<"staff_member">(assignments[0]!.staff_member_id)'));
 assert.ok(script.includes('staffMemberId,keys'));
 assert.ok(script.includes('staffMemberId:item.staffMemberId'));
 assert.ok(script.includes('assignments[0]!.staff_member_id===item.staffMemberId'));
 assert.doesNotMatch(script,/parseCanonicalId<"access_user">\(item.userId\), staffMemberId:null/);
});
