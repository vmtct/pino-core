import { evaluateMergeReadiness } from './merge-governance.mjs';
import { evaluateEvidenceGraph, isEvidenceConsumable } from './evidence-invalidation-graph.mjs';
import { resolveReleasePlan, validateFeatureReleasePolicy, validateReleaseRiskPolicy } from './release-risk.mjs';

const RISK_CLASSES = new Set(['A', 'B', 'C']);
const POST_RELEASE_EVIDENCE = new Set(['CONTROLLED_PROMOTION', 'PRODUCTION_SMOKE']);

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function uniqueStrings(values, field) {
  if (!Array.isArray(values)) throw new TypeError(`${field}_INVALID`);
  if (values.some((value) => !nonEmpty(value))) throw new TypeError(`${field}_INVALID`);
  if (new Set(values).size !== values.length) throw new TypeError(`${field}_DUPLICATE`);
  return [...values];
}

function canonicalRequiredEvidence(policy, riskClass) {
  const policyErrors = validateReleaseRiskPolicy(policy);
  if (policyErrors.length > 0) {
    throw new TypeError(`RELEASE_RISK_POLICY_INVALID:${policyErrors.join('|')}`);
  }
  if (!RISK_CLASSES.has(riskClass)) return [];
  return uniqueStrings(policy.classes[riskClass].requiredEvidence, 'REQUIRED_EVIDENCE');
}

export function resolveCanonicalReleaseContext({featureCode, registry, riskPolicy}) {
  const policyErrors = validateReleaseRiskPolicy(riskPolicy);
  if (policyErrors.length > 0) {
    throw new TypeError(`RELEASE_RISK_POLICY_INVALID:${policyErrors.join('|')}`);
  }
  if (!nonEmpty(featureCode)) throw new TypeError('DELIVERY_STATE_RELEASE_FEATURE_CODE_MISSING');
  if (!Array.isArray(registry?.features)) throw new TypeError('DELIVERY_STATE_FEATURE_REGISTRY_INVALID');

  const feature = registry.features.find((row) => row.featureCode === featureCode);
  if (!feature) throw new TypeError(`DELIVERY_STATE_RELEASE_FEATURE_UNKNOWN:${featureCode}`);

  const featurePolicyErrors = validateFeatureReleasePolicy(feature, riskPolicy);
  if (featurePolicyErrors.length > 0) {
    throw new TypeError(`DELIVERY_STATE_FEATURE_RELEASE_POLICY_INVALID:${featurePolicyErrors.join('|')}`);
  }
  const releasePlan = resolveReleasePlan(feature, riskPolicy);
  return {
    featureCode: feature.featureCode,
    featureId: feature.featureId,
    riskClass: releasePlan.riskClass,
    classificationSource: releasePlan.classificationSource,
    riskPolicy
  };
}

function evidenceBlockers(graph, evidenceIds, prefix) {
  return evidenceIds.flatMap((id) =>
    isEvidenceConsumable(graph, id) ? [] : [`${prefix}:${id}`]
  );
}

export function evaluateDeliveryState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('DELIVERY_STATE_INPUT_INVALID');
  if (!nonEmpty(input.epoch)) throw new TypeError('DELIVERY_STATE_EPOCH_MISSING');

  const release = input.release ?? {};
  const riskClass = release.riskClass ?? null;
  const requiredEvidence = canonicalRequiredEvidence(release.riskPolicy, riskClass);
  const authorizationEvidenceId = release.authorizationEvidenceId ?? 'RELEASE_AUTHORIZATION';
  const mergedCompositionEvidenceId = release.mergedCompositionEvidenceId ?? 'MERGED_COMPOSITION';
  const promotionEvidenceId = release.promotionEvidenceId ?? 'CONTROLLED_PROMOTION';
  const smokeEvidenceId = release.smokeEvidenceId ?? 'PRODUCTION_SMOKE';
  const graph = evaluateEvidenceGraph({
    epoch: input.epoch,
    identities: input.identities ?? {},
    previousIdentities: input.previousIdentities,
    evidence: release.evidence ?? []
  });

  const preReleaseEvidence = requiredEvidence.filter((id) => !POST_RELEASE_EVIDENCE.has(id));
  const postReleaseEvidence = [...new Set([
    ...requiredEvidence.filter((id) => POST_RELEASE_EVIDENCE.has(id)),
    promotionEvidenceId,
    smokeEvidenceId
  ])];
  const releaseReadinessBlockers = [];
  if (!RISK_CLASSES.has(riskClass)) releaseReadinessBlockers.push('RELEASE_RISK_CLASS_MISSING_OR_INVALID');
  if (!isEvidenceConsumable(graph, mergedCompositionEvidenceId)) {
    releaseReadinessBlockers.push(`MERGED_COMPOSITION_EVIDENCE_NOT_VALID:${mergedCompositionEvidenceId}`);
  }
  if (!isEvidenceConsumable(graph, authorizationEvidenceId)) {
    releaseReadinessBlockers.push(`RELEASE_AUTHORIZATION_EVIDENCE_NOT_VALID:${authorizationEvidenceId}`);
  }
  releaseReadinessBlockers.push(...evidenceBlockers(
    graph,
    preReleaseEvidence,
    'REQUIRED_PRE_RELEASE_EVIDENCE_NOT_VALID'
  ));
  const releaseCompletionBlockers = [
    ...releaseReadinessBlockers,
    ...evidenceBlockers(
      graph,
      postReleaseEvidence,
      'REQUIRED_POST_RELEASE_EVIDENCE_NOT_VALID'
    )
  ];

  const merge = evaluateMergeReadiness(input.merge ?? {});
  const mergeReadyCandidate = merge.mergeAllowed === true;
  const releaseReadyCandidate = releaseReadinessBlockers.length === 0;
  const releaseCompleteCandidate = releaseCompletionBlockers.length === 0;

  let stageCandidate = 'BLOCKED';
  if (mergeReadyCandidate) stageCandidate = 'MERGE_READY_CANDIDATE';
  if (releaseReadyCandidate) stageCandidate = 'RELEASE_READY_CANDIDATE';
  if (releaseCompleteCandidate) stageCandidate = 'RELEASE_COMPLETE_CANDIDATE';
  return {
    version: '1',
    mode: 'SHADOW_READ_ONLY',
    authority: 'PRODUCTION_RC_ONLY',
    epoch: input.epoch,
    identities: structuredClone(input.identities ?? {}),
    changedIdentities: structuredClone(graph.changedIdentities),
    stageCandidate,
    merge: {
      ...merge,
      readyCandidate: mergeReadyCandidate
    },
    release: {
      featureCode: release.featureCode ?? null,
      featureId: release.featureId ?? null,
      riskClass,
      classificationSource: release.classificationSource ?? null,
      riskPolicyAuthority: release.riskPolicy?.authority ?? null,
      requiredEvidence,
      preReleaseEvidence,
      postReleaseEvidence,
      authorizationEvidenceId,
      mergedCompositionEvidenceId,
      promotionEvidenceId,
      smokeEvidenceId,
      readyCandidate: releaseReadyCandidate,
      completeCandidate: releaseCompleteCandidate,
      readinessBlockers: releaseReadinessBlockers,
      completionBlockers: releaseCompletionBlockers
    },
    evidenceGraph: graph
  };
}

export const DELIVERY_STATE_POST_RELEASE_EVIDENCE = Object.freeze([
  ...POST_RELEASE_EVIDENCE
]);
