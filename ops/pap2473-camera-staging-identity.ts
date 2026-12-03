/** PAP-2502 / PAP-1609 (successor to PAP-2473). Manual Staging materialization only; never grants access. */
import { createHash } from "node:crypto";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { createAuditEvent } from "../src/platform/audit/audit-factory";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { permissionRegistryRevision, serializePermissionRegistry } from "../src/modules/access-control/application/permission-registry-revision";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import type { PermissionDefinition } from "../src/modules/access-control/domain/types";

export const TARGET = "staff.timekeeping.photo.view";
export const ACCOUNT = "952c3c8a236f8e4cbcf6ee10b86ad70c";
export const DATABASE = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
export const ADMISSION = "RECONCILE_PAP2473_STAGING_EXACT_ONE_CAMERA_IDENTITY_ONLY";
const OLD = ["staff.timekeeping.view"];
const APPROVED: PermissionDefinition = {
  key: TARGET, domain: "staff", displayLabel: "View staff check-in evidence",
  description: "Read bounded check-in receipt metadata and audited private check-in images in an explicitly authorized Center.",
  accessKind: "read", surfaceApplicability: "BO", allowedScopes: ["CENTER"], contextualPolicy: null,
};
class GuardFailure extends Error {
  constructor(reason: string) { super("PAP2473_" + reason); }
}
function check(value: unknown, reason: string): asserts value {
  if (!value) throw new GuardFailure(reason);
}

type FailurePhase = "ADMISSION" | "JIRA_RECEIPT" | "LOCAL_CONFIG" | "GITHUB_MAIN" | "GITHUB_CI" | "GITHUB_CD" |
  "PROVIDER_DEPLOYMENTS" | "PROVIDER_VERSION" | "PROVIDER_SERVING" | "D1_CONSTRUCTION" | "D1_PROVISION";

