export function selectReconciledCheckpoint({
  canonicalCheckpoint,
  candidateCheckpoint,
  currentEpochs,
  repoName,
  repositoryOverride = null,
  additionalEvidence = [],
}) {
  if (!canonicalCheckpoint || !candidateCheckpoint) {
    return { checkpoint: canonicalCheckpoint ?? candidateCheckpoint ?? null, applied: false };
  }

  if (same(canonicalCheckpoint, candidateCheckpoint)) {
    return { checkpoint: canonicalCheckpoint, applied: false };
  }

  const expected = structuredClone(canonicalCheckpoint);
  expected.contractEpochs = reconcileEpochSnapshot(canonicalCheckpoint.contractEpochs, currentEpochs);
  expected.evidence = (canonicalCheckpoint.evidence ?? []).map((item) => historicalizeEvidence(item));

  if (repositoryOverride) {
    if (!repoName || !expected.repositories?.[repoName]) {
      throw new Error("candidate checkpoint repository reconciliation has no canonical repo binding");
    }
    expected.repositories[repoName] = structuredClone(repositoryOverride);
  }
  expected.evidence.push(...structuredClone(additionalEvidence));

  if (!same(candidateCheckpoint, expected)) {
    throw new Error("candidate delivery checkpoint is not a reconciliation-only transformation of canonical authority");
  }

  return { checkpoint: candidateCheckpoint, applied: true };
}

function reconcileEpochSnapshot(recorded = {}, currentEpochs = {}) {
  return Object.fromEntries(Object.keys(recorded).map((id) => {
    const current = currentEpochs[id];
    if (!Number.isInteger(current)) throw new Error(`canonical contract epoch is unavailable for ${id}`);
    return [id, current];
  }));
}

function historicalizeEvidence(item) {
  const next = structuredClone(item);
  if (!next?.sourceSha) return next;
  if (next.historicalSourceSha && next.historicalSourceSha !== next.sourceSha) {
    throw new Error("checkpoint evidence cannot rewrite an existing historical source binding");
  }
  next.historicalSourceSha = next.sourceSha;
  delete next.sourceSha;
  return next;
}

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}
