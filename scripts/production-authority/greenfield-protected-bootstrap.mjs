// PAP-1017: the protected candidate-only Center bootstrap job.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { buildGreenfieldBootstrapCenterPlan, readHostedBootstrapSource } from './greenfield-protected-admission-review.mjs';
import { makeCleanTargetTransport, parseExactMigrationTree } from './greenfield-hosted-clean-target.mjs';
import { collectGreenfieldProviderObservation, GREENFIELD_POST_REHEARSAL_V2_STATE } from './greenfield-provider-observer.mjs';

const account = '952c3c8a236f8e4cbcf6ee10b86ad70c';
const candidateDb = 'b7c0f18c-afc2-4f2c-beed-949838d9bbfd';
const prefix = '/accounts/' + account;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const workerName = /^[a-z0-9_][a-z0-9_-]*$/;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const configPath = fileURLToPath(new URL('../../ops/wrangler.greenfield-clean-candidate.json', import.meta.url));
const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false };

function requireProof(value, reason) {
  if (!value) throw Error(reason);
}

export function buildBootstrapRecoveryEvidence(plan, bookmark) {
  requireProof(plan?.target?.candidateDb === candidateDb &&
    /^[a-f0-9]+(?:-[a-f0-9]+)+$/.test(bookmark ?? '') && bookmark.length <= 128,
  'BOOTSTRAP_RECOVERY_BOOKMARK_INVALID');
  const evidence = {
    kind: 'PINO_GREENFIELD_BOOTSTRAP_RECOVERY_V1',
    coreSha: plan.coreSha,
    candidateDb: plan.target.candidateDb,
    predecessor: plan.predecessor,
    timestamp: plan.recoveryPointTimestamp,
    bookmark,
  };
  return { evidence, sha256: digest(evidence) };
}

