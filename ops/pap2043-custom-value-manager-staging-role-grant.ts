// PAP-2043 / Epic PAP-1665 PLT-ATTR — Founder-admitted Staging Center Manager Staff registration review grant through canonical AccessService.updateRole.
// No Production binding, no new role assignments, no blanket role grants, no ad-hoc D1 INSERT.
import { createD1RestDatabase } from "./d1-rest-database";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const STAGING_D1 = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CENTER_ID = "01a0b29a-3acd-7a18-a0f2-cf6016548ab5";
const PERMISSIONS = ["identity.parent_custom_attribute.manage","student.custom_attribute.manage"] as const;
const CONFIRM = "GRANT_CUSTOM_VALUE_EXACT_TWO_TO_QA_MANAGER_STAGING_CENTER_ONLY";
const TARGETS = ["pino-center-manager-staging"] as const;
const REQUIRED_READ_KEYS = ["team.bo.access","student.profile.view","membership.subscription.view","identity.parent_directory.view"] as const;

function assert(v: unknown, code: string): asserts v { if (!v) throw new Error(code); }
assert(process.env.PINO_CUSTOM_VALUE_CENTER_ACL_ADMISSION === CONFIRM, "CENTER_ACL_ADMISSION_NOT_AUTHORIZED");
const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
assert(token, "STAGING_D1_WRITE_TOKEN_MISSING");
assert(process.env.PINO_TARGET_ENV === "staging", "STAGING_ONLY");
for (const permission of PERMISSIONS) {
  const definition = getPermissionDefinition(permission);
  assert(definition?.accessKind === "mutation" && definition.domain === (permission === "identity.parent_custom_attribute.manage" ? "identity" : "student") && definition.surfaceApplicability === "BO"
    && JSON.stringify(definition.allowedScopes) === JSON.stringify(["CENTER"])
    && definition.contextualPolicy === null, "SOURCE_PERMISSION_CENTER_SCOPE_CHANGED");
}
const db = createD1RestDatabase({ accountId: ACCOUNT_ID, databaseId: STAGING_D1, token });
const access = new AccessService(db);
const context = createRequestContext("staging");
interface RoleRow { id: string; role_key: string; role_type: string; status: string; updated_at: string }
interface AssignmentRow { user_id: string; staff_member_id: string|null; user_status: string; status: string; scope_type: string; scope_id: string | null; effective_until: string | null; effective_from: string; center_status: string | null }
interface PermissionRow { permission_key: string }
interface FounderRow { founder_user_id: string; normalized_email: string }
const count = async (sql: string) => {
  const row = await db.prepare(sql).first<{ total: number }>();
  assert(row && Number.isSafeInteger(row.total), "COUNT_QUERY_INVALID");
  return row.total;
};
const readRoleKeys = async (roleId: string) => (await db.prepare(
  `SELECT p.permission_key FROM access_role_permissions rp
   JOIN access_permissions p ON p.id=rp.permission_id
   WHERE rp.role_id=? ORDER BY p.permission_key`
).bind(roleId).all<PermissionRow>()).results.map(x => x.permission_key);
const readRole = async (key: string) => db.prepare(
  "SELECT id, role_key, role_type, status, updated_at FROM access_roles WHERE role_key=?"
).bind(key).first<RoleRow>();
const readAssignments = async (roleId: string) => (await db.prepare(
  `SELECT a.user_id,u.staff_member_id,u.status AS user_status,a.status,a.scope_type,a.scope_id,a.effective_until,a.effective_from,c.status AS center_status
   FROM access_role_assignments a JOIN access_users u ON u.id=a.user_id
   LEFT JOIN centers c ON c.id=a.scope_id
   WHERE a.role_id=? ORDER BY a.id`
).bind(roleId).all<AssignmentRow>()).results;
for (const permission of PERMISSIONS) {
  const permissionRow = await db.prepare("SELECT permission_key FROM access_permissions WHERE permission_key=?")
    .bind(permission).first<PermissionRow>();
  assert(permissionRow?.permission_key === permission, "PERMISSION_IDENTITY_NOT_MATERIALIZED");
}
const founderState = await db.prepare(
  "SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'"
).first<FounderRow>();
assert(founderState, "FOUNDER_BOOTSTRAP_MISSING");
const founderAssignments = (await db.prepare(
  `SELECT a.scope_type, a.scope_id, a.status, r.role_type, r.role_key, u.status AS user_status
   FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id
   JOIN access_users u ON u.id=a.user_id
   WHERE a.user_id=? AND a.status='active'`
).bind(founderState.founder_user_id).all<{
  scope_type: string; scope_id: string | null; status: string;
  role_type: string; role_key: string; user_status: string
}>()).results;
assert(founderAssignments.some(a => a.role_type==="system" && a.role_key==="founder"
  && a.scope_type==="GLOBAL" && a.scope_id===null && a.user_status==="active"),
  "GLOBAL_FOUNDER_AUTHORITY_UNVERIFIED");
