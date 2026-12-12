// PAP-2702: independent GET-only readback for the disposable M4C cohort.
// The protected host supplies the separately authenticated reader.
import { check, exactKeys, hashBytes, hashCanonical, plain, same, unique, uuid } from './core-cd-v2-canonical.mjs';
import { m4BootstrapScope } from './core-cd-v2-m4-bootstrap.mjs';
import {
  decodeNativeInteger, decodeNativeMetadata, decodeNativeWorkerDeployment, decodeNativeWorkerVersion,
} from './core-cd-v2-native-metadata.mjs';

const id32 = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const page = per_page => ({ page: 1, per_page });

function completePage(envelope, rows, perPage) {
  const p = envelope.result_info;
  check(Array.isArray(rows) && rows.length < perPage && plain(p) &&
    decodeNativeInteger(p.page) === 1 && decodeNativeInteger(p.per_page) === perPage &&
    decodeNativeInteger(p.count) === rows.length && decodeNativeInteger(p.total_count) === rows.length &&
    (!Object.hasOwn(p, 'total_pages') || [Math.ceil(rows.length / perPage), 1].includes(decodeNativeInteger(p.total_pages))) &&
    !Object.hasOwn(p, 'cursor'), 'M4C_NATIVE_INCOMPLETE_PAGE');
  return rows;
}

function modules(row, versionId) {
  const { modules: rows, ...metadata } = row;
  const version = decodeNativeWorkerVersion(metadata, versionId);
  check(row.main_module === 'index.js' && version.compatibilityDate === '2026-12-12' &&
    same(version.compatibilityFlags, []) && Array.isArray(rows) && rows.length === 1, 'M4C_NATIVE_MODULE_METADATA');
  const part = rows[0];
  exactKeys(part, ['name', 'content_type', 'content_base64'], 'M4C_NATIVE_MODULE_SHAPE');
  check(part.name === 'index.js' && part.content_type === 'application/javascript+module' &&
    typeof part.content_base64 === 'string' && part.content_base64.length <= 4096, 'M4C_NATIVE_MODULE_PIN');
  const bytes = Buffer.from(part.content_base64, 'base64');
  check(bytes.length > 0 && bytes.toString('base64') === part.content_base64, 'M4C_NATIVE_MODULE_ENCODING');
  check(typeof version.annotations['workers/tag'] === 'string', 'M4C_NATIVE_VERSION_TAG');
  return { id: versionId, tag: version.annotations['workers/tag'], moduleSha256: hashBytes(bytes), bindings: version.bindings };
}

