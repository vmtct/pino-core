// PAP-1017: independent provider reads wired into the private phase controller.
// Only an admitted protected runner may supply assertWindow and the credential.
// This module has no CLI, environment-secret lookup, deployment, or release
// authority. A snapshot alone does not establish an exclusive operating window.
import { createPrivateCenterAttemptStore, type PrivateCenterAttemptBucket } from "./greenfield-private-center-attempt-store";
import { createPrivateCenterControl } from "./greenfield-private-center-control";
import type { PrivateCenterWindow } from "./greenfield-private-center-workflow";
import type { PrivateCenterGrantContext } from "./greenfield-private-center-grant";
import type { CleanCutoverCenterObservation } from "./greenfield-initial-center-bootstrap-plan";

type Phase = PrivateCenterGrantContext["phase"];
type Reply = Awaited<ReturnType<Parameters<typeof createPrivateCenterControl>[0]["request"]>>;
type Request = Parameters<typeof createPrivateCenterControl>[0]["request"];
type Binding = { name?: string; type?: string; id?: string; database_id?: string;
  bucket_name?: string; text?: string; workflow_name?: string; script_name?: string; service?: string };
type WorkerVersion = { id?: string; resources?: { bindings?: Binding[] } };
type Deployment = { id?: string; versions?: { version_id?: string; percentage?: number }[] };
const account = "/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c";
const candidate = "b7c0f18c-afc2-4f2c-beed-949838d9bbfd";
const old = "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71";
const name = "pino-core-pap1017-private-center";
const workflowPath = account + "/workflows/" + name;
const privateBuckets = ["pino-member-media-cutover-pap1017", "pino-staff-documents-cutover-pap1017", "pino-media-cutover-pap1017"];
const tables = "access_users access_roles access_role_assignments access_staff_password_credentials persons centers workforce_staff_members workforce_staff_registration_requests parent_users student_profiles subscriptions running_classes access_bootstrap_state access_person_view_sessions delivery_opening_evidence_events delivery_checklist_item_revisions delivery_running_class_checklist_revisions delivery_class_checklist_snapshots pinoria_guest_house_visits pinoria_guest_house_visit_receipts".split(" ");
const sql = "SELECT name FROM d1_migrations ORDER BY id; PRAGMA quick_check; PRAGMA foreign_key_check; " +
  tables.map(t => "SELECT COUNT(*) AS n FROM " + t).join("; ") +
  "; SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='delivery_opening_evidence_events_pre_checklist'" +
  "; SELECT id,center_key,display_name,time_zone,status FROM centers LIMIT 2" +
  "; SELECT idempotency_key_hash,request_fingerprint,subject_id,result_json FROM command_receipts WHERE command_scope='platform.greenfield.center.bootstrap.v1' LIMIT 2" +
  "; SELECT subject_id,payload_json,environment,actor_type,actor_id,outcome FROM audit_events WHERE action='PLT_GREENFIELD_INITIAL_CENTER_BOOTSTRAPPED' LIMIT 2";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const worker = /^[a-z0-9_][a-z0-9_-]*$/;
function need(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}
const hash = async (v: string) => Array.from(new Uint8Array(await crypto.subtle.digest(
  "SHA-256", new TextEncoder().encode(v))), b => b.toString(16).padStart(2, "0")).join("");