const founder: AccessPrincipal = {
  userId: parseCanonicalId<"access_user">(founderState.founder_user_id),
  staffMemberId: null,
  externalProvider: "local_password",
  externalSubject: "pap-2043-founder-authorized-github-staging-control-plane",
  email: founderState.normalized_email,
};
await access.authorize(founder, "access.role.edit", {});

const beforeGrants = await count("SELECT COUNT(*) AS total FROM access_role_permissions");
const beforeAssignments = await count("SELECT COUNT(*) AS total FROM access_role_assignments");
const beforeAudits = await count("SELECT COUNT(*) AS total FROM audit_events WHERE action='ACCESS_ROLE_UPDATED'");
const preflight: Array<{ key: string; role: RoleRow; userId: string; staffMemberId: AccessPrincipal["staffMemberId"]; keys: string[] }> = [];
for (const roleKey of TARGETS) {
  const role = await readRole(roleKey);
  assert(role && role.status==="active" && role.role_type==="custom", `INVALID_TARGET_ROLE:${roleKey}`);
  const assignments = await readAssignments(role.id);
  assert(assignments.length===1 && assignments[0]!.scope_type==="CENTER"
    && assignments[0]!.scope_id===CENTER_ID && assignments[0]!.user_status==="active"
    && assignments[0]!.status==="active" && assignments[0]!.center_status==="active"
    && assignments[0]!.effective_from<=new Date().toISOString()
    && (!assignments[0]!.effective_until || assignments[0]!.effective_until>new Date().toISOString()),
    `TARGET_ROLE_CENTER_ASSIGNMENT_DRIFT:${roleKey}`);
  assert(assignments[0]!.user_id!==founderState.founder_user_id, "FOUNDER_SELF_ROLE_EDIT_FORBIDDEN");
  const keys = await readRoleKeys(role.id);
  assert(REQUIRED_READ_KEYS.every(p=>keys.includes(p)), "NATIVE_READ_PREREQUISITES_MISSING");
  assert(PERMISSIONS.every(p=>!keys.includes(p)), `ROLE_PERMISSION_ALREADY_PRESENT:${roleKey}`);
  assert(keys.length===new Set(keys).size, `ROLE_PERMISSION_DUPLICATE:${roleKey}`);
  const staffMemberId=assignments[0]!.staff_member_id===null?null:parseCanonicalId<"staff_member">(assignments[0]!.staff_member_id);
  const actor:AccessPrincipal={userId:parseCanonicalId<"access_user">(assignments[0]!.user_id),staffMemberId,
    externalProvider:"local_password",externalSubject:"pap-2043-staging-qa-role-readback",email:"role-auth-readback@staging.invalid"};
  await access.validatePrincipal(actor);
  await access.authorizeSurface(actor,"BO",{centerId:parseCanonicalId<"center">(CENTER_ID)});
  for(const key of REQUIRED_READ_KEYS) await access.authorize(actor,key,{centerId:parseCanonicalId<"center">(CENTER_ID)});
  preflight.push({key:roleKey,role,userId:assignments[0]!.user_id,staffMemberId,keys});
}
const foreignCenter = await db.prepare("SELECT id FROM centers WHERE status='active' AND id<>? ORDER BY id LIMIT 1").bind(CENTER_ID).first<{id:string}>();
const negativeCenterId=foreignCenter?.id??"019d1000-0001-7000-8000-000000000001";
const existingTargetGrants = await count(
  `SELECT COUNT(*) AS total FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
   WHERE p.permission_key IN ('student.custom_attribute.manage','identity.parent_custom_attribute.manage')`
);
assert(existingTargetGrants===0, "UNEXPECTED_EXISTING_CUSTOM_VALUE_GRANTS");

