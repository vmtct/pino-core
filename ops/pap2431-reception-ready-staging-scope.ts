/** PAP-2431 / PAP-938. Manual Staging metadata reconciliation only; never grants access. */
import { createHash } from "node:crypto";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { createAuditEvent } from "../src/platform/audit/audit-factory";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { serializePermissionRegistry } from "../src/modules/access-control/application/permission-registry-revision";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import type { PermissionDefinition } from "../src/modules/access-control/domain/types";

export const TARGETS = ["workforce.reception.ready.append_self", "workforce.reception.ready.confirm_self", "workforce.reception.ready.view_self"] as const;
export const ACCOUNT = "952c3c8a236f8e4cbcf6ee10b86ad70c";
export const DATABASE = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
export const ADMISSION = "RECONCILE_PAP2431_STAGING_EXACT_THREE_RECEPTION_READY_CENTER_ONLY";
const STALE = '["GLOBAL","CENTER"]', CURRENT = '["CENTER"]';
const AUDIT_ACTION = "ACCESS_PERMISSION_SCOPE_RECONCILED";
class GuardFailure extends Error {
  constructor(reason: string) { super("PAP2431_" + reason); }
}
function check(value: unknown, reason: string): asserts value {
  if (!value) throw new GuardFailure(reason);
}

type FailurePhase = "ADMISSION" | "LOCAL_CONFIG" | "GITHUB_MAIN" | "GITHUB_CI" | "GITHUB_CD" |
  "PROVIDER_DEPLOYMENTS" | "PROVIDER_VERSION" | "PROVIDER_SERVING" | "D1_CONSTRUCTION" | "D1_PROVISION";