export function createM4cNativeInventoryReader({ target, r2CreatedAt, read, clock = () => new Date().toISOString() }) {
  const scope = m4BootstrapScope();
  exactKeys(target, ['accountId', 'workerId', 'workerName', 'd1Id', 'd1Name', 'r2Name', 'r2Jurisdiction'], 'M4C_NATIVE_TARGET_SHAPE');
  check(target.accountId === scope.accountId && id32(target.workerId) && target.workerName === scope.name &&
    uuid(target.d1Id) && target.d1Name === scope.name && target.r2Name === scope.name &&
    target.r2Jurisdiction === 'default', 'M4C_NATIVE_DISPOSABLE_TARGET');
  check(typeof r2CreatedAt === 'string' && Number.isFinite(Date.parse(r2CreatedAt)) &&
    typeof read === 'function' && typeof clock === 'function', 'M4C_NATIVE_READ_INTERFACE');

  const pinned = structuredClone(target);
  const root = '/accounts/' + pinned.accountId;
  const script = root + '/workers/scripts/' + pinned.workerName;
  const worker = root + '/workers/workers/' + pinned.workerId;

  return async function readInventory(requestedTarget) {
    check(same(requestedTarget, pinned), 'M4C_NATIVE_REQUEST_TARGET_DRIFT');
    const observedAt = clock();
    check(iso(observedAt), 'M4C_NATIVE_CLOCK');
    const evidence = [];
    const get = async (path, query = {}) => {
      const request = { method: 'GET', path, query };
      const raw = await read(request);
      const at = clock();
      check(iso(at) && Date.parse(at) >= Date.parse(evidence.at(-1)?.at ?? observedAt) &&
        Date.parse(at) - Date.parse(observedAt) <= 120000, 'M4C_NATIVE_READ_WINDOW');
      const envelope = decodeNativeMetadata(raw);
      check(envelope.success === true && Array.isArray(envelope.errors) && envelope.errors.length === 0 &&
        Object.hasOwn(envelope, 'result'), 'M4C_NATIVE_PROVIDER_STOP');
      evidence.push({ request, rawSha256: hashBytes(raw), at });
      return envelope;
    };
    const inventory = async () => {
      const identity = (await get(worker)).result;
      check(identity?.id === pinned.workerId && identity.name === pinned.workerName &&
        identity.subdomain?.enabled === false && identity.subdomain?.previews_enabled === false, 'M4C_NATIVE_WORKER_PERIMETER');
      const d1 = (await get(root + '/d1/database/' + pinned.d1Id)).result;
      check(d1?.uuid === pinned.d1Id && d1.name === pinned.d1Name, 'M4C_NATIVE_D1_IDENTITY');
      const bucketPath = root + '/r2/buckets/' + pinned.r2Name;
      const bucket = (await get(bucketPath)).result;
      check(bucket?.name === pinned.r2Name && bucket.jurisdiction === pinned.r2Jurisdiction &&
        bucket.creation_date === r2CreatedAt, 'M4C_NATIVE_R2_IDENTITY');
      const r2Managed = (await get(bucketPath + '/domains/managed')).result;
      const r2Domains = (await get(bucketPath + '/domains/custom')).result;
      check(r2Managed?.enabled === false && Array.isArray(r2Domains?.domains) && r2Domains.domains.length === 0, 'M4C_NATIVE_R2_PERIMETER');

      const versionsPage = await get(worker + '/versions', page(10));
      const ids = completePage(versionsPage, versionsPage.result, 10).map(v => v?.id);
      check(ids.length <= 3 && ids.every(uuid) && unique(ids), 'M4C_NATIVE_VERSION_INVENTORY');
      const deployments = await get(script + '/deployments', page(10));
      const deployed = completePage(deployments, deployments.result?.deployments, 10);
      check(deployed.length <= 1, 'M4C_NATIVE_DEPLOYMENT_INVENTORY');
      const serving = deployed.length ? decodeNativeWorkerDeployment(deployed[0]) : null;
      check(serving ? ids.includes(serving.versionId) && identity.deployed_on !== null : identity.deployed_on === null, 'M4C_NATIVE_UNKNOWN_SERVING');

      const scheduled = (await get(script + '/schedules')).result?.schedules;
      check(Array.isArray(scheduled) && scheduled.length === 0, 'M4C_NATIVE_CRON_PERIMETER');
      const domains = await get(root + '/workers/domains', { service: pinned.workerName });
      check(Array.isArray(domains.result) && domains.result.length === 0 &&
        decodeNativeInteger(domains.result_info?.total_count) === 0 && !Object.hasOwn(domains.result_info, 'cursor'), 'M4C_NATIVE_DOMAIN_PERIMETER');

      const zonePage = await get('/zones', { 'account.id': pinned.accountId, ...page(50) });
      const zones = completePage(zonePage, zonePage.result, 50);
      check(zones.length > 0 && zones.every(z => id32(z?.id) && z.account?.id === pinned.accountId) &&
        unique(zones.map(z => z.id)), 'M4C_NATIVE_ACCOUNT_ZONE_INVENTORY');
      const zoneIds = zones.map(z => z.id).sort();
      const routes = [];
      for (const zone of zoneIds) {
        const snapshot = await get('/zones/' + zone + '/workers/routes');
        check(Array.isArray(snapshot.result) && !Object.hasOwn(snapshot, 'result_info') &&
          snapshot.result.every(r => plain(r) && (r.script === null || typeof r.script === 'string') && r.script !== pinned.workerName), 'M4C_NATIVE_ROUTE_PERIMETER');
        routes.push({ zone, sha256: evidence.at(-1).rawSha256 });
      }
      return { ids, serving, routes };
    };

    const before = await inventory();
    const versions = [];
    for (const id of before.ids) {
      const version = (await get(worker + '/versions/' + id, { include: 'modules' })).result;
      versions.push(modules(version, id));
    }
    const after = await inventory();
    check(same(before, after), 'M4C_NATIVE_INVENTORY_CHANGED_DURING_READ');
    const serving = after.serving && { versionId: after.serving.versionId, percentage: after.serving.trafficPercent };
    return {
      target: structuredClone(pinned), observedAt, complete: true,
      perimeter: { workersDev: false, previews: false, routeCount: 0, domainCount: 0, scheduleCount: 0 },
      versions, serving, readbackSha256: hashCanonical(evidence),
    };
  };
}
