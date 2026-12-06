// PAP-1017: canonical, non-authorizing bootstrap plan for the Founder review.
import { createHash } from 'node:crypto';
import { validateGreenfieldBootstrapPlanFields } from './greenfield-release-request.mjs';
import { pinGreenfieldSourceArtifacts } from './greenfield-release-manifest-review.mjs';

const noAuthority = {
  bootstrapAuthorized: false, releaseAuthorized: false, deployable: false,
  providerEvidenceVerified: false, rollbackAuthorized: false, reopenAuthorized: false,
  deleteAuthorized: false,
};

export function buildGreenfieldBootstrapPlan({ fields, artifacts } = {}) {
  validateGreenfieldBootstrapPlanFields(fields);
  const plan = {
    kind: 'PINO_GREENFIELD_BOOTSTRAP_PLAN_V1',
    mode: 'GREENFIELD_CLEAN_CUTOVER',
    windowId: fields.WINDOW_ID,
    coreSha: fields.CORE_SHA,
    predecessor: { version: fields.PREDECESSOR_VERSION, deployment: fields.PREDECESSOR_DEPLOYMENT },
    target: {
      candidateDb: fields.CANDIDATE_DB,
      oldDb: fields.OLD_DB,
      media: fields.MEDIA,
      memberMedia: fields.MEMBER_MEDIA,
      staffDocuments: fields.STAFF_DOCUMENTS,
      retainAllR2: true,
      legacyIdentityTransfer: false,
    },
    artifacts: pinGreenfieldSourceArtifacts(fields, artifacts),
    operationalExclusivityAssurance: fields.OPERATIONAL_EXCLUSIVITY_ASSURANCE,
    recoveryEvidenceSha256: fields.RECOVERY_EVIDENCE_SHA256,
    recoveryPointTimestamp: fields.RECOVERY_POINT_TIMESTAMP,
  };
  const planSha256 = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
  return { plan, planSha256, ...noAuthority };
}

export function reviewGreenfieldBootstrapPlan({ context, artifacts } = {}) {
  try {
    if (context?.kind !== 'PINO_GREENFIELD_BOOTSTRAP_CONTEXT_REVIEW_V1' ||
        context.status !== 'REQUEST_CONTEXT_REVIEW_ONLY' ||
        !Object.keys(noAuthority).every(key => context[key] === false)) {
      throw Error('BOOTSTRAP_REQUEST_CONTEXT_INVALID');
    }
    const { BOOTSTRAP_PLAN_SHA256: approvedDigest, ...fields } = context.fields ?? {};
    const review = buildGreenfieldBootstrapPlan({ fields, artifacts });
    if (review.planSha256 !== approvedDigest) throw Error('BOOTSTRAP_PLAN_DIGEST_DRIFT');
    return { status: 'REVIEW_IMMUTABLE_BOOTSTRAP_PLAN_ONLY', ...review };
  } catch (error) {
    const reason = /^[A-Z0-9_]+$/.test(error?.message ?? '') ? error.message : 'BOOTSTRAP_PLAN_REVIEW_FAILED';
    return { status: 'HOLD', reason, ...noAuthority };
  }
}