/** Only internal guard codes and fixed dependency categories; never echo arbitrary messages, stacks or data. */
export function failureReceipt(error: unknown, phase: FailurePhase) {
  const reason = error instanceof GuardFailure ? error.message :
    error instanceof Error && error.message.startsWith("PRE_GA_D1_REST_") ? "D1_REST_FAILURE" :
      "UNCLASSIFIED_FAILURE";
  return { task: "PAP-2431", outcome: "STOP_CANONICAL_READBACK_REQUIRED", phase, reason,
    instruction: "Do not replay. Independently read Staging identity/revision/audit and reconcile unknown outcome; no rollback is inferred." };
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
type Mode = "DRY_RUN" | "APPLY";
export interface Admission {
  mode: Mode; environment: string; account: string; database: string; binding: string;
  databaseName: string; worker: string; sha: string; actor: string; admission: string;
  jit: { task: string; resource: string; sha: string; mode: string; actor: string;
    issuedAt: string; expiresAt: string; receipt: string };
}
/** Explicit trusted inputs for offline tests. CLI independently obtains live evidence below. */
export function validateAdmission(a: Admission, now = Date.now()) {
  check(a.environment === "staging" && a.account === ACCOUNT && a.database === DATABASE &&
    a.binding === "DB" && a.databaseName === "pino-core-staging" && a.worker === "pino-core-staging", "STAGING_TARGET_REQUIRED");
  check(a.mode === "DRY_RUN" || a.mode === "APPLY", "INVALID_MODE");
  check(/^[a-f0-9]{40}$/.test(a.sha) && a.actor === "vmtct" && a.admission === ADMISSION, "SOURCE_ACTOR_ADMISSION_REQUIRED");
  const j = a.jit, issued = Date.parse(j?.issuedAt), expires = Date.parse(j?.expiresAt);
  check(j && j.task === "PAP-2431" && j.resource === `staging:${ACCOUNT}:DB:${DATABASE}` &&
    j.sha === a.sha && j.mode === a.mode && j.actor === a.actor &&
    /^PAP-2431#[0-9]+$/.test(j.receipt) && Number.isFinite(issued) && Number.isFinite(expires) &&
    issued <= now && now - issued <= 300_000 && expires > now && expires - issued <= 900_000, "FRESH_RESOURCE_JIT_REQUIRED");
}
export function validateCliEnvironment(env: NodeJS.ProcessEnv): Admission {
  check(env.GITHUB_ACTIONS === "true" && env.GITHUB_ACTOR === "vmtct" && env.GITHUB_TRIGGERING_ACTOR === "vmtct" &&
    env.GITHUB_EVENT_NAME === "workflow_dispatch" && env.GITHUB_REPOSITORY === "vmtct/pino-core" &&
    env.GITHUB_REF === "refs/heads/main" && env.GITHUB_SHA === env.CORE_SHA, "MANUAL_GHA_MAIN_REQUIRED");
  check(env.GH_TOKEN?.trim() && env.CF_PROVIDER_READ_TOKEN?.trim() && env.CF_D1_TOKEN?.trim(), "SCOPED_TOKENS_REQUIRED");
  const a: Admission = {
    mode: (env.PAP2431_MODE ?? "DRY_RUN") as Mode, environment: env.PINO_TARGET_ENV ?? "",
    account: env.CLOUDFLARE_ACCOUNT_ID ?? "", database: env.PAP2431_DATABASE_ID ?? "",
    binding: "DB", databaseName: "pino-core-staging", worker: "pino-core-staging",
    sha: env.CORE_SHA ?? "", actor: env.GITHUB_ACTOR, admission: env.PAP2431_ADMISSION ?? "",
    jit: JSON.parse(env.PAP2431_RESOURCE_JIT ?? "null") as Admission["jit"],
  };
  validateAdmission(a);
  return a;
}
type Row = Record<string, string | number | null>;
const TABLES = ["access_permissions", "access_roles", "access_role_permissions", "access_role_assignments"] as const;
interface Snapshot { sql: string; value: string; rows: Row[]; columns: string[] }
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
  return { sql, value: row.snapshot, rows: rows.results, columns };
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
/** Metadata-only: preserve the canonical source semantics and every identity/grant/assignment. */
export async function reconcileReceptionScopes(db: D1Database, source: readonly PermissionDefinition[], a: Admission,
  revalidate: () => Promise<void>) {
  validateAdmission(a);
  const targets = new Set<string>(TARGETS);
  check(new Set(source.map(p => p.key)).size === source.length, "DUPLICATE_SOURCE");
  for (const key of TARGETS) {
    const d = source.find(p => p.key === key);
    check(d && d.domain === "workforce" && d.surfaceApplicability === "TOS" &&
      d.contextualPolicy === "SELF_STAFF_ONLY" && JSON.stringify(d.allowedScopes) === CURRENT &&
      d.accessKind === (key.endsWith("view_self") ? "read" : "mutation"), "SOURCE_DEFINITION_DRIFT");
  }
  await revalidate();
  const snapshots = await Promise.all(TABLES.map(t => snapshot(db, t)));
  const permissions = snapshots[0]!;
  const keys = permissions.rows.map(r => String(r.permission_key));
  check(new Set(keys).size === keys.length && TARGETS.every(k => keys.includes(k)), "EXACT_THREE_REQUIRED");
  for (const row of permissions.rows) {
    const canonical = source.find(d => d.key === row.permission_key);
    if (targets.has(String(row.permission_key))) {
      check(canonical && row.allowed_scopes_json === STALE &&
        serializePermissionRegistry([{ ...definitionFromRow(row), allowedScopes: ["CENTER"] }]) ===
        serializePermissionRegistry([canonical]), "TARGET_PRESTATE_DRIFT");
    } else if (canonical) {
      check(serializePermissionRegistry([definitionFromRow(row)]) === serializePermissionRegistry([canonical]), "UNRELATED_DEFINITION_DRIFT");
    }
  }
  const auditTable = "audit_events WHERE action='ACCESS_PERMISSION_SCOPE_RECONCILED' AND json_extract(payload_json,'$.jiraTask')='PAP-2431'";
  const audits = await count(db, auditTable);
  const revisions = await count(db, "access_permission_registry_revisions");
  check(audits === 0, "PRIOR_RECONCILIATION_STOP_FOR_READBACK");
  const plan = { task: "PAP-2431", epic: "PAP-938", sourceSha: a.sha, targets: TARGETS,
    from: ["GLOBAL", "CENTER"], to: ["CENTER"], preStateHash: hash(JSON.stringify(snapshots.map(s => s.value))),
    sourceHash: hash(serializePermissionRegistry(source)), registryRevisionCount: revisions, productionMutation: false };
  const planHash = hash(JSON.stringify(plan));
  if (a.mode === "DRY_RUN") return { ...plan, planHash, mode: a.mode, jitReceipt: a.jit.receipt, outcome: "DRY_RUN", writes: 0 };
  await revalidate();
  validateAdmission(a);
  const ctx = createRequestContext("staging"), at = new Date().toISOString();
  const event = createAuditEvent(ctx, AUDIT_ACTION, "access_permission_registry", null, {
    ...plan, planHash, jiraTask: "PAP-2431", authority: ADMISSION, githubActor: a.actor, jitReceipt: a.jit.receipt,
    founderApproval: "PAP-2431#61064", roleGrantsPerformed: false, assignmentChanges: false
  }, { type: "system", id: null }, at);
  const expectedRows = permissions.rows.map(r => targets.has(String(r.permission_key)) ?
    { ...r, allowed_scopes_json: CURRENT, updated_at: at } : r);
  const expectedSnapshot = JSON.stringify(expectedRows.map(r => permissions.columns.map(c => r[c])));
  const cas = snapshots.map(s => "(" + s.sql + ")=?").join(" AND ");
  const counts = "(SELECT COUNT(*) FROM access_permission_registry_revisions)=? AND (SELECT COUNT(*) FROM " + auditTable + ")=?";
  const marks = TARGETS.map(() => "?").join(",");
  const statements = [
    db.prepare("UPDATE access_permissions SET allowed_scopes_json=?,updated_at=? WHERE permission_key IN (" + marks +
      ") AND allowed_scopes_json=? AND " + cas + " AND " + counts)
      .bind(CURRENT, at, ...TARGETS, STALE, ...snapshots.map(s => s.value), revisions, audits),
    db.prepare("INSERT INTO audit_events (id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) " +
      "VALUES (CASE WHEN changes()=3 THEN ? ELSE NULL END,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(event.id, at, ctx.requestId, event.actorType, event.actorId, event.action, event.subjectType,
        event.subjectId, event.outcome, event.environment, JSON.stringify(event.payload), event.schemaVersion),
    db.prepare("SELECT CASE WHEN changes()=1 AND " + counts + " AND (" + permissions.sql + ")=? AND " +
      snapshots.slice(1).map(s => "(" + s.sql + ")=?").join(" AND ") +
      " THEN 1 ELSE json('PAP2431_ATOMIC_EFFECTS_INVALID') END AS exact")
      .bind(revisions, audits + 1, expectedSnapshot, ...snapshots.slice(1).map(s => s.value))
  ];
  const result = await new D1AtomicWriter(db).commit(statements);
  check(result.length === 3 && result.every(r => r.success === true) &&
    result[0]?.meta?.changes === 3 && result[1]?.meta?.changes === 1 &&
    (result[2]?.results[0] as { exact?: number } | undefined)?.exact === 1, "UNKNOWN_BATCH_OUTCOME_CANONICAL_READBACK_REQUIRED");
  const after = await Promise.all(TABLES.map(t => snapshot(db, t)));
  check(after[0]?.value === expectedSnapshot && after.slice(1).every((s, i) => s.value === snapshots[i + 1]!.value),
    "INVARIANCE_READBACK_FAILED");
  const own = await db.prepare("SELECT * FROM audit_events WHERE request_id=? AND action=?").bind(ctx.requestId, AUDIT_ACTION).all<Row>();
  check(own.success === true && own.results.length === 1 && own.results[0]?.id === event.id &&
    own.results[0]?.payload_json === JSON.stringify(event.payload) && own.results[0]?.environment === "staging" &&
    await count(db, auditTable) === audits + 1 && await count(db, "access_permission_registry_revisions") === revisions,
    "RECEIPT_READBACK_FAILED");
  return { ...plan, planHash, mode: a.mode, jitReceipt: a.jit.receipt, outcome: "PASS", writes: 4,
    requestId: ctx.requestId, auditEventId: event.id, roleGrantsUnchanged: true, assignmentsUnchanged: true, identitiesPreserved: true };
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
    // The admitted workflow checks exact clean HEAD immediately before invoking this process; no source writer is retained. Remote main and active version are revalidated here before each DB operation.
    setPhase("GITHUB_MAIN");
    check((await github<{ object: { sha: string } }>("git/ref/heads/main")).object.sha === a.sha, "MAIN_MOVED");
    setPhase("GITHUB_CI");
    successfulRun((await github<{ workflow_runs: Run[] }>(`actions/workflows/ci.yml/runs?head_sha=${a.sha}&branch=main&per_page=100`)).workflow_runs, a.sha, "CI", "push");
    setPhase("GITHUB_CD");
    const cd = successfulRun((await github<{ workflow_runs: Run[] }>(`actions/workflows/candidate-staging-deploy.yml/runs?head_sha=${a.sha}&branch=main&per_page=100`)).workflow_runs, a.sha, "Staging CD", "workflow_run");
    setPhase("PROVIDER_DEPLOYMENTS");
    const d = await provider<{ deployments: Parameters<typeof validateServing>[0] } | Parameters<typeof validateServing>[0]>("deployments?per_page=1");
    const deployments = Array.isArray(d) ? d : d.deployments;
    const versionId = deployments[0]?.versions[0]?.version_id;
    check(typeof versionId === "string" && /^[a-f0-9-]{36}$/.test(versionId), "ACTIVE_VERSION_ID_REQUIRED");
    setPhase("PROVIDER_VERSION");
    const active = await provider<ActiveVersion>(`versions/${versionId}`);
    setPhase("PROVIDER_SERVING");
    validateServing(deployments, active, a.sha, cd.id);
    setPhase("D1_PROVISION");
  };
  // All environment/config/source proofs precede construction and the first D1 query.
  await preflight();
  setPhase("D1_CONSTRUCTION");
  const db = createD1RestDatabase({ accountId: ACCOUNT, databaseId: DATABASE, token: env.CF_D1_TOKEN! });
  setPhase("D1_PROVISION");
  console.log(JSON.stringify(await reconcileReceptionScopes(db, PERMISSION_REGISTRY, a, preflight)));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let phase: FailurePhase = "ADMISSION";
  run(next => { phase = next; }).catch(error => {
    console.error(JSON.stringify(failureReceipt(error, phase)));
    process.exitCode = 1;
  });
}
