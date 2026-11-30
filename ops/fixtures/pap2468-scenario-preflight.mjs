/**
 * PAP-2468: read-only scenario preflight over normalized authorized readback summaries.
 * No HTTP, SQL, credentials, mutation, live authentication or acceptance authority.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEY = /^[a-z][a-z0-9-]{1,63}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA = /^[a-f0-9]{40}$/;
const EVIDENCE = /^(PAP-[1-9][0-9]*#[1-9][0-9]*|receipt:[a-z][a-z0-9-]{5,100})$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_AGE_MS = 15 * 60 * 1000;
const statusSet = new Set(['VERIFIED', 'ABSENT', 'UNCERTAIN', 'HELD', 'CONSUMED', 'HISTORICAL']);
const readyStatus = 'READY_CANDIDATE';
const own = (obj, key) => Object.hasOwn(obj, key);
const plain = obj => !!obj && typeof obj === 'object' && !Array.isArray(obj) && Object.getPrototypeOf(obj) === Object.prototype;
function requireThat(condition, code) {
  if (!condition) throw new Error(code);
}
function keys(obj, allowed, required = allowed) {
  requireThat(plain(obj) && Object.keys(obj).every(k => allowed.includes(k)) &&
    required.every(k => own(obj, k)), 'INVALID_FIELDS');
}
function str(value, pattern) {
  return typeof value === 'string' && pattern.test(value);
}
function time(value) {
  requireThat(str(value, TIMESTAMP) && Number.isFinite(Date.parse(value)), 'INVALID_TIMESTAMP');
  return Date.parse(value);
}
function validateTarget(target) {
  keys(target, ['environment', 'cell', 'centerId', 'coreSha', 'teamSha', 'asOf']);
  requireThat(target.environment === 'staging' && str(target.cell, KEY) &&
    str(target.centerId, UUID) && str(target.coreSha, SHA) && str(target.teamSha, SHA), 'INVALID_STAGING_TARGET');
  time(target.asOf);
}
function validateCatalog(catalog) {
  keys(catalog, ['version', 'nodes', 'scenarios']);
  requireThat(catalog.version === 1 && Array.isArray(catalog.nodes) && catalog.nodes.length > 0 &&
    catalog.nodes.length <= 100 && plain(catalog.scenarios), 'INVALID_CATALOG');
  const map = new Map();
  for (const n of catalog.nodes) {
    keys(n, ['key', 'owner', 'writer', 'state', 'dependencies', 'links']);
    requireThat(str(n.key, KEY) && !map.has(n.key) && str(n.owner, /^PAP-[1-9][0-9]*$/) &&
      str(n.writer, KEY) && str(n.state, /^[A-Z_]{2,40}$/) &&
      Array.isArray(n.dependencies) && new Set(n.dependencies).size === n.dependencies.length &&
      n.dependencies.every(d => str(d, KEY)) && plain(n.links), 'INVALID_NODE');
    map.set(n.key, n);
  }
  for (const n of map.values()) {
    requireThat(n.dependencies.every(d => map.has(d) && d !== n.key), 'INVALID_DEPENDENCY');
    for (const [field, dependency] of Object.entries(n.links)) {
      requireThat(str(field, KEY) && n.dependencies.includes(dependency), 'INVALID_LINK');
    }
  }
  const visiting = new Set(), visited = new Set(), ordered = [];
  function visit(key) {
    requireThat(!visiting.has(key), 'DEPENDENCY_CYCLE');
    if (visited.has(key)) return;
    visiting.add(key);
    for (const d of map.get(key).dependencies) visit(d);
    visiting.delete(key);
    visited.add(key);
    ordered.push(key);
  }
  for (const key of map.keys()) visit(key);
  for (const [name, targets] of Object.entries(catalog.scenarios)) {
    requireThat(str(name, KEY) && Array.isArray(targets) && targets.length > 0 &&
      new Set(targets).size === targets.length && targets.every(k => map.has(k)), 'INVALID_SCENARIO');
  }
  return { map, ordered };
}
function validateObservation(o, map) {
  const fields = ['key','status','environment','cell','centerId','coreSha','teamSha','observedAt',
    'validUntil','writer','evidenceRef','objectId','state','links'];
  keys(o, fields, fields.slice(0, 2));
  requireThat(map.has(o.key) && statusSet.has(o.status), 'INVALID_OBSERVATION');
  if (o.status === 'VERIFIED') keys(o, fields);
  for (const [field, pattern] of Object.entries({cell:KEY,centerId:UUID,coreSha:SHA,teamSha:SHA,
    writer:KEY,evidenceRef:EVIDENCE,objectId:UUID,state:/^[A-Z_]{2,40}$/})) {
    if (own(o, field)) requireThat(str(o[field], pattern), 'INVALID_OBSERVATION_VALUE');
  }
  if (own(o, 'environment')) requireThat(o.environment === 'staging', 'INVALID_OBSERVATION_ENVIRONMENT');
  if (own(o, 'observedAt')) time(o.observedAt);
  if (own(o, 'validUntil')) time(o.validUntil);
  if (own(o, 'links')) {
    requireThat(plain(o.links) && Object.keys(o.links).every(k => own(map.get(o.key).links,k)) &&
      Object.values(o.links).every(v => str(v, UUID)), 'INVALID_OBSERVATION_LINK');
  }
}
export function evaluateScenario(catalog, request) {
  const {map, ordered} = validateCatalog(catalog);
  keys(request, ['scenario','target','observations']);
  validateTarget(request.target);
  const t = request.target, now = time(t.asOf);
  requireThat(typeof request.scenario === 'string' && own(catalog.scenarios, request.scenario) &&
    Array.isArray(request.observations) && request.observations.length <= map.size, 'INVALID_REQUEST');
  const observations = new Map();
  for (const o of request.observations) {
    validateObservation(o, map);
    requireThat(!observations.has(o.key), 'DUPLICATE_OBSERVATION');
    observations.set(o.key,o);
  }
  const closure = new Set();
  function include(key) {
    if (closure.has(key)) return;
    closure.add(key);
    for (const d of map.get(key).dependencies) include(d);
  }
  for (const key of catalog.scenarios[request.scenario]) include(key);
  const results = new Map();
  for (const key of ordered.filter(k => closure.has(k))) {
    const node = map.get(key), obs = observations.get(key);
    const blockedBy = node.dependencies.filter(d => results.get(d).disposition !== readyStatus);
    let disposition;
    // Held/uncertain/consumed observations never become ready because a parent was resolved.
    if (obs && ['HELD','UNCERTAIN','CONSUMED'].includes(obs.status)) disposition = obs.status;
    else if (blockedBy.length) disposition = 'NOT_RUN_DEPENDENCY';
    else if (!obs || obs.status === 'ABSENT') disposition = 'MISSING';
    else if (obs.status === 'HISTORICAL') disposition = 'STALE_REVALIDATE';
    else if (['environment','cell','centerId','coreSha','teamSha'].some(k => obs[k] !== t[k])) disposition = 'TARGET_MISMATCH';
    else if (time(obs.observedAt) > now || now-time(obs.observedAt) > MAX_AGE_MS ||
      time(obs.validUntil) <= now || time(obs.validUntil) <= time(obs.observedAt)) disposition = 'STALE_REVALIDATE';
    else if (obs.writer !== node.writer || obs.state !== node.state) disposition = 'WRITER_OR_STATE_MISMATCH';
    else if (key === 'center' && obs.objectId !== t.centerId) disposition = 'RELATION_MISMATCH';
    else if (Object.entries(node.links).some(([field, dep]) =>
      obs.links[field] !== observations.get(dep)?.objectId)) disposition = 'RELATION_MISMATCH';
    else disposition = readyStatus;
    results.set(key, {key, owner:node.owner, disposition, blockedBy,
      ...(disposition === readyStatus ? {objectId:obs.objectId,evidenceRef:obs.evidenceRef} : {})});
  }
  const nodes = [...results.values()];
  return {
    contract:'PAP2468_SCENARIO_PREFLIGHT_V1',
    scenario:request.scenario, environment:t.environment, cell:t.cell, centerId:t.centerId,
    coreSha:t.coreSha, teamSha:t.teamSha, asOf:t.asOf,
    disposition:catalog.scenarios[request.scenario].every(k => results.get(k).disposition === readyStatus)
      ? 'PREFLIGHT_CANDIDATE_READY' : 'PREFLIGHT_BLOCKED',
    nodes, frontier:nodes.filter(n => n.disposition !== readyStatus && n.disposition !== 'NOT_RUN_DEPENDENCY')
      .map(n => ({key:n.key, owner:n.owner, disposition:n.disposition})),
    evidenceClass:'CALLER_SUPPLIED_SUMMARIES_NOT_INDEPENDENT_LIVE_PROOF',
    e2e:'NOT_RUN', mutationAuthorized:false, fixtureDisposition:'RETAIN'
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    requireThat(process.argv.length === 4 && process.argv[2] === '--input', 'USAGE_INPUT_REQUIRED');
    const catalog = JSON.parse(readFileSync(new URL('./pap2468-scenario-catalog.json', import.meta.url),'utf8'));
    const result = evaluateScenario(catalog,JSON.parse(readFileSync(resolve(process.argv[3]),'utf8')));
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
  } catch {
    process.stderr.write('PAP2468_PREFLIGHT_REJECTED\n');
    process.exitCode = 1;
  }
}