// All authoritative role updates are done using Core AccessService, preserving full prior permission sets.
for (const item of preflight) {
  await access.updateRole(
    context, founder, parseCanonicalId<"access_role">(item.role.id),
    {expectedUpdatedAt:item.role.updated_at, permissionKeys:[...item.keys, ...PERMISSIONS]},
  );
}
const afterGrants = await count("SELECT COUNT(*) AS total FROM access_role_permissions");
const afterAssignments = await count("SELECT COUNT(*) AS total FROM access_role_assignments");
const afterAudits = await count("SELECT COUNT(*) AS total FROM audit_events WHERE action='ACCESS_ROLE_UPDATED'");
assert(afterGrants===beforeGrants+PERMISSIONS.length, "ROLE_GRANT_COUNT_MISMATCH");
assert(afterAssignments===beforeAssignments, "ROLE_ASSIGNMENTS_MUTATED");
assert(afterAudits===beforeAudits+TARGETS.length, "ROLE_EDIT_AUDIT_COUNT_MISMATCH");
const changedAuditRows = (await db.prepare(
  `SELECT subject_id, outcome, environment FROM audit_events
   WHERE action='ACCESS_ROLE_UPDATED' AND request_id=?`
).bind(context.requestId).all<{ subject_id: string; outcome: string; environment: string }>()).results;
assert(changedAuditRows.length===1 && changedAuditRows.every(a => a.outcome==="succeeded" && a.environment==="staging"),
  "ROLE_EDIT_AUDIT_READBACK_INVALID");
for (const item of preflight) {
  const after = await readRoleKeys(item.role.id);
  assert(JSON.stringify(after)===JSON.stringify([...item.keys,...PERMISSIONS].sort()),
    `ROLE_PERMISSION_SET_DRIFT:${item.key}`);
  const assignments = await readAssignments(item.role.id);
  assert(assignments.length===1 && assignments[0]!.scope_type==="CENTER" &&
    assignments[0]!.scope_id===CENTER_ID && assignments[0]!.user_id===item.userId && assignments[0]!.staff_member_id===item.staffMemberId,
    `ROLE_ASSIGNMENT_READBACK_DRIFT:${item.key}`);
  const subjectAudit = changedAuditRows.filter(a=>a.subject_id===item.role.id);
  assert(subjectAudit.length===1, `ROLE_EDIT_AUDIT_NOT_FOUND:${item.key}`);
  const target: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(item.userId), staffMemberId:item.staffMemberId,
    externalProvider:"local_password",externalSubject:"pap-2043-staging-access-readback",
    email:"role-auth-readback@staging.invalid",
  };
  await access.validatePrincipal(target);
  await access.authorizeSurface(target, "BO", {centerId:parseCanonicalId<"center">(CENTER_ID)});
  for (const permission of REQUIRED_READ_KEYS) await access.authorize(target, permission, {centerId:parseCanonicalId<"center">(CENTER_ID)});
  for (const permission of PERMISSIONS) {
    await access.authorize(target, permission, {centerId:parseCanonicalId<"center">(CENTER_ID)});
    let deniedCrossCenter = false;
    try {
      await access.authorize(target, permission, {centerId:parseCanonicalId<"center">(negativeCenterId)});
    } catch { deniedCrossCenter=true; }
    assert(deniedCrossCenter, `CROSS_CENTER_NEGATIVE_ACL_FAILED:${item.key}`);
    let deniedGlobal = false;
    try { await access.authorize(target, permission, {}); } catch { deniedGlobal=true; }
    assert(deniedGlobal, "GLOBAL_NEGATIVE_ACL_FAILED");
  }
}
console.log(JSON.stringify({
  result:"PASS",environment:"staging",operation:"founder_authorized_center_role_edit_via_access_service",
  roles:[...TARGETS],permissionKeys:PERMISSIONS,scope:"CENTER",centerId:CENTER_ID,
  grantsBefore:beforeGrants,grantsAfter:afterGrants,
  roleAssignmentsUnchanged:true,roleAuditsBefore:beforeAudits,roleAuditsAfter:afterAudits,
  auditRequestId:context.requestId,positiveCenterACL:"PASS",crossCenterNegativeACL:"PASS",
  productionMutation:false,globalGrant:false,createdAssignments:false,foreignActiveCenterTested:Boolean(foreignCenter),
}));