// Fixed scope: provider metadata, one candidate-only SELECT/PRAGMA query,
// and the already-pinned Workflow create/phase events. No arbitrary SQL,
// URL, delete, secret operation or upload is possible here.
export function makePrivateCenterTransport(token: string, instanceId: string, fetchImpl: typeof fetch = fetch): Request {
  need(typeof token === "string" && token.length > 0 && token.length <= 8192 &&
    !Array.from(token).some(c => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127) && /^[A-Za-z0-9_-]{1,100}$/.test(instanceId), "PRIVATE_CENTER_TRANSPORT_PIN");
  const instance = workflowPath + "/instances/" + instanceId;
  return async a => {
    const p = a.path;
    const rest = p.startsWith(account + "/") ? p.slice(account.length) : "";
    const workerRead = /^\/workers\/scripts\/[a-z0-9_][a-z0-9_-]*\/(settings|deployments|subdomain|versions\/[a-f0-9-]{36})$/.test(rest);
    const bucketRead = privateBuckets.some(b => ["/objects?per_page=1", "/domains/custom", "/domains/managed"]
      .some(s => rest === "/r2/buckets/" + b + s));
    const get = a.method === "GET" && a.body === undefined &&
      (workerRead || bucketRead || rest === "/workers/scripts" || rest === "/workers/domains?service=" + name ||
        p === workflowPath || p === workflowPath + "/instances?per_page=100" || p === instance);
    const query = a.method === "POST" && p === account + "/d1/database/" + candidate + "/query" &&
      JSON.stringify(a.body) === JSON.stringify({ sql });
    const create = a.method === "POST" && p === workflowPath + "/instances";
    const event = a.method === "POST" && ["PREPARE", "COMMIT", "READBACK"].some(x => p === instance + "/events/PAP1017_" + x);
    if (create) {
      const b = a.body as { instance_id?: string; params?: string };
      need(b?.instance_id === instanceId && typeof b.params === "string" &&
        Object.keys(b).length === 2 && /^\{"windowId":"[a-f0-9-]{36}"\}$/.test(b.params), "PRIVATE_CENTER_CREATE_BODY");
    }
    if (event) {
      const b = a.body as { payload?: string; signature?: string };
      need(b && Object.keys(b).length === 2 && typeof b.payload === "string" && b.payload.length <= 8192 &&
        typeof b.signature === "string" && /^[A-Za-z0-9_-]{86}$/.test(b.signature), "PRIVATE_CENTER_EVENT_BODY");
    }
    need(get || query || create || event, "PRIVATE_CENTER_PATH_FORBIDDEN");
    const response = await fetchImpl("https://api.cloudflare.com/client/v4" + p, {
      method: a.method, headers: { Authorization: "Bearer " + token, Accept: "application/json",
        ...(a.method === "POST" ? { "Content-Type": "application/json" } : {}) },
      ...(a.method === "POST" ? { body: JSON.stringify(a.body) } : {}),
      redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    need(response.ok && response.body, "PRIVATE_CENTER_PROVIDER_FAILED");
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const r = await reader.read();
        if (r.done) break;
        length += r.value.byteLength;
        need(length <= 4 * 1024 * 1024, "PRIVATE_CENTER_RESPONSE_TOO_LARGE");
        chunks.push(r.value);
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const b of chunks) { bytes.set(b, offset); offset += b.length; }
    const result = JSON.parse(new TextDecoder().decode(bytes)) as Reply;
    need(result?.success === true, "PRIVATE_CENTER_PROVIDER_FAILED");
    return result;
  };
}

export function createPrivateCenterPhaseObserver(input: {
  window: PrivateCenterWindow;
  workerVersion: string; workerDeployment: string;
  request: Request;
  // Must be a protected in-process authority check, never a boolean or
  // caller-supplied artifact: independently recheck actual exclusive window,
  // operating window with no competing writer, preview/route/service/queue
  // perimeter, shared effects and exact approval. Throw on missing or stale evidence.
  assertWindow: (phase: Phase) => Promise<void>;
  currentMain: () => Promise<string>;
  clock?: () => Date;
}) {
  const win = JSON.parse(JSON.stringify(input.window)) as PrivateCenterWindow;
  const { request, workerVersion, workerDeployment, assertWindow, currentMain } = input;
  const clock = input.clock ?? (() => new Date());
  const p = win.plan;
  need(p.candidateDb === candidate && p.oldDb === old && uuid.test(workerVersion) &&
    uuid.test(workerDeployment) && typeof assertWindow === "function" && typeof currentMain === "function",
    "PRIVATE_CENTER_OBSERVER_PIN");
  const get = async (path: string) => {
    const r = await request({ method: "GET", path: account + path });
    need(r?.success === true, "PRIVATE_CENTER_PROVIDER_FAILED");
    return r.result;
  };
  const names = async () => {
    const r = await request({ method: "GET", path: account + "/workers/scripts" });
    const rows = r.result as { id?: string }[];
    const info = r.result_info as { total_count?: number; cursor?: string | null } | undefined;
    need(r.success === true && Array.isArray(rows) && rows.length > 0 && rows.length <= 100 &&
      rows.every(x => typeof x.id === "string" && worker.test(x.id)) &&
      new Set(rows.map(x => x.id)).size === rows.length &&
      (!info || (info.total_count === rows.length && !info.cursor)), "PRIVATE_CENTER_WORKER_CENSUS");
    return rows.map(x => x.id!).sort();
  };
  const serving = async (n: string) => {
    const r = await get("/workers/scripts/" + n + "/deployments") as { deployments?: Deployment[] };
    const d = r?.deployments?.[0];
    need(d?.id && uuid.test(d.id) && Array.isArray(d.versions) && d.versions.length > 0 &&
      d.versions.length <= 10 && d.versions.every(v => v.version_id && uuid.test(v.version_id) &&
        typeof v.percentage === "number" && v.percentage > 0) &&
      new Set(d.versions.map(v => v.version_id)).size === d.versions.length &&
      Math.abs(d.versions.reduce((s, v) => s + v.percentage!, 0) - 100) < 1e-8,
    "PRIVATE_CENTER_SERVING_UNPROVEN");
    return { id: d.id, versions: [...d.versions].sort((a, b) => a.version_id!.localeCompare(b.version_id!)) };
  };
  const dbId = (b: Binding) => b.id ?? b.database_id;
  const checkBindings = (bindings: Binding[] | undefined, script: string) => {
    need(Array.isArray(bindings) && bindings.every(b => typeof b.name === "string" && typeof b.type === "string") &&
      new Set(bindings.map(b => b.name)).size === bindings.length, "PRIVATE_CENTER_BINDINGS_UNPROVEN");
    if (script === name) {
      const db = bindings.find(b => b.name === "DB");
      const pin = bindings.find(b => b.name === "PINO_PRIVATE_CENTER_WINDOW");
      const wf = bindings.find(b => b.name === "CENTER_WORKFLOW");
      need(bindings.length === 3 && db?.type === "d1" && dbId(db) === candidate &&
        pin?.type === "plain_text" && pin.text === JSON.stringify(win) &&
        wf?.type === "workflow" && wf.workflow_name === name && (!wf.script_name || wf.script_name === name),
      "PRIVATE_CENTER_EXACT_BINDINGS");
    } else {
      need(!bindings.some(b => (b.type === "d1" && dbId(b) === candidate) ||
        (b.type === "r2_bucket" && privateBuckets.includes(b.bucket_name ?? "")) ||
        b.service === name || b.script_name === name || b.workflow_name === name), "PRIVATE_CENTER_EXTERNAL_REFERENCE");
      if (script === "pino-core") {
        const storage = bindings.filter(b => ["d1", "r2_bucket"].includes(b.type ?? ""));
        need(storage.length === 3 &&
          storage.some(b => b.name === "DB" && b.type === "d1" && dbId(b) === old) &&
          storage.some(b => b.name === "MEDIA" && b.type === "r2_bucket" && b.bucket_name === "pino-media") &&
          storage.some(b => b.name === "STAFF_DOCUMENTS" && b.type === "r2_bucket" && b.bucket_name === "pino-staff-documents-prod"),
        "PRIVATE_CENTER_PREDECESSOR_BINDINGS");
      }
    }
  };
  const checkPin = (n: string, d: Awaited<ReturnType<typeof serving>>) => {
    if (n === "pino-core" || n === name) need(d.versions.length === 1 && d.versions[0]?.percentage === 100 &&
      d.id === (n === name ? workerDeployment : p.oldDeployment) &&
      d.versions[0].version_id === (n === name ? workerVersion : p.oldVersion),
    "PRIVATE_CENTER_DEPLOYMENT_DRIFT");
  };
  const readD1 = async (phase: Phase) => {
    const r = await request({ method: "POST", path: account + "/d1/database/" + candidate + "/query", body: { sql } });
    type Row = Record<string, unknown>;
    const rows = r.result as { success?: boolean; results?: Row[]; meta?: { changes?: number; changed_db?: boolean } }[];
    need(r.success === true && Array.isArray(rows) && rows.length === tables.length + 7 &&
      rows.every(x => x.success === true && Array.isArray(x.results) && x.meta?.changes === 0 &&
        x.meta.changed_db === false), "PRIVATE_CENTER_D1_READ_UNPROVEN");
    const result = (i: number) => rows[i]!.results!;
    need(JSON.stringify(result(0).map(x => x.name)) === JSON.stringify(win.migrations) &&
      result(1).length === 1 && result(1)[0]?.quick_check === "ok" && result(2).length === 0,
    "PRIVATE_CENTER_D1_SCHEMA_DRIFT");
    const after = phase === "READBACK";
    for (const [i, t] of tables.entries()) {
      const q = result(i + 3);
      need(q.length === 1 && q[0]?.n === (after && t === "centers" ? 1 : 0), "PRIVATE_CENTER_D1_COUNT_DRIFT");
    }
    need(result(tables.length + 3).length === 1 && result(tables.length + 3)[0]?.n === 0,
      "PRIVATE_CENTER_D1_TEMP_TABLE");
    const [centers, receipts, audits] = [4, 5, 6].map(i => result(tables.length + i));
    need([centers, receipts, audits].every(x => x?.length === (after ? 1 : 0)), "PRIVATE_CENTER_RECEIPT_COUNT");
    if (after) {
      const c = centers![0]!, r = receipts![0]!, a = audits![0]!;
      const id = c.id;
      need(typeof id === "string" && c.center_key === "can-tho" &&
        c.display_name === "C\u1ea7n Th\u01a1" && c.time_zone === "Asia/Ho_Chi_Minh" && c.status === "active",
      "PRIVATE_CENTER_CANONICAL_MEANING");
      const identity = { mode: p.mode, sourceSha: p.sourceSha, manifestHash: p.manifestHash,
        authorizationHash: p.authorizationHash, issueNumber: p.issueNumber, runId: p.runId,
        runAttempt: p.runAttempt, candidateDb: p.candidateDb, oldDb: p.oldDb,
        oldVersion: p.oldVersion, oldDeployment: p.oldDeployment, windowId: p.windowId,
        isolationReceiptHash: p.isolationReceiptHash };
      const expected = { centerId: id, centerKey: c.center_key, displayName: c.display_name,
        timeZone: c.time_zone, status: c.status, ...identity };
      const fingerprint = await hash(JSON.stringify(identity));
      const key = await hash("platform.greenfield.center.bootstrap.v1\n" + candidate + "\n" + p.manifestHash + "\n" + p.issueNumber);
      need(r.subject_id === id && r.request_fingerprint === fingerprint && r.idempotency_key_hash === key &&
        r.result_json === JSON.stringify(expected) && a.subject_id === id &&
        a.payload_json === JSON.stringify({ ...expected, idempotencyKeyHash: key, requestFingerprint: fingerprint }) &&
        a.environment === "production" && a.actor_type === "system" && a.actor_id === null && a.outcome === "succeeded",
      "PRIVATE_CENTER_RECEIPT_DRIFT");
      return id;
    }
    return undefined;
  };
  return async (phase: Phase): Promise<CleanCutoverCenterObservation & { centerId?: string }> => {
    need(["PREPARE", "COMMIT", "READBACK"].includes(phase), "PRIVATE_CENTER_PHASE_INVALID");
    const start = clock().getTime();
    await assertWindow(phase);
    need(await currentMain() === p.sourceSha, "PRIVATE_CENTER_MAIN_DRIFT");
    const first = await names();
    need(first.includes("pino-core") && first.includes(name), "PRIVATE_CENTER_WORKERS_MISSING");
    for (let i = 0; i < first.length; i += 5) await Promise.all(first.slice(i, i + 5).map(async n => {
      const d = await serving(n);
      checkPin(n, d);
      const settings = await get("/workers/scripts/" + n + "/settings") as { bindings?: Binding[] };
      checkBindings(settings?.bindings, n);
      await Promise.all(d.versions.map(async v => {
        const version = await get("/workers/scripts/" + n + "/versions/" + v.version_id) as WorkerVersion;
        need(version?.id === v.version_id, "PRIVATE_CENTER_VERSION_DRIFT");
        checkBindings(version.resources?.bindings, n);
      }));
      need(JSON.stringify(d) === JSON.stringify(await serving(n)), "PRIVATE_CENTER_DEPLOYMENT_DRIFT");
    }));
    const [sub, domains] = await Promise.all([
      get("/workers/scripts/" + name + "/subdomain"), get("/workers/domains?service=" + name),
    ]) as [{ enabled?: boolean; previews_enabled?: boolean }, unknown];
    need(sub?.enabled === false && sub.previews_enabled === false &&
      Array.isArray(domains) && domains.length === 0, "PRIVATE_CENTER_PUBLIC_INGRESS");
    await Promise.all(privateBuckets.map(async b => {
      const [objects, custom, managed] = await Promise.all([
        request({ method: "GET", path: account + "/r2/buckets/" + b + "/objects?per_page=1" }),
        get("/r2/buckets/" + b + "/domains/custom"), get("/r2/buckets/" + b + "/domains/managed"),
      ]) as [Reply, { domains?: unknown[] }, { enabled?: boolean }];
      need(objects.success === true && Array.isArray(objects.result) && objects.result.length === 0 &&
        !objects.result_info?.cursor && !(objects.result_info as { is_truncated?: boolean } | undefined)?.is_truncated &&
        Array.isArray(custom?.domains) && custom.domains.length === 0 && managed?.enabled === false,
      "PRIVATE_CENTER_R2_DRIFT");
    }));
    const centerId = await readD1(phase);
    need(JSON.stringify(first) === JSON.stringify(await names()), "PRIVATE_CENTER_CENSUS_DRIFT");
    checkPin(name, await serving(name));
    checkPin("pino-core", await serving("pino-core"));
    need(await currentMain() === p.sourceSha, "PRIVATE_CENTER_MAIN_DRIFT");
    await assertWindow(phase);
    const now = clock();
    need(Number.isFinite(start) && now.getTime() >= start && now.getTime() - start <= 120_000,
      "PRIVATE_CENTER_OBSERVATION_EXPIRED");
    // The single private binding is not a public/business-serving binding.
    // The protected assertWindow must establish that distinction independently.
    return { currentMain: p.sourceSha, manifestHash: p.manifestHash,
      phase: "ISOLATED_CANDIDATE_BOOTSTRAP", activeDb: old, boundDb: candidate,
      activeVersion: p.oldVersion, activeDeployment: p.oldDeployment, traffic: 100,
      candidateTraffic: 0, candidateServingBindings: 0, isolationReceiptHash: p.isolationReceiptHash,
      observedAt: now.toISOString(), ...(centerId === undefined ? {} : { centerId }) };
  };
}

// Actual composition: a protected host uses the fixed provider transport and
// independent phase reads, not caller-supplied observations.
export function createObservedPrivateCenterControl(input: Omit<Parameters<typeof createPrivateCenterPhaseObserver>[0], "request"> & {
  token: string; workflowId: string; workflowVersionId: string; signingKey: CryptoKey; fetchImpl?: typeof fetch;
  attemptBucket: PrivateCenterAttemptBucket;
}) {
  const request = makePrivateCenterTransport(input.token, input.window.instanceId, input.fetchImpl);
  const observe = createPrivateCenterPhaseObserver({ ...input, request });
  const expectedSource = input.window.plan.sourceSha;
  const assertWindow: typeof input.assertWindow = async phase => {
    need(await input.currentMain() === expectedSource, "PRIVATE_CENTER_SOURCE_DRIFT");
    await input.assertWindow(phase);
  };
  return createPrivateCenterControl({ window: input.window, workflowId: input.workflowId,
    workflowVersionId: input.workflowVersionId, signingKey: input.signingKey,
    request, observe, assertWindow, attemptStore: createPrivateCenterAttemptStore(input.attemptBucket), ...(input.clock ? { clock: input.clock } : {}) });
}
