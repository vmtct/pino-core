// PAP-1993 / PAP-759 SCH-OPENING-EVIDENCE. Founder-approved eight identities only.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { createAuditEvent } from "../src/platform/audit/audit-factory";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { permissionRegistryRevision } from "../src/modules/access-control/application/permission-registry-revision";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import type { PermissionDefinition } from "../src/modules/access-control/domain/types";

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const STAGING_DATABASE_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const ADMISSION = "RECONCILE_PAP1993_STAGING_EXACT_EIGHT_OPENING_EVIDENCE_IDENTITIES_ONLY";
const TARGETS = Object.freeze([
  "delivery.class_opening.append_self",
  "delivery.class_opening.confirm_self",
  "delivery.class_opening.view_self",
  "delivery.opening_evidence.review",
  "delivery.opening_evidence.view",
  "workforce.reception.ready.append_self",
  "workforce.reception.ready.confirm_self",
  "workforce.reception.ready.view_self",
]);
function assert(value: unknown, reason: string): asserts value {
  if (!value) throw new Error("PAP1993_" + reason);
}
function keys(values: readonly string[]): string[] {
  assert(values.every(k => /^[a-z0-9_.-]+$/.test(k)), "INVALID_KEY");
  assert(new Set(values).size === values.length, "DUPLICATE_KEY");
  return [...values].sort();
}
export function validateOpeningDelta(source: readonly PermissionDefinition[], persisted: readonly string[]): PermissionDefinition[] {
  keys(source.map(p => p.key));
  const before = new Set(keys(persisted));
  return TARGETS.map(key => {
    const p = source.find(d => d.key === key);
    assert(p, "MISSING_SOURCE:" + key);
    assert(!before.has(key), "ALREADY_PRESENT_OR_PARTIAL:" + key);
    // Existing definitions support GLOBAL for Founder; this workflow grants no roles. Staff/Manager grants must be CENTER-scoped.
    const tos = key.endsWith("_self"), read = key.endsWith(".view") || key.endsWith(".view_self");
    assert(p.surfaceApplicability === (tos ? "TOS" : "BO") &&
      p.accessKind === (read ? "read" : "mutation") &&
      p.contextualPolicy === (tos ? "SELF_STAFF_ONLY" : null) &&
      JSON.stringify([...p.allowedScopes].sort()) === JSON.stringify(["CENTER", "GLOBAL"]) &&
      p.domain === key.split(".")[0], "SOURCE_CONTRACT_CHANGED:" + key);
    return p;
  });
}
async function readKeys(db: D1Database): Promise<string[]> {
  return keys((await db.prepare("SELECT permission_key FROM access_permissions ORDER BY permission_key").all<{permission_key:string}>()).results.map(r=>r.permission_key));
}
async function count(db: D1Database, sql: string): Promise<number> {
  const row = await db.prepare(sql).first<{total:number}>();
  assert(row && Number.isSafeInteger(row.total), "COUNT_READBACK_FAILED");
  return row.total;
}
async function roleSnapshot(db: D1Database): Promise<string> {
  const result = await db.prepare("SELECT role_id,permission_id,granted_at FROM access_role_permissions ORDER BY role_id,permission_id").all();
  const assignments = await db.prepare("SELECT id,role_id,user_id,scope_type,scope_id,status,effective_from,effective_until FROM access_role_assignments ORDER BY id").all();
  return JSON.stringify([result.results, assignments.results]);
}
export async function reconcileOpeningIdentities(db: D1Database, source: readonly PermissionDefinition[], sha: string) {
  assert(/^[0-9a-f]{40}$/.test(sha), "EXACT_MAIN_SHA_REQUIRED");
  const before = await readKeys(db);
  const candidates = validateOpeningDelta(source, before);
  const grantSnapshot = await roleSnapshot(db);
  const revisionsBefore = await count(db, "SELECT COUNT(*) AS total FROM access_permission_registry_revisions");
  const auditsBefore = await count(db, "SELECT COUNT(*) AS total FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'");
  const expected = keys([...before, ...TARGETS]);
  const revision = await permissionRegistryRevision(source.filter(p=>expected.includes(p.key)));
  const ctx = createRequestContext("staging"), at = new Date().toISOString();
  // Exact pre-read key-set CAS on the first INSERT. NOT NULL forces whole-batch
  // failure if another registry writer modified even one key. No generic sync.
  const statements = candidates.map((p, index) => {
    const id = createCanonicalId<"access_permission">();
    const firstId = index === 0
      ? "CASE WHEN (SELECT group_concat(permission_key,char(10)) FROM (SELECT permission_key FROM access_permissions ORDER BY permission_key)) = ? THEN ? ELSE NULL END"
      : "?";
    return db.prepare(`INSERT INTO access_permissions (
      id,permission_key,domain,display_label,description,access_kind,surface_applicability,
      allowed_scopes_json,contextual_policy,created_at,updated_at)
      VALUES (${firstId},?,?,?,?,?,?,?,?,?,?)`).bind(
      ...(index===0 ? [before.join("\n"),id] : [id]),p.key,p.domain,p.displayLabel,p.description,
      p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,at,at);
  });
  statements.push(db.prepare(`INSERT INTO access_permission_registry_revisions (
    registry_revision,source_definition_count,previous_persisted_count,new_persisted_count,
    added_keys_json,reconciled_at,reconciled_request_id) VALUES (?,?,?,?,?,?,?)`)
    .bind(revision, source.length, before.length, expected.length, JSON.stringify(TARGETS), at, ctx.requestId));
  const event = createAuditEvent(ctx,"ACCESS_PERMISSION_REGISTRY_CHANGED","access_permission_registry",null,{
    registryRevision:revision,addedKeys:TARGETS,authority:ADMISSION,sourceSha:sha,
    jiraTask:"PAP-1993",epic:"PAP-759",roleGrantsPerformed:false
  },{type:"system",id:null},at);
  statements.push(new AuditRepository(db).prepareAppend(event));
  const result = await new D1AtomicWriter(db).commit(statements);
  assert(result.length===10 && result.every(r=>r.meta?.changes===1), "ATOMIC_BATCH_NOT_EXACT_TEN");
  const after = await readKeys(db);
  assert(JSON.stringify(after)===JSON.stringify(expected), "EXACT_EIGHT_READBACK_FAILED");
  assert(await roleSnapshot(db)===grantSnapshot, "ROLE_OR_ASSIGNMENT_CHANGED");
  const ownRevision = await db.prepare("SELECT registry_revision,added_keys_json FROM access_permission_registry_revisions WHERE reconciled_request_id=?")
    .bind(ctx.requestId).first<{registry_revision:string;added_keys_json:string}>();
  const ownAudit = await db.prepare("SELECT id,payload_json FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' AND request_id=?")
    .bind(ctx.requestId).first<{id:string;payload_json:string}>();
  assert(ownRevision?.registry_revision===revision && JSON.stringify(JSON.parse(ownRevision.added_keys_json))===JSON.stringify(TARGETS),"REVISION_READBACK_FAILED");
  assert(ownAudit?.id && (JSON.parse(ownAudit.payload_json) as {authority?:string}).authority===ADMISSION,"AUDIT_READBACK_FAILED");
  assert(await count(db,"SELECT COUNT(*) AS total FROM access_permission_registry_revisions")===revisionsBefore+1 &&
    await count(db,"SELECT COUNT(*) AS total FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'")===auditsBefore+1,"REVISION_OR_AUDIT_COUNT_INVALID");
  return {outcome:"PASS",jiraTask:"PAP-1993",epic:"PAP-759",sourceSha:sha,beforeCount:before.length,
    afterCount:after.length,addedKeys:TARGETS,roleGrantsUnchanged:true,assignmentsUnchanged:true,
    registryRevision:revision,auditEventId:ownAudit.id,requestId:ctx.requestId,productionMutation:false};
}
async function run() {
  assert(process.env.PAP1993_STAGING_PERMISSION_ADMISSION===ADMISSION,"F3_ADMISSION_REQUIRED");
  assert(process.env.PINO_TARGET_ENV==="staging","STAGING_ONLY");
  const sha=process.env.CORE_SHA,token=process.env.CLOUDFLARE_API_TOKEN?.trim();
  assert(sha && /^[0-9a-f]{40}$/.test(sha),"EXACT_MAIN_SHA_REQUIRED");
  assert(token,"STAGING_D1_WRITE_TOKEN_REQUIRED");
  const db=createD1RestDatabase({accountId:ACCOUNT_ID,databaseId:STAGING_DATABASE_ID,token});
  console.log(JSON.stringify(await reconcileOpeningIdentities(db,PERMISSION_REGISTRY,sha)));
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  run().catch(error=>{
    console.error(JSON.stringify({task:"PAP-1993",outcome:"FAIL_SAFE_OR_READBACK_UNVERIFIED",
      reason:error instanceof Error?error.message.slice(0,420):"UNKNOWN_ERROR",
      instruction:"Inspect Staging D1 identities/revision/audit before retry; never infer rollback."}));
    process.exitCode=1;
  });
}
