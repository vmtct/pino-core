const EVIDENCE_STATUSES = new Set(['VALID', 'STALE', 'UNKNOWN', 'ABSENT']);

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function clone(value) {
  return structuredClone(value);
}

function assertGraphShape(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('EVIDENCE_GRAPH_INPUT_INVALID');
  if (!nonEmpty(input.epoch)) throw new TypeError('EVIDENCE_GRAPH_EPOCH_MISSING');
  if (!input.identities || typeof input.identities !== 'object' || Array.isArray(input.identities)) throw new TypeError('EVIDENCE_GRAPH_IDENTITIES_INVALID');
  if (!Array.isArray(input.evidence)) throw new TypeError('EVIDENCE_GRAPH_EVIDENCE_INVALID');

  const seen = new Set();
  for (const record of input.evidence) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError('EVIDENCE_RECORD_INVALID');
    if (!nonEmpty(record.id)) throw new TypeError('EVIDENCE_ID_MISSING');
    if (seen.has(record.id)) throw new TypeError(`EVIDENCE_ID_DUPLICATE:${record.id}`);
    seen.add(record.id);
    if (!EVIDENCE_STATUSES.has(record.status)) throw new TypeError(`EVIDENCE_STATUS_INVALID:${record.id}`);
    if (!Array.isArray(record.dependencies)) throw new TypeError(`EVIDENCE_DEPENDENCIES_INVALID:${record.id}`);
    if (record.provenance !== undefined && (!record.provenance || typeof record.provenance !== 'object' || Array.isArray(record.provenance))) throw new TypeError(`EVIDENCE_PROVENANCE_INVALID:${record.id}`);
  }
}

function validateDependency(recordId, dependency) {
  if (!dependency || typeof dependency !== 'object' || Array.isArray(dependency)) return `DEPENDENCY_INVALID:${recordId}`;
  if (dependency.type === 'identity') {
    if (!nonEmpty(dependency.key)) return `IDENTITY_DEPENDENCY_KEY_MISSING:${recordId}`;
    if (!hasOwn(dependency, 'value')) return `IDENTITY_DEPENDENCY_BINDING_MISSING:${recordId}:${dependency.key}`;
    return null;
  }
  if (dependency.type === 'evidence') {
    if (!nonEmpty(dependency.id)) return `EVIDENCE_DEPENDENCY_ID_MISSING:${recordId}`;
    return null;
  }
  return `DEPENDENCY_TYPE_INVALID:${recordId}`;
}

function changedIdentities(previousIdentities, identities) {
  if (!previousIdentities || typeof previousIdentities !== 'object' || Array.isArray(previousIdentities)) return [];
  const keys = new Set([...Object.keys(previousIdentities), ...Object.keys(identities)]);
  return [...keys].sort().flatMap((key) => {
    const before = hasOwn(previousIdentities, key) ? previousIdentities[key] : undefined;
    const after = hasOwn(identities, key) ? identities[key] : undefined;
    return Object.is(before, after) ? [] : [{key, before, after}];
  });
}

function strongerStatus(left, right) {
  const rank = {VALID: 0, ABSENT: 1, UNKNOWN: 2, STALE: 3};
  return rank[right] > rank[left] ? right : left;
}

export function evaluateEvidenceGraph(input) {
  assertGraphShape(input);
  const records = new Map(input.evidence.map((record) => [record.id, record]));
  const schemaErrors = [];
  for (const record of input.evidence) {
    for (const dependency of record.dependencies) {
      const error = validateDependency(record.id, dependency);
      if (error) schemaErrors.push(error);
    }
  }
  if (schemaErrors.length > 0) throw new TypeError(schemaErrors.join(','));

  const cache = new Map();
  const visiting = new Set();
  const stack = [];

  function walk(id) {
    if (cache.has(id)) return cache.get(id);
    const record = records.get(id);
    if (!record) return {id, sourceStatus: 'ABSENT', effectiveStatus: 'UNKNOWN', dependencies: [], reasons: [`EVIDENCE_DEPENDENCY_MISSING:${id}`]};
    if (visiting.has(id)) return {id, sourceStatus: record.status, effectiveStatus: 'UNKNOWN', dependencies: clone(record.dependencies), reasons: [`EVIDENCE_CYCLE:${[...stack, id].join('>')}`]};

    visiting.add(id);
    stack.push(id);
    let effectiveStatus = record.status;
    const reasons = [];

    if (record.status === 'VALID') {
      if (record.dependencies.length === 0) {
        effectiveStatus = 'UNKNOWN';
        reasons.push('UNBOUND_VALID_EVIDENCE');
      }

      for (const dependency of record.dependencies) {
        if (dependency.type === 'identity') {
          if (!hasOwn(input.identities, dependency.key)) {
            effectiveStatus = strongerStatus(effectiveStatus, 'UNKNOWN');
            reasons.push(`IDENTITY_MISSING:${dependency.key}`);
          } else if (!Object.is(input.identities[dependency.key], dependency.value)) {
            effectiveStatus = strongerStatus(effectiveStatus, 'STALE');
            reasons.push(`IDENTITY_CHANGED:${dependency.key}`);
          }
          continue;
        }

        const upstream = walk(dependency.id);
        if (upstream.effectiveStatus !== 'VALID') {
          const propagated = upstream.effectiveStatus === 'STALE' ? 'STALE' : 'UNKNOWN';
          effectiveStatus = strongerStatus(effectiveStatus, propagated);
          reasons.push(`UPSTREAM_${upstream.effectiveStatus}:${dependency.id}`);
        }
      }
    } else {
      reasons.push(`SOURCE_STATUS:${record.status}`);
    }

    stack.pop();
    visiting.delete(id);
    const result = {
      id,
      sourceStatus: record.status,
      effectiveStatus,
      dependencies: clone(record.dependencies),
      provenance: clone(record.provenance ?? null),
      producedAt: record.producedAt ?? null,
      reasons
    };
    cache.set(id, result);
    return result;
  }

  const evaluated = input.evidence.map((record) => walk(record.id));
  const summary = {VALID: 0, STALE: 0, UNKNOWN: 0, ABSENT: 0};
  for (const record of evaluated) summary[record.effectiveStatus] += 1;

  return {
    version: '1',
    mode: 'SHADOW_READ_ONLY',
    epoch: input.epoch,
    identities: clone(input.identities),
    changedIdentities: changedIdentities(input.previousIdentities, input.identities),
    summary,
    evidence: evaluated
  };
}

export function isEvidenceConsumable(report, evidenceId) {
  const record = report?.evidence?.find((item) => item.id === evidenceId);
  return record?.effectiveStatus === 'VALID';
}