// Extend the existing read-only provider transport only for version inventory
// and the exact historical candidate bookmark. Writes go through D1.batch.
export function makeExecutionReadTransport(token, timestamp, fetchImpl = fetch, {
  now = () => performance.now(), wait = delay, candidateState = "BLANK", cutoverRoutes = false,
} = {}) {
  // All execution reads share one start rate, including concurrent perimeter
  // scans. 325ms leaves headroom below the Cloudflare 1,200-per-five-minute limit.
  const intervalMs = 325;
  let nextStart = 0;
  let queue = Promise.resolve();
  let rateLimited = false;
  const fetchProvider = async (url, options) => {
    const slot = queue.then(async () => {
      if (rateLimited) return;
      const remaining = Math.ceil(nextStart - now());
      if (remaining > 0) await wait(remaining);
      nextStart = now() + intervalMs;
    });
    queue = slot;
    await slot;
    if (rateLimited) throw Error('BOOTSTRAP_PROVIDER_HTTP_429');
    let response;
    try {
      // The network timeout starts when the request is issued.
      response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(15000) });
    } catch {
      throw Error('BOOTSTRAP_PROVIDER_TRANSPORT_FAILED');
    }
    if (!response.ok) {
      const status = response.status;
      if (status === 429) rateLimited = true;
      throw Error(Number.isInteger(status) && status >= 400 && status <= 599
        ? 'BOOTSTRAP_PROVIDER_HTTP_' + status : 'BOOTSTRAP_PROVIDER_READ_FAILED');
    }
    return response;
  };
  requireProof(cutoverRoutes === false || (cutoverRoutes === true && candidateState === GREENFIELD_POST_REHEARSAL_V2_STATE), "CUTOVER_ROUTE_TRANSPORT_CONTEXT_REQUIRED");
  const read = makeCleanTargetTransport(token, fetchProvider, candidateState);
  return async input => {
    const list = input.path.startsWith(prefix + '/workers/scripts/') &&
      /^\/workers\/scripts\/[a-z0-9_][a-z0-9_-]*\/versions$/.test(input.path.slice(prefix.length));
    const bookmark = input.path === prefix + '/d1/database/' + candidateDb + '/time_travel/bookmark' && input.query?.timestamp === timestamp;
    const zones = cutoverRoutes && input.path === "/zones" && equal(input.query, {"account.id":account,page:1,per_page:50});
    const domain = cutoverRoutes && input.path === prefix + "/workers/domains" && input.query === undefined;
    const route = cutoverRoutes && /^\/zones\/[a-f0-9]{32}\/workers\/routes$/.test(input.path) && input.query === undefined;
    if (!list && !bookmark && !zones && !domain && !route) return read(input);
    requireProof(input.method === 'GET' && input.body === undefined, 'BOOTSTRAP_PROVIDER_PATH_FORBIDDEN');
    const url = new URL('https://api.cloudflare.com/client/v4' + input.path);
    if (list) {
      const page = input.query?.page;
      requireProof(Number.isSafeInteger(page) && page >= 1 && page <= 100, 'BOOTSTRAP_VERSION_PAGE_INVALID');
      url.searchParams.set('page', String(page));
      url.searchParams.set('per_page', '50');
    } else if (bookmark) {
      url.searchParams.set('timestamp', timestamp);
    } else if (zones) {
      for (const [key,value] of Object.entries(input.query)) url.searchParams.set(key,String(value));
    }
    const response = await fetchProvider(url, {
      method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    return response.json();
  };
}

const targetBindings = plan => [plan.target.candidateDb, plan.target.memberMedia, plan.target.staffDocuments, 'pino-media-cutover-pap1017'];

export async function observeBootstrapPerimeter({ request, plan, versionBindings = new Map(), heldServing = null }) {
  if (heldServing !== null) requireProof(uuid.test(heldServing?.version ?? "") && uuid.test(heldServing?.deployment ?? "") && heldServing.version !== plan.predecessor.version && heldServing.deployment !== plan.predecessor.deployment, "BOOTSTRAP_HELD_SERVING_IDENTITY_INVALID");
  const expectedServing = heldServing ?? plan.predecessor;
  const get = async (path, query) => {
    const response = await request({ method: 'GET', path: prefix + path, ...(query ? { query } : {}) });
    requireProof(response?.success === true, 'BOOTSTRAP_PERIMETER_READ_FAILED');
    return response;
  };
  const names = async () => {
    const { result, result_info: info } = await get('/workers/scripts');
    requireProof(Array.isArray(result) && result.length > 0 && result.length <= 100 &&
      result.every(row => typeof row?.id === 'string' && workerName.test(row.id)) &&
      new Set(result.map(row => row.id)).size === result.length &&
      (!info || (info.total_count === result.length && !info.cursor)), 'BOOTSTRAP_WORKER_INVENTORY_INCOMPLETE');
    return result.map(row => row.id).sort();
  };
  const serving = async path => {
    const deployment = (await get(path + '/deployments')).result?.deployments?.[0];
    const versions = deployment?.versions;
    requireProof(uuid.test(deployment?.id ?? '') && Array.isArray(versions) && versions.length > 0 &&
      versions.every(row => uuid.test(row.version_id) && Number.isFinite(row.percentage) && row.percentage > 0) &&
      versions.reduce((sum, row) => sum + row.percentage, 0) === 100 && new Set(versions.map(row => row.version_id)).size === versions.length,
    'BOOTSTRAP_ACTIVE_TRAFFIC_UNPROVEN');
    return deployment;
  };
  const previewVersions = async path => {
    const ids = new Set();
    const previews = [];
    for (let page = 1; page <= 100; page++) {
      const { result, result_info: info } = await get(path + '/versions', { page });
      const versions = result?.items;
      requireProof(Array.isArray(versions) && versions.length <= 50 &&
        versions.every(row => uuid.test(row.id) && !ids.has(row.id)) &&
        new Set(versions.map(row => row.id)).size === versions.length && !info?.cursor,
      'BOOTSTRAP_PREVIEW_INVENTORY_INCOMPLETE');
      for (const row of versions) {
        ids.add(row.id);
        if (row.metadata?.hasPreview !== false) previews.push(row.id);
      }
      if (versions.length < 50) {
        requireProof(info?.total_count === undefined || info.total_count === ids.size, 'BOOTSTRAP_PREVIEW_INVENTORY_INCOMPLETE');
        return previews;
      }
    }
    throw Error('BOOTSTRAP_PREVIEW_INVENTORY_INCOMPLETE');
  };

  const forbidden = targetBindings(plan);
  const storageForVersion = async (path, id) => {
    const key = path + '/versions/' + id;
    if (versionBindings.has(key)) return versionBindings.get(key);
    const version = (await get(key)).result;
    const bindings = version?.resources?.bindings;
    requireProof(version?.id === id && Array.isArray(bindings), 'BOOTSTRAP_VERSION_BINDINGS_UNPROVEN');
    const storage = bindings.flatMap(binding => {
      if (binding.type === 'd1') return [binding.id ?? binding.database_id];
      if (binding.type === 'r2_bucket') return [binding.bucket_name];
      return [];
    });
    requireProof(storage.every(value => typeof value === 'string' && value.length > 0), 'BOOTSTRAP_VERSION_BINDINGS_UNPROVEN');
    versionBindings.set(key, storage);
    return storage;
  };
  const workers = await names();
  requireProof(workers.includes('pino-core'), 'BOOTSTRAP_CORE_WORKER_MISSING');
  for (let i = 0; i < workers.length; i += 4) {
    await Promise.all(workers.slice(i, i + 4).map(async worker => {
      const path = '/workers/scripts/' + worker;
      const [deployment, initial] = await Promise.all([serving(path), get(path + '/subdomain')]);
      const subdomain = initial.result;
      requireProof(typeof subdomain?.enabled === 'boolean' && typeof subdomain.previews_enabled === 'boolean',
        'BOOTSTRAP_PREVIEW_CONFIG_UNPROVEN');
      if (worker === 'pino-core') {
        requireProof(!subdomain.enabled && !subdomain.previews_enabled && deployment.id === expectedServing.deployment &&
          deployment.versions.length === 1 && deployment.versions[0].version_id === expectedServing.version,
        'BOOTSTRAP_PREDECESSOR_DRIFT');
      }
      const previews = subdomain.previews_enabled ? await previewVersions(path) : [];
      const ids = [...new Set([...deployment.versions.map(row => row.version_id), ...previews])];
      for (let j = 0; j < ids.length; j += 8) {
        await Promise.all(ids.slice(j, j + 8).map(async id => {
          const storage = await storageForVersion(path, id);
          if (heldServing !== null && worker === "pino-core" && id === heldServing.version) {
            requireProof(equal([...storage].sort(), [plan.target.candidateDb, plan.target.media, plan.target.memberMedia, plan.target.staffDocuments].sort()), "BOOTSTRAP_HELD_CANDIDATE_BINDINGS_DRIFT");
          } else requireProof(storage.every(value => !forbidden.includes(value)), "BOOTSTRAP_CANDIDATE_EXPOSED");
          if (worker === 'pino-core' && id === plan.predecessor.version) {
            requireProof(storage.includes(plan.target.oldDb) && storage.includes(plan.target.media), 'BOOTSTRAP_PREDECESSOR_BINDINGS_DRIFT');
          }
        }));
      }
      const [lateDeployment, lateConfig, latePreviews] = await Promise.all([
        serving(path), get(path + '/subdomain'), subdomain.previews_enabled ? previewVersions(path) : [],
      ]);
      requireProof(equal(deployment, lateDeployment) && equal(subdomain, lateConfig.result) && equal(previews, latePreviews),
        'BOOTSTRAP_PERIMETER_DRIFT');
    }));
  }
  requireProof(equal(await names(), workers), 'BOOTSTRAP_WORKER_INVENTORY_DRIFT');
}

export async function executeProtectedBootstrap({
  admission, config, migrations, request, recheckRequest, open, executeCenter,
  observeTarget = collectGreenfieldProviderObservation, now = Date.now,
}) {
  const plan = admission?.bootstrapPlan?.plan;
  const timestamp = plan?.recoveryPointTimestamp;
  const time = Date.parse(timestamp);
  requireProof(Number.isFinite(time) && new Date(time).toISOString() === timestamp && time < now(),
    'BOOTSTRAP_RECOVERY_TIMESTAMP_INVALID');
  // Nothing can connect to D1 for execution unless the live hosted request,
  // candidate footprint and historical recovery point all match this plan.
  recheckRequest();
  const bookmark = await request({
    method: 'GET', path: prefix + '/d1/database/' + candidateDb + '/time_travel/bookmark', query: { timestamp },
  });
  requireProof(bookmark?.success === true, 'BOOTSTRAP_RECOVERY_BOOKMARK_UNVERIFIED');
  const recovery = buildBootstrapRecoveryEvidence(plan, bookmark.result?.bookmark);
  requireProof(recovery.sha256 === plan.recoveryEvidenceSha256, 'BOOTSTRAP_RECOVERY_EVIDENCE_DRIFT');
  const isolation = {
    planSha256: admission.bootstrapPlan.planSha256,
    windowId: plan.windowId,
    recoveryEvidenceSha256: recovery.sha256,
    receiptSha256: digest({ planSha256: admission.bootstrapPlan.planSha256, windowId: plan.windowId, recoveryEvidenceSha256: recovery.sha256 }),
  };
  const centerPlan = buildGreenfieldBootstrapCenterPlan({ admission, isolation });
  const observed = await observeTarget({ request, accountId: account, expectedSourceSha: plan.coreSha });
  requireProof(observed.status === 'PROVIDER_SNAPSHOT_ONLY' && observed.stagingServing.sourceMatches &&
    observed.baselineServing.deploymentId === plan.predecessor.deployment && observed.baselineServing.versionId === plan.predecessor.version &&
    equal(observed.ledger, migrations), 'BOOTSTRAP_FRESH_TARGET_UNVERIFIED');

  // Only immutable binding configuration is reusable within the attempt.
  // Refresh serving deployments, preview configuration and membership each time.
  const versionBindings = new Map();
  const readObservation = async () => {
    await observeBootstrapPerimeter({ request, plan, versionBindings });
    recheckRequest();
    return {
      currentMain: centerPlan.sourceSha, manifestHash: centerPlan.manifestHash, phase: 'ISOLATED_CANDIDATE_BOOTSTRAP',
      activeDb: centerPlan.oldDb, boundDb: centerPlan.candidateDb, activeVersion: centerPlan.oldVersion,
      activeDeployment: centerPlan.oldDeployment, traffic: 100, candidateTraffic: 0, candidateServingBindings: 0,
      isolationReceiptHash: centerPlan.isolationReceiptHash, observedAt: new Date(now()).toISOString(),
    };
  };
  await readObservation();
  const result = await executeCenter(config, migrations, centerPlan, open, readObservation, () => new Date(now()));
  const exactCommit = result.sessionClosed === true &&
    (result.status === 'EXACT_CENTER_COMMIT_OBSERVED' || result.status === 'EXACT_CENTER_ALREADY_COMMITTED');
  return {
    status: exactCommit ? 'CANDIDATE_CENTER_BOOTSTRAP_VERIFIED' : 'HOLD',
    planSha256: centerPlan.manifestHash,
    isolationReceiptSha256: centerPlan.isolationReceiptHash,
    recoveryEvidenceSha256: recovery.sha256,
    candidateDb: centerPlan.candidateDb,
    result,
    ...noRelease,
  };
}

async function main() {
  const env = process.env;
  requireProof(env.GITHUB_JOB === 'candidate-bootstrap' && env.GITHUB_ACTOR_ID === '56582243' &&
    pathIsHosted(env.RUNNER_TEMP) && process.cwd() === env.GITHUB_WORKSPACE && process.argv.length === 2,
    'PROTECTED_BOOTSTRAP_JOB_REQUIRED');
  const { admission, migrationTree, recheckRequest } = readHostedBootstrapSource(env);
  const plan = admission.bootstrapPlan.plan;
  const migrations = parseExactMigrationTree(migrationTree, readdirSync('migrations'));
  const { executeCleanCandidateCenterSession } = await import('../../ops/greenfield-clean-candidate-runtime.ts');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const open = async () => {
    const { getPlatformProxy } = await import('wrangler');
    return getPlatformProxy({ configPath, remoteBindings: true, persist: false });
  };
  const report = await executeProtectedBootstrap({
    admission, config, migrations,
    request: makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN, plan.recoveryPointTimestamp),
    recheckRequest, open, executeCenter: executeCleanCandidateCenterSession,
  });
  return report;
}

const pathIsHosted = path => typeof path === 'string' && isAbsolute(path);
function publishReceipt(report) {
  const bytes = JSON.stringify(report) + '\n';
  if (process.env.GITHUB_JOB === 'candidate-bootstrap' && pathIsHosted(process.env.RUNNER_TEMP)) {
    writeFileSync(join(process.env.RUNNER_TEMP, 'greenfield-candidate-bootstrap.json'), bytes, { mode: 0o600 });
  }
  process.stdout.write(bytes);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let report;
  try {
    report = await main();
  } catch (error) {
    const reason = /^[A-Z0-9_]+$/.test(error?.message ?? '') ? error.message : 'BOOTSTRAP_EXECUTION_FAILED';
    report = { status: 'HOLD', reason, ...noRelease };
  }
  publishReceipt(report);
  if (report.status === 'HOLD') process.exitCode = 1;
}
