/** PAP-1919 / PAP-650 PNR-TV — Founder-approved exact-one Staging Center role grant.
 * ONLY pinoria.tv.published.view on existing PAP-1243 synthetic QA role; preserve tv.launch.
 * No role assignments, no user creation, no Production, no Viewer and no direct D1 writes.
 */
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createD1RestDatabase } from "./d1-rest-database";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { createRequestContext } from "../src/app/request-context";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const STAGING_D1 = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CENTER_ID = "01a0b29a-3acd-7a18-a0f2-cf6016548ab5";
const ROLE_ID = "01a1909e-ce91-7b01-aebc-62deb2f51fa9";
const ROLE_KEY = "pap1243-tvlaunch-cantho-qa-staging";
const PERMISSION = "pinoria.tv.published.view";
const PRIOR_PERMISSION = "tv.launch";
const VISIBILITY_PERMISSION = "pinoria.tv.visibility.list";
const ADMISSION = "GRANT_PAP1919_TV_PUBLISHED_VIEW_TO_PAP1243_QA_CANTHO_STAGING_EXACT_ONE";
const BASELINE_GRANTS = 125;
const BASELINE_ASSIGNMENTS = 80;

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error("PAP1919_CENTER_GRANT_" + message);
}
interface RoleRow {
  id: string; role_key: string; role_type: string; status: string;
  updated_at: string;
}
interface AssignmentRow {
  id: string; scope_type: string; scope_id: string | null; status: string;
  effective_from: string; effective_until: string | null;
  user_status: string; staff_status: string | null;
}
export function validateExactRolePreflight(
  role: RoleRow,
  assignments: readonly AssignmentRow[],
  permissionKeys: readonly string[],
  instant: string,
): void {
  assert(role.id === ROLE_ID && role.role_key === ROLE_KEY, "UNEXPECTED_ROLE_IDENTITY");
  assert(role.status === "active" && role.role_type === "custom", "ROLE_NOT_ACTIVE_CUSTOM");
  assert(assignments.length === 1, "EXACTLY_ONE_ACTIVE_ASSIGNMENT_REQUIRED");
  const assignment = assignments[0]!;
  assert(assignment.status === "active" && assignment.scope_type === "CENTER"
    && assignment.scope_id === CENTER_ID, "CENTER_SCOPE_DRIFT");
  assert(assignment.user_status === "active" && assignment.staff_status === "active",
    "STAFF_IDENTITY_INACTIVE");
  assert(assignment.effective_from <= instant && (
    assignment.effective_until === null || assignment.effective_until > instant),
    "ROLE_ASSIGNMENT_NOT_EFFECTIVE");
  assert(permissionKeys.length === 2 && permissionKeys.includes(PRIOR_PERMISSION) && permissionKeys.includes(VISIBILITY_PERMISSION),
    "EXISTING_PERMISSION_SET_DRIFT");
}
async function run(): Promise<void> {
  assert(process.env.PINO_TARGET_ENV === "staging", "STAGING_ONLY");
  assert(process.env.PAP1919_STAGING_CENTER_GRANT_ADMISSION === ADMISSION, "FOUNDER_ADMISSION_REQUIRED");
  assert(process.env.CORE_SHA && /^[0-9a-f]{40}$/.test(process.env.CORE_SHA), "EXACT_MAIN_SHA_REQUIRED");
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  assert(token, "STAGING_WRITE_TOKEN_REQUIRED");
  const definition = getPermissionDefinition(PERMISSION);
  assert(definition?.accessKind === "read"
    && definition.surfaceApplicability === "TOS"
    && definition.allowedScopes.includes("CENTER"), "SOURCE_PERMISSION_CONTRACT_DRIFT");

  const db = createD1RestDatabase({ accountId: ACCOUNT_ID, databaseId: STAGING_D1, token });
  const access = new AccessService(db);
  const context = createRequestContext("staging");
  const count = async (table: "grants" | "assignments" | "audit") => {
    const sql: Record<typeof table, string> = {
      grants: "SELECT COUNT(*) AS total FROM access_role_permissions",
      assignments: "SELECT COUNT(*) AS total FROM access_role_assignments",
      audit: "SELECT COUNT(*) AS total FROM audit_events WHERE action='ACCESS_ROLE_UPDATED'",
    };
    const row = await db.prepare(sql[table]).first<{ total: number }>();
    assert(row && Number.isSafeInteger(row.total), "COUNT_FAILED:" + table);
    return row.total;
  };
  const role = await db.prepare(
    "SELECT id,role_key,role_type,status,updated_at FROM access_roles WHERE role_key=?",
  ).bind(ROLE_KEY).first<RoleRow>();
  assert(role, "ROLE_MISSING");
  const assignments = (await db.prepare(`
    SELECT a.id,a.scope_type,a.scope_id,a.status,a.effective_from,a.effective_until,
           u.status AS user_status,w.status AS staff_status
    FROM access_role_assignments a
    JOIN access_users u ON u.id=a.user_id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE a.role_id=? AND a.status='active'`
  ).bind(role.id).all<AssignmentRow>()).results;
  const readRoleKeys = async () => (await db.prepare(`
    SELECT p.permission_key FROM access_role_permissions rp
    JOIN access_permissions p ON p.id=rp.permission_id
    WHERE rp.role_id=? ORDER BY p.permission_key`
  ).bind(role.id).all<{ permission_key: string }>()).results.map(r => r.permission_key);
  const beforeRoleKeys = await readRoleKeys();
  validateExactRolePreflight(role, assignments, beforeRoleKeys, new Date().toISOString());

  const materialized = await db.prepare(
    "SELECT permission_key FROM access_permissions WHERE permission_key=?",
  ).bind(PERMISSION).first<{ permission_key: string }>();
  assert(materialized?.permission_key === PERMISSION, "IDENTITY_NOT_MATERIALIZED");
  const targetExisting = await db.prepare(`
    SELECT COUNT(*) AS total FROM access_role_permissions rp
    JOIN access_permissions p ON p.id=rp.permission_id
    WHERE p.permission_key=?`
  ).bind(PERMISSION).first<{ total: number }>();
  assert(targetExisting?.total === 0, "UNEXPECTED_EXISTING_VISIBILITY_GRANT");
  const [grantsBefore, assignmentsBefore, auditsBefore] = await Promise.all([
    count("grants"), count("assignments"), count("audit"),
  ]);
  assert(grantsBefore === BASELINE_GRANTS && assignmentsBefore === BASELINE_ASSIGNMENTS,
    "STAGING_ACCESS_BASELINE_DRIFT");

  const founderState = await db.prepare(
    "SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'",
  ).first<{ founder_user_id: string; normalized_email: string }>();
  assert(founderState, "FOUNDER_BOOTSTRAP_MISSING");
  const authority = (await db.prepare(`
    SELECT a.scope_type,a.scope_id,r.role_key,r.role_type,u.status AS user_status
    FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id
    JOIN access_users u ON u.id=a.user_id
    WHERE a.user_id=? AND a.status='active' `
  ).bind(founderState.founder_user_id).all<{
    scope_type: string; scope_id: string | null; role_key: string;
    role_type: string; user_status: string;
  }>()).results;
  assert(authority.some(a => a.role_key === "founder" && a.role_type === "system"
    && a.scope_type === "GLOBAL" && a.scope_id === null && a.user_status === "active"),
    "GLOBAL_FOUNDER_AUTHORITY_MISSING");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(founderState.founder_user_id),
    staffMemberId: null, externalProvider: "local_password",
    externalSubject: "pap1919-founder-approved-staging-center-access-control-plane",
    email: founderState.normalized_email,
  };
  await access.authorize(founder, "access.role.edit", {});

  // Only existing AccessService.updateRole may mutate permissions; its CAS
  // and D1 atomic writer preserve preexisting role fields and audit actor.
  await access.updateRole(context, founder, parseCanonicalId<"access_role">(role.id), {
    expectedUpdatedAt: role.updated_at,
    permissionKeys: [PRIOR_PERMISSION, VISIBILITY_PERMISSION, PERMISSION],
  });
  const afterRoleKeys = await readRoleKeys();
  const [grantsAfter, assignmentsAfter, auditsAfter] = await Promise.all([
    count("grants"), count("assignments"), count("audit"),
  ]);
  assert(JSON.stringify(afterRoleKeys) === JSON.stringify([PERMISSION, PRIOR_PERMISSION, VISIBILITY_PERMISSION].sort()),
    "ROLE_PERMISSION_SET_READBACK_DRIFT");
  assert(grantsAfter === grantsBefore + 1, "EXACT_ONE_GRANT_COUNT_MISMATCH");
  assert(assignmentsAfter === assignmentsBefore, "ASSIGNMENTS_CHANGED");
  assert(auditsAfter === auditsBefore + 1, "ROLE_AUDIT_COUNT_MISMATCH");
  const event = await db.prepare(`
    SELECT id,subject_id,actor_id,outcome,environment,payload_json
    FROM audit_events WHERE action='ACCESS_ROLE_UPDATED' AND request_id=?`
  ).bind(context.requestId).first<{
    id: string; subject_id: string; actor_id: string; outcome: string;
    environment: string; payload_json: string;
  }>();
  assert(event && event.subject_id === ROLE_ID && event.actor_id === founderState.founder_user_id
    && event.outcome === "succeeded" && event.environment === "staging",
    "ACCESS_ROLE_UPDATED_AUDIT_MISSING");
  const payload = JSON.parse(event.payload_json) as Record<string, unknown>;
  const rawAuditKeys: unknown = payload.permissionKeys;
  assert(Array.isArray(rawAuditKeys)
    && rawAuditKeys.length === 3
    && rawAuditKeys.every((key: unknown) => typeof key === "string")
    && rawAuditKeys.includes(PERMISSION)
    && rawAuditKeys.includes(VISIBILITY_PERMISSION) && rawAuditKeys.includes(PRIOR_PERMISSION),
    "AUDIT_PERMISSION_KEYS_MISMATCH");
  console.log(JSON.stringify({
    outcome: "PASS", task: "PAP-1919", epic: "PAP-650", operation: "EXACT_ONE_CENTER_QA_ROLE_VISIBILITY_LIST_GRANT",
    coreSha: process.env.CORE_SHA, roleKey: ROLE_KEY, centerId: CENTER_ID,
    addedPermission: PERMISSION, retainedPermission: PRIOR_PERMISSION,
    grantsBefore, grantsAfter, assignmentsBefore, assignmentsAfter,
    auditId: event.id, requestId: context.requestId, productionMutation: false,
    additionalRoleAssignments: false, reviewer: "N/A_BY_SOLO_FOUNDER",
  }));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(e => {
    console.error(JSON.stringify({
      task: "PAP-1919", outcome: "FAIL_SAFE_OR_READBACK_UNVERIFIED",
      reason: e instanceof Error ? e.message.slice(0, 500) : "UNKNOWN_ERROR",
      action: "Re-read Staging role/permissions/assignments/audit before any retry; never assume rollback",
    }));
    process.exitCode = 1;
  });
}
