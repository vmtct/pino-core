// PAP-2702: couple the admitted disposable send to a durable, one-use claim.
// Only the protected host can supply the native verifier, independently
// authenticated reader, and credential-owning transport. This module carries
// no default transport, credential lookup, or hosted execution authority.
import { canonicalJson, check, digest, hashBytes, uuid } from './core-cd-v2-canonical.mjs';
import { prepareOperatorAbiStep } from './core-cd-v2-m4b-operator-abi.mjs';

export function createM4cClaimedOperator({ claims, readInventory, verifyNativeAdmission, sendOnce, clock = () => new Date().toISOString() }) {
  check(typeof claims?.claim === 'function' && typeof claims?.reconcile === 'function', 'M4C_DURABLE_CLAIM_STORE_REQUIRED');
  check(typeof readInventory === 'function' && typeof verifyNativeAdmission === 'function' && typeof sendOnce === 'function', 'M4C_PROTECTED_IO_REQUIRED');
  check(typeof clock === 'function', 'M4C_CLOCK_REQUIRED');

  async function readback(manifest, phase, responseVersionId) {
    const after = await readInventory(structuredClone(manifest.target));
    return claims.reconcile({ manifest, phase, after, responseVersionId, now: clock() });
  }

  async function submit({ manifest, phase }) {
    const scope = structuredClone(manifest);
    const observation = structuredClone(await readInventory(structuredClone(scope.target)));
    const plan = prepareOperatorAbiStep({ manifest: scope, phase, observation, now: clock() });
    check(plan.status === 'OPERATOR_ABI_REVIEW_ONLY', plan.reason ?? 'M4C_INTENT_UNQUALIFIED');
    const admission = await verifyNativeAdmission(structuredClone({
      manifest: scope, phase, intent: plan.intent, intentSha256: plan.intentSha256, observation,
    }));
    check(admission?.intentSha256 === plan.intentSha256 && digest(admission.evidenceSha256), 'M4C_EXACT_NATIVE_ADMISSION_REQUIRED');

    // The claim rechecks the window and inventory freshness after awaiting
    // native admission. Once committed it is never cleared on send failure.
    const claimed = claims.claim({
      manifest: scope, phase, observation, now: clock(), admissionSha256: admission.evidenceSha256,
    });
    check(claimed.intentSha256 === plan.intentSha256 && claimed.admissionSha256 === admission.evidenceSha256, 'M4C_CLAIM_INTENT_DRIFT');
    const body = canonicalJson(claimed.body);
    check(hashBytes(Buffer.from(body)) === claimed.intent.request.bodySha256, 'M4C_CLAIM_BODY_DRIFT');

    let response;
    try {
      response = await sendOnce({
        request: claimed.intent.request, body,
        intentSha256: claimed.intentSha256, admissionSha256: claimed.admissionSha256,
      });
      check(uuid(response?.versionId), 'M4C_SENDER_RESPONSE_INVALID');
    } catch (error) {
      if (error?.message === 'M4C_PROVIDER_STOP') throw Error('M4C_SUBMISSION_PROVIDER_STOP_RECONCILE_ONLY');
      throw Error('M4C_SUBMISSION_UNCONFIRMED_RECONCILE_ONLY');
    }
    return readback(scope, phase, response.versionId);
  }

  return {
    submit,
    reconcile: ({ manifest, phase }) => readback(structuredClone(manifest), phase, null),
  };
}
