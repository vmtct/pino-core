export function validateCandidateCheckpointReconcile({ canonical, candidate, feature, currentEpochs, appendedEvidenceAllowed = () => false, repositoryBindingAllowed = () => false }) {
  if (!canonical || !candidate) return { ok: false, reason: 'CHECKPOINT_MISSING' };
  for (const key of ['featureCode', 'featureId', 'domain']) {
    if (candidate[key] !== canonical[key] || candidate[key] !== feature[key]) return { ok: false, reason: 'CHECKPOINT_IDENTITY_MISMATCH:' + key };
  }
  const expectedEpochs = Object.fromEntries((currentEpochs?.contracts ?? []).map((item) => [item.id, item.epoch]));
  if (JSON.stringify(candidate.contractEpochs ?? {}) !== JSON.stringify(expectedEpochs)) return { ok: false, reason: 'CHECKPOINT_EPOCH_SNAPSHOT_NOT_CURRENT' };
  const canonicalEvidence = canonical.evidence ?? [];
  const candidateEvidence = candidate.evidence ?? [];
  if (candidateEvidence.length < canonicalEvidence.length) return { ok: false, reason: 'CHECKPOINT_EVIDENCE_REMOVED' };
  for (let index = 0; index < canonicalEvidence.length; index += 1) {
    const before = canonicalEvidence[index];
    const after = candidateEvidence[index];
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    if (!before?.sourceSha || after?.sourceSha !== undefined || after?.historicalSourceSha !== before.sourceSha) return { ok: false, reason: 'CHECKPOINT_EVIDENCE_MUTATION_NOT_HISTORICAL:' + index };
    const normalized = { ...after, sourceSha: before.sourceSha };
    delete normalized.historicalSourceSha;
    if (JSON.stringify(normalized) !== JSON.stringify(before)) return { ok: false, reason: 'CHECKPOINT_EVIDENCE_MUTATION_NOT_HISTORICAL:' + index };
  }
  for (let index = canonicalEvidence.length; index < candidateEvidence.length; index += 1) {
    if (!appendedEvidenceAllowed(candidateEvidence[index])) return { ok: false, reason: 'CHECKPOINT_APPENDED_EVIDENCE_NOT_PROVEN:' + index };
  }
  if (JSON.stringify(candidate.repositories ?? {}) !== JSON.stringify(canonical.repositories ?? {}) && !repositoryBindingAllowed(candidate.repositories ?? {})) {
    return { ok: false, reason: 'CHECKPOINT_REPOSITORY_BINDING_NOT_PROVEN' };
  }
  const expected = structuredClone(canonical);
  expected.contractEpochs = candidate.contractEpochs;
  expected.evidence = candidate.evidence;
  expected.repositories = candidate.repositories;
  if (JSON.stringify(expected) !== JSON.stringify(candidate)) return { ok: false, reason: 'CHECKPOINT_UNRELATED_METADATA_CHANGED' };
  return { ok: true, checkpoint: candidate };
}
