// PAP-2098 / PLT-ATTR. Internal command, server-owned admission remains closed by default.
// The future protected caller must supply the separately admitted exact snapshot digest.
import type { RequestContext } from "../../../../app/request-context";
import { AccessService } from "../../../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../../../modules/access-control/domain/types";
import { PERMISSION_REGISTRY } from "../../../../modules/access-control/domain/permission-registry";
import { D1AtomicWriter } from "../../../../platform/persistence/atomic-writer";
import { planCutover, SHARED_KEY } from "./pap2098-custom-attribute-cutover-plan";
import { readCutoverSnapshot } from "./pap2098-custom-attribute-cutover-snapshot";
import { prepareCutoverCandidate } from "./pap2098-custom-attribute-cutover-batch";
import { requireReviewedCutoverAdmission, type ReviewedCutoverAdmission } from "./admission";

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error("PAP2098_" + code);
}
export async function digestCutoverPlan(plan: ReturnType<typeof planCutover>): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(plan));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,"0")).join("");
}
async function requireFounder(db: D1Database, context: RequestContext, principal: AccessPrincipal) {
  assert(context.environment === "staging" && context.actor?.actorType === "user"
    && !context.actor.support && principal.externalProvider !== "support"
    && context.actor.actorId === principal.userId && context.actor.subject === principal.externalSubject,
    "CONTEXT_NOT_ELIGIBLE");
  const access = new AccessService(db);
  await access.authorizeFounderHo(principal);
  await access.authorize(principal, "access.role.edit", {});
}
/** Read-only preflight. No role or target is selected by the caller. */
export async function previewCutover(db: D1Database, context: RequestContext, principal: AccessPrincipal) {
  await requireFounder(db, context, principal);
  const snapshot = await readCutoverSnapshot(db, context.environment);
  assert(snapshot.founderBinding.founderUserId === principal.userId, "FOUNDER_BINDING_MISMATCH");
  const plan = planCutover(PERMISSION_REGISTRY, snapshot, new Date().toISOString());
  return {plan, digest: await digestCutoverPlan(plan)};
}
/** No automatic retries. A failure after batch submission requires independent readback. */
export async function executeAdmittedCutoverCandidate(db: D1Database, context: RequestContext,
  principal: AccessPrincipal, admittedDigest: string, admission: ReviewedCutoverAdmission | null) {
  assert(/^[0-9a-f]{64}$/.test(admittedDigest), "EXACT_ADMITTED_DIGEST_REQUIRED");
  await requireFounder(db, context, principal);
  const snapshot = await readCutoverSnapshot(db, context.environment);
  assert(snapshot.founderBinding.founderUserId === principal.userId, "FOUNDER_BINDING_MISMATCH");
  const now = new Date().toISOString();
  const plan = planCutover(PERMISSION_REGISTRY, snapshot, now);
  assert(await digestCutoverPlan(plan) === admittedDigest, "ADMITTED_DIGEST_DRIFT");
  assert(now > plan.role.expectedUpdatedAt, "ROLE_CLOCK_NOT_ADVANCED");
  const reviewed = requireReviewedCutoverAdmission(context,principal,admittedDigest,admission,now);
  const statements = await prepareCutoverCandidate(db, context, plan, snapshot, now, reviewed);
  requireReviewedCutoverAdmission(context,principal,admittedDigest,reviewed,new Date().toISOString());
  const result = await new D1AtomicWriter(db).commit(statements);
  // A failed or missing readback is NOT a rollback receipt.
  assert(JSON.stringify(result.map(r=>r.meta?.changes)) === JSON.stringify([1,2,1,1,1,1,1]), "BATCH_OUTCOME_UNVERIFIED");
  const after = await readCutoverSnapshot(db, context.environment);
  const same = (a: readonly string[], b: readonly string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  assert(same(after.identities.map(p=>p.key), [...plan.identity.expectedPersistedKeys,SHARED_KEY])
    && after.legacyGrantRoleKeys.length === 0
    && after.role.id === plan.role.id && after.role.updatedAt === now
    && same(after.role.permissionKeys,plan.role.permissionKeys)
    && JSON.stringify(after.assignments) === JSON.stringify([plan.expectedAssignment])
    && JSON.stringify({...after.founderBinding,permissionKeys:[...after.founderBinding.permissionKeys].sort()})
      === JSON.stringify(plan.expectedFounderBinding), "POST_COMMIT_STATE_UNVERIFIED");
  const shared = after.identities.find(p=>p.key===SHARED_KEY);
  assert(shared?.domain==="custom_attribute" && shared.accessKind==="mutation"
    && shared.surfaceApplicability==="BO" && shared.contextualPolicy===null
    && JSON.stringify(shared.allowedScopes)==='["CENTER"]', "POST_COMMIT_IDENTITY_UNVERIFIED");
  const audit = await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE request_id=? AND actor_id=? AND environment='staging' AND outcome='succeeded' AND json_extract(payload_json,'$.approvalReceipt')=? AND json_extract(payload_json,'$.snapshotDigest')=? AND action IN ('ACCESS_PERMISSION_REGISTRY_CHANGED','ACCESS_ROLE_UPDATED')")
    .bind(context.requestId,principal.userId,reviewed.approvalReceipt,admittedDigest).first<{n:number}>();
  const revision = await db.prepare("SELECT added_keys_json FROM access_permission_registry_revisions WHERE reconciled_request_id=?")
    .bind(context.requestId).first<{added_keys_json:string}>();
  assert(audit?.n===2 && revision?.added_keys_json===JSON.stringify([SHARED_KEY]), "POST_COMMIT_AUDIT_UNVERIFIED");
  return {outcome:"PASS" as const, requestId:context.requestId, digest:admittedDigest, approvalReceipt:reviewed.approvalReceipt, roleId:plan.role.id, founderRevision:1};
}