/** Only internal guard codes and fixed dependency categories; never echo arbitrary messages, stacks or data. */
export function failureReceipt(error: unknown, phase: FailurePhase) {
  const reason = error instanceof GuardFailure ? error.message :
    error instanceof Error && error.message.startsWith("PRE_GA_D1_REST_") ? "D1_REST_FAILURE" :
      "UNCLASSIFIED_FAILURE";
  return { task: "PAP-2502", outcome: "STOP_CANONICAL_READBACK_REQUIRED", phase, reason,
    instruction: "Do not replay. Independently read Staging identity/revision/audit and reconcile unknown outcome; no rollback is inferred." };
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
type Mode = "DRY_RUN" | "APPLY";
export interface Admission {
  mode: Mode; environment: string; account: string; database: string; binding: string;
  databaseName: string; worker: string; sha: string; actor: string; admission: string;
  jit: { task: string; resource: string; sha: string; mode: string; actor: string;
    issuedAt: string; expiresAt: string; receipt: string; receiptId: string;
    ciRun: number; cdRun: number; workerVersion: string; handoffRef: string;
    readback?: JiraReceiptIssue };
}
/** Explicit trusted inputs for offline tests. CLI independently obtains live evidence below. */
export function validateAdmission(a: Admission, now = Date.now()) {
  check(a.environment === "staging" && a.account === ACCOUNT && a.database === DATABASE &&
    a.binding === "DB" && a.databaseName === "pino-core-staging" && a.worker === "pino-core-staging", "STAGING_TARGET_REQUIRED");
  check(a.mode === "DRY_RUN" || a.mode === "APPLY", "INVALID_MODE");
  check(/^[a-f0-9]{40}$/.test(a.sha) && a.actor === "vmtct" && a.admission === ADMISSION, "SOURCE_ACTOR_ADMISSION_REQUIRED");
  const j = a.jit, issued = Date.parse(j?.issuedAt), expires = Date.parse(j?.expiresAt);
  check(j && j.task === "PAP-2502" && j.resource === `staging:${ACCOUNT}:DB:${DATABASE}` &&
    j.sha === a.sha && j.mode === a.mode && j.actor === a.actor &&
    /^PAP-[1-9][0-9]*$/.test(j.receipt) && j.receipt !== "PAP-2502" &&
    /^[1-9][0-9]*$/.test(j.receiptId) && Number.isSafeInteger(j.ciRun) && j.ciRun > 0 &&
    Number.isSafeInteger(j.cdRun) && j.cdRun > 0 && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(j.workerVersion) &&
    typeof j.handoffRef === "string" && /^[a-zA-Z0-9][a-zA-Z0-9:._/-]{7,199}$/.test(j.handoffRef) &&
    Number.isFinite(issued) && Number.isFinite(expires) &&
    issued <= now && now - issued <= 300_000 && expires > now && expires - issued <= 900_000, "FRESH_RESOURCE_JIT_REQUIRED");
}
// PAP-1051: authenticated GPT dispatcher reads the genuine child via Jira plugin before dispatch.
// The workflow validates the normalized readback binding, not Jira provenance independently.
interface JiraReceiptIssue {
  id: string; key: string; source: "ATLASSIAN_PLUGIN"; readAt: string;
  fields: { parent?: { key: string }; issuetype?: { subtask: boolean };
    labels?: string[]; status?: { statusCategory?: { key: string } };
    created?: string; description?: unknown };
}
export function validateJiraReceipt(issue: JiraReceiptIssue, a: Admission, now = Date.now()) {
  validateAdmission(a, now);
  const j = a.jit, f = issue?.fields;
  const readAt = Date.parse(issue?.readAt);
  check(issue?.source === "ATLASSIAN_PLUGIN" && Number.isFinite(readAt) &&
    readAt >= Date.parse(j.issuedAt) && readAt <= now && now - readAt <= 300_000, "JIRA_RECEIPT_READBACK_REQUIRED");
  check(issue.key === j.receipt && issue.id === j.receiptId && f?.parent?.key === "PAP-2502" &&
    f.issuetype?.subtask === true && f.labels?.includes("acl-admission-receipt") === true &&
    f.status?.statusCategory?.key === "new", "JIRA_RECEIPT_CHILD_REQUIRED");
  const created = Date.parse(f.created ?? "");
  check(Number.isFinite(created) && created <= now && created >= Date.parse(j.issuedAt) - 60_000 &&
    created <= readAt && created <= Date.parse(j.expiresAt), "JIRA_RECEIPT_CREATED_MISMATCH");
  // GPT parses the exact single JSON code block returned by the plugin; never infer absent fields.
  const actual = f.description;
  const expected = { schema: "PAP_ACL_ADMISSION_RECEIPT_V1", task: j.task, resource: j.resource,
    environment: a.environment, permission: TARGET, scope: "CENTER", mode: j.mode, actor: j.actor,
    sha: j.sha, issuedAt: j.issuedAt, expiresAt: j.expiresAt, ciRun: j.ciRun, cdRun: j.cdRun,
    workerVersion: j.workerVersion, handoffRef: j.handoffRef };
  check(actual && typeof actual === "object" && !Array.isArray(actual), "JIRA_RECEIPT_BINDING_MISMATCH");
  const entries = Object.entries(actual);
  check(entries.length === Object.keys(expected).length && Object.entries(expected).every(([k,v]) =>
    Object.hasOwn(actual, k) && (actual as Record<string,unknown>)[k] === v), "JIRA_RECEIPT_BINDING_MISMATCH");
}
export function validateCliEnvironment(env: NodeJS.ProcessEnv): Admission {
  check(env.GITHUB_ACTIONS === "true" && env.GITHUB_ACTOR === "vmtct" && env.GITHUB_TRIGGERING_ACTOR === "vmtct" &&
    env.GITHUB_EVENT_NAME === "workflow_dispatch" && env.GITHUB_RUN_ATTEMPT === "1" && env.GITHUB_REPOSITORY === "vmtct/pino-core" &&
    env.GITHUB_REF === "refs/heads/main" && env.GITHUB_SHA === env.CORE_SHA, "MANUAL_GHA_MAIN_REQUIRED");
  check(env.GH_TOKEN?.trim() && env.CF_PROVIDER_READ_TOKEN?.trim() && env.CF_D1_TOKEN?.trim(), "SCOPED_TOKENS_REQUIRED");
  const a: Admission = {
    mode: (env.PAP2473_MODE ?? "DRY_RUN") as Mode, environment: env.PINO_TARGET_ENV ?? "",
    account: env.CLOUDFLARE_ACCOUNT_ID ?? "", database: env.PAP2473_DATABASE_ID ?? "",
    binding: "DB", databaseName: "pino-core-staging", worker: "pino-core-staging",
    sha: env.CORE_SHA ?? "", actor: env.GITHUB_ACTOR, admission: env.PAP2473_ADMISSION ?? "",
    jit: JSON.parse(env.PAP2473_RESOURCE_JIT ?? "null") as Admission["jit"],
  };
  validateAdmission(a);
  check(a.jit.readback, "JIRA_RECEIPT_READBACK_REQUIRED");
  validateJiraReceipt(a.jit.readback, a);
  return a;
}
export function validateCameraDelta(source: readonly PermissionDefinition[], persisted: readonly string[]) {
  for (const set of [source.map(p => p.key), persisted]) {
    check(set.every(k => /^[a-z0-9_.-]+$/.test(k)) && new Set(set).size === set.length, "DUPLICATE_OR_INVALID_KEYS");
  }
  const definition = source.find(p => p.key === TARGET);
  check(definition && serializePermissionRegistry([definition]) === serializePermissionRegistry([APPROVED]) &&
    Object.keys(definition).sort().join() === Object.keys(APPROVED).sort().join(), "SOURCE_DEFINITION_DRIFT");
  check(!persisted.includes(TARGET), "ALREADY_PRESENT_STOP_FOR_CANONICAL_READBACK");
  check(OLD.every(k => persisted.includes(k)), "ATTENDANCE_IDENTITY_REQUIRED");
  return definition;
}
type Row = Record<string, string | number | null>;
const TABLES = ["access_permissions", "access_roles", "access_role_permissions", "access_role_assignments"] as const;
interface Snapshot { sql: string; value: string; rows: Row[] }
async function snapshot(db: D1Database, table: typeof TABLES[number]): Promise<Snapshot> {
  // Introspect only these four allowlisted ACL tables, so new columns cannot escape CAS/readback.
  const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  check(info.success === true && info.results.length > 0, "SCHEMA_READ_FAILED");
  const columns = info.results.map(c => { check(/^[a-z_]+$/.test(c.name), "UNEXPECTED_COLUMN"); return c.name; });
  const order = table === "access_permissions" ? "permission_key" : columns.join(",");
  const sql = `SELECT json_group_array(json_array(${columns.join(",")})) AS snapshot FROM (SELECT * FROM ${table} ORDER BY ${order})`;
  const row = await db.prepare(sql).first<{ snapshot: string }>();
  const rows = await db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all<Row>();
  check(row && typeof row.snapshot === "string" && rows.success === true &&
    row.snapshot === JSON.stringify(rows.results.map(r => columns.map(c => r[c]))), "SNAPSHOT_READ_FAILED");
  return { sql, value: row.snapshot, rows: rows.results };
}
async function count(db: D1Database, table: string) {
  const row = await db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).first<{ total: number }>();
  check(row && Number.isSafeInteger(row.total) && row.total >= 0, "COUNT_READ_FAILED");
  return row.total;
}
function definitionFromRow(r: Row): PermissionDefinition {
  return { key: r.permission_key, domain: r.domain, displayLabel: r.display_label, description: r.description,
    accessKind: r.access_kind, surfaceApplicability: r.surface_applicability,
    allowedScopes: JSON.parse(String(r.allowed_scopes_json)) as unknown, contextualPolicy: r.contextual_policy } as PermissionDefinition;
}
/** No network on import. DRY_RUN uses only reads and generates no persisted IDs. */
export async function provisionCameraIdentity(db: D1Database, source: readonly PermissionDefinition[], a: Admission,
  revalidate: () => Promise<void>) {
  validateAdmission(a);
  validateCameraDelta(source, OLD); // source drift fails before the first DB query
  await revalidate();
  const snapshots = await Promise.all(TABLES.map(t => snapshot(db, t)));
  const permissions = snapshots[0]!;
  const before = permissions.rows.map(r => String(r.permission_key));
  const candidate = validateCameraDelta(source, before);
  for (const row of permissions.rows) {
    const canonical = source.find(p => p.key === row.permission_key);
    // Historical unknown identities remain inert and byte-preserved, never synced/deleted.
    if (canonical) check(serializePermissionRegistry([definitionFromRow(row)]) === serializePermissionRegistry([canonical]), "PERSISTED_DEFINITION_DRIFT");
  }
  const revisions = await count(db, "access_permission_registry_revisions");
  const audits = await count(db, "audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'");
  const expectedKeys = [...before, TARGET].sort();
  const revision = await permissionRegistryRevision(source.filter(p => expectedKeys.includes(p.key)));
  const plan = { task: "PAP-2502", epic: "PAP-1609", mode: a.mode, sourceSha: a.sha,
    target: TARGET, beforeCount: before.length, afterCount: expectedKeys.length,
    preStateHash: hash(JSON.stringify(snapshots.map(s => s.value))), sourceHash: hash(serializePermissionRegistry(source)),
    registryRevision: revision, jitReceipt: a.jit.receipt, jitReceiptId: a.jit.receiptId,
    jitCiRun: a.jit.ciRun, jitCdRun: a.jit.cdRun, jitWorkerVersion: a.jit.workerVersion, jitHandoffRef: a.jit.handoffRef, productionMutation: false };
  const planHash = hash(JSON.stringify(plan));
  if (a.mode === "DRY_RUN") return { ...plan, planHash, outcome: "DRY_RUN", writes: 0 };
  // Repeat actual Main/CI/CD/100%-serving proof after pre-read and immediately before batch.
  await revalidate();
  validateAdmission(a);
  const ctx = createRequestContext("staging"), at = new Date().toISOString();
  const id = createCanonicalId<"access_permission">();
  const event = createAuditEvent(ctx, "ACCESS_PERMISSION_REGISTRY_CHANGED", "access_permission_registry", null,
    { jiraTask: "PAP-2502", epic: "PAP-1609", authority: ADMISSION, sourceSha: a.sha,
      addedKeys: [TARGET], registryRevision: revision, githubActor: a.actor, jitReceipt: a.jit.receipt, jitReceiptId: a.jit.receiptId,
      jitHandoffRef: a.jit.handoffRef, planHash,
      roleGrantsPerformed: false }, { type: "system", id: null }, at);
  const cas = snapshots.map(s => `(${s.sql}) = ?`).join(" AND ");
  const counts = `(SELECT COUNT(*) FROM access_permission_registry_revisions)=? AND
    (SELECT COUNT(*) FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED')=?`;
  const statements = [db.prepare(`INSERT INTO access_permissions
    (id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at)
    VALUES (CASE WHEN ${cas} AND ${counts} THEN ? ELSE NULL END,?,?,?,?,?,?,?,?,?,?)`)
    .bind(...snapshots.map(s => s.value), revisions, audits, id, candidate.key, candidate.domain,
      candidate.displayLabel, candidate.description, candidate.accessKind, candidate.surfaceApplicability,
      JSON.stringify(candidate.allowedScopes), candidate.contextualPolicy, at, at),
  db.prepare(`INSERT INTO access_permission_registry_revisions
    (registry_revision,source_definition_count,previous_persisted_count,new_persisted_count,added_keys_json,reconciled_at,reconciled_request_id)
    VALUES (CASE WHEN changes()=1 THEN ? ELSE NULL END,?,?,?,?,?,?)`)
    .bind(revision, source.length, before.length, expectedKeys.length, JSON.stringify([TARGET]), at, ctx.requestId),
  db.prepare(`INSERT INTO audit_events
    (id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
    VALUES (CASE WHEN changes()=1 THEN ? ELSE NULL END,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(event.id, at, ctx.requestId, event.actorType, event.actorId, event.action, event.subjectType,
      event.subjectId, event.outcome, event.environment, JSON.stringify(event.payload), event.schemaVersion),
  // Read-only transaction sentinel: an ignored insert at ANY step must abort the batch.
  db.prepare(`SELECT CASE WHEN changes()=1 AND ${counts} AND
    (SELECT COUNT(*) FROM access_permissions)=? AND
    (SELECT COUNT(*) FROM access_permissions WHERE id=? AND permission_key=?)=1 AND
    ${snapshots.slice(1).map(s => `(${s.sql})=?`).join(" AND ")}
    THEN 1 ELSE json('PAP2473_ATOMIC_EFFECTS_INVALID') END AS exact`)
    .bind(revisions + 1, audits + 1, expectedKeys.length, id, TARGET, ...snapshots.slice(1).map(s => s.value))];
  const result = await new D1AtomicWriter(db).commit(statements);
  check(result.length === 4 && result.every(r => r.success === true) &&
    result.slice(0, 3).every(r => r.meta?.changes === 1) &&
    (result[3]?.results[0] as { exact?: number } | undefined)?.exact === 1, "UNKNOWN_BATCH_OUTCOME_CANONICAL_READBACK_REQUIRED");
  const after = await Promise.all(TABLES.map(t => snapshot(db, t)));
  const afterPermissions = after[0]!.rows;
  check(JSON.stringify(afterPermissions.map(r => r.permission_key)) === JSON.stringify(expectedKeys) &&
    JSON.stringify(afterPermissions.filter(r => r.permission_key !== TARGET)) === JSON.stringify(permissions.rows) &&
    after.slice(1).every((s, i) => s.value === snapshots[i + 1]!.value), "INVARIANCE_READBACK_FAILED");
  const inserted = afterPermissions.find(r => r.permission_key === TARGET)!;
  check(inserted.id === id && inserted.created_at === at && inserted.updated_at === at &&
    serializePermissionRegistry([definitionFromRow(inserted)]) === serializePermissionRegistry([candidate]), "IDENTITY_READBACK_FAILED");
  const ownRevision = await db.prepare("SELECT * FROM access_permission_registry_revisions WHERE reconciled_request_id=?").bind(ctx.requestId).all<Row>();
  const ownAudit = await db.prepare("SELECT * FROM audit_events WHERE request_id=? AND action='ACCESS_PERMISSION_REGISTRY_CHANGED'").bind(ctx.requestId).all<Row>();
  const rr = ownRevision.results[0], ar = ownAudit.results[0];
  check(ownRevision.success === true && ownAudit.success === true && ownRevision.results.length === 1 && ownAudit.results.length === 1 &&
    rr?.registry_revision === revision && rr.source_definition_count === source.length && rr.previous_persisted_count === before.length &&
    rr.new_persisted_count === expectedKeys.length && rr.added_keys_json === JSON.stringify([TARGET]) && rr.reconciled_at === at &&
    ar?.id === event.id && ar.payload_json === JSON.stringify(event.payload) && ar.environment === "staging" &&
    ar.actor_type === event.actorType && ar.actor_id === event.actorId && ar.occurred_at === at &&
    await count(db, "access_permission_registry_revisions") === revisions + 1 &&
    await count(db, "audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'") === audits + 1, "RECEIPT_READBACK_FAILED");
  return { ...plan, planHash, outcome: "PASS", writes: 3, requestId: ctx.requestId, auditEventId: event.id,
    roleGrantsUnchanged: true, assignmentsUnchanged: true, identitiesPreserved: true };
}

interface Run { id: number; head_sha: string; head_branch: string; event: string; status: string; conclusion: string; name: string; updated_at: string }
export function successfulRun(runs: Run[], sha: string, name: string, event: "push" | "workflow_run") {
  const run = runs.filter(r => r.head_sha === sha && r.head_branch === "main" && r.name === name && r.event === event)
    .sort((a, b) => b.id - a.id)[0];
  check(run?.status === "completed" && run.conclusion === "success", "OFFICIAL_RUN_NOT_SUCCESSFUL");
  return run;
}
interface Binding { name: string; type: string; text?: string; id?: string }
interface Deployment { versions: { version_id: string; percentage: number }[]; annotations: Record<string, string> }
interface ActiveVersion { id: string; annotations: Record<string, string>; resources: { bindings: Binding[] } }
export function validateServing(deployments: Deployment[], active: ActiveVersion, sha: string, run: number) {
  const d = deployments[0], message = `staging sha=${sha} run=${run}`;
  check(d?.versions.length === 1 && d.versions[0]?.percentage === 100 &&
    d.annotations?.["workers/message"] === message &&
    /^[a-f0-9-]{36}$/.test(d.versions[0].version_id) && active.id === d.versions[0].version_id &&
    active.annotations?.["workers/message"] === message, "ACTIVE_STAGING_SOURCE_REQUIRED");
  const bindings = active.resources.bindings;
  const one = (name: string, type: string, value: string) => bindings.filter(b => b.name === name).length === 1 &&
    bindings.some(b => b.name === name && b.type === type && (type === "d1" ? b.id : b.text) === value);
  check(one("APP_ENV", "plain_text", "staging") && one("DB", "d1", DATABASE) &&
    bindings.filter(b => b.name === "STAFF_PASSWORD_PEPPER" && b.type === "secret_text").length === 1 &&
    !bindings.some(b => /G4|ONE_NUMBER|AUTH_TEST|TEST_MODE/i.test(b.name) && b.type === "plain_text" && b.text === "true"), "UNSAFE_STAGING_SETTINGS");
}
async function run(setPhase: (phase: FailurePhase) => void) {
  setPhase("ADMISSION");
  const env = process.env, a = validateCliEnvironment(env);
  setPhase("LOCAL_CONFIG");

  const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8")) as { env: { staging: { name: string; vars: { APP_ENV: string }; d1_databases: { binding: string; database_name: string; database_id: string }[] } } };
  const staging = config.env.staging;
  check(staging.name === a.worker && staging.vars.APP_ENV === "staging" && staging.d1_databases.length === 1 &&
    staging.d1_databases[0]?.binding === "DB" && staging.d1_databases[0].database_name === a.databaseName &&
    staging.d1_databases[0].database_id === DATABASE, "LOCAL_CONFIG_DRIFT");
  const github = async <T>(path: string): Promise<T> => {
    const r = await fetch(`https://api.github.com/repos/vmtct/pino-core/${path}`, {
      headers: { Authorization: `Bearer ${env.GH_TOKEN!}`, Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(30_000) });
    check(r.ok, "GITHUB_PROOF_UNAVAILABLE"); return await r.json<T>();
  };
  const provider = async <T>(path: string): Promise<T> => {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/pino-core-staging/${path}`, {
      headers: { Authorization: `Bearer ${env.CF_PROVIDER_READ_TOKEN!}` }, signal: AbortSignal.timeout(30_000) });
    check(r.ok, "PROVIDER_PROOF_UNAVAILABLE");
    const body = await r.json<{ success: boolean; result: T }>();
    check(body.success === true, "PROVIDER_PROOF_FAILED"); return body.result;
  };
  const preflight = async () => {
    setPhase("ADMISSION");
    validateCliEnvironment(env);
    setPhase("JIRA_RECEIPT");
    check(a.jit.readback, "JIRA_RECEIPT_READBACK_REQUIRED");
    validateJiraReceipt(a.jit.readback, a);
    // The admitted workflow checks exact clean HEAD immediately before invoking this process; no source writer is retained. Remote main and active version are revalidated here before each DB operation.
    setPhase("GITHUB_MAIN");
    check((await github<{ object: { sha: string } }>("git/ref/heads/main")).object.sha === a.sha, "MAIN_MOVED");
    setPhase("GITHUB_CI");
    const ci = successfulRun((await github<{ workflow_runs: Run[] }>(`actions/workflows/ci.yml/runs?head_sha=${a.sha}&branch=main&per_page=100`)).workflow_runs, a.sha, "CI", "push");
    check(ci.id === a.jit.ciRun, "JIRA_RECEIPT_CI_MISMATCH");
    setPhase("GITHUB_CD");
    const cd = successfulRun((await github<{ workflow_runs: Run[] }>(`actions/workflows/candidate-staging-deploy.yml/runs?head_sha=${a.sha}&branch=main&per_page=100`)).workflow_runs, a.sha, "Staging CD", "workflow_run");
    check(cd.id === a.jit.cdRun, "JIRA_RECEIPT_CD_MISMATCH");
    setPhase("PROVIDER_DEPLOYMENTS");
    const d = await provider<{ deployments: Parameters<typeof validateServing>[0] } | Parameters<typeof validateServing>[0]>("deployments?per_page=1");
    const deployments = Array.isArray(d) ? d : d.deployments;
    const versionId = deployments[0]?.versions[0]?.version_id;
    check(typeof versionId === "string" && /^[a-f0-9-]{36}$/.test(versionId), "ACTIVE_VERSION_ID_REQUIRED");
    setPhase("PROVIDER_VERSION");
    const active = await provider<ActiveVersion>(`versions/${versionId}`);
    setPhase("PROVIDER_SERVING");
    validateServing(deployments, active, a.sha, cd.id);
    check(active.id === a.jit.workerVersion, "JIRA_RECEIPT_VERSION_MISMATCH");
    setPhase("D1_PROVISION");
  };
  // All environment/config/source proofs precede construction and the first D1 query.
  await preflight();
  setPhase("D1_CONSTRUCTION");
  const db = createD1RestDatabase({ accountId: ACCOUNT, databaseId: DATABASE, token: env.CF_D1_TOKEN! });
  setPhase("D1_PROVISION");
  console.log(JSON.stringify(await provisionCameraIdentity(db, PERMISSION_REGISTRY, a, preflight)));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let phase: FailurePhase = "ADMISSION";
  run(next => { phase = next; }).catch(error => {
    console.error(JSON.stringify(failureReceipt(error, phase)));
    process.exitCode = 1;
  });
}
