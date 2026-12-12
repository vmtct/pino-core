// PAP-2702: protected-host composition for the exact disposable M4C cohort.
// There is no workflow activation, credential discovery, or implicit claim
// store initialization. The host supplies separately admitted credential
// access and independent live custody evidence.
import { realpathSync } from 'node:fs';
import { check, hashCanonical, plain } from './core-cd-v2-canonical.mjs';
import { CONTROL, nativeRequestUrl } from './core-cd-v2-m4a-native-preflight.mjs';
import { createM4cNativeAdmissionVerifier } from './core-cd-v2-m4c-native-admission.mjs';
import { createM4cProtectedCloudflareOperator } from './core-cd-v2-m4c-protected-cloudflare.mjs';
import { readBoundedNativeBody, validateNativeReadToken } from './core-cd-v2-native-read.mjs';

const repo = '/repos/' + CONTROL.repo;
const origin = 'https://api.github.com';
const limit = 2 * 1024 * 1024;

export async function createM4cProtectedRunner({
  manifest, bootstrapReceipt, authority, runner, claimDatabase, githubToken,
  getReaderToken, getWriterToken, readCustody,
  githubFetch = globalThis.fetch, cloudflareFetch = globalThis.fetch, clock,
}) {
  const pinned = structuredClone(manifest);
  const claims = structuredClone(authority);
  const bootstrap = structuredClone(bootstrapReceipt);
  check(typeof getReaderToken === 'function' && typeof githubFetch === 'function' &&
    typeof cloudflareFetch === 'function' && typeof readCustody === 'function', 'M4C_PROTECTED_HOST_IO');
  const identities = bootstrap?.identities;
  const target = pinned?.target;
  check(plain(target) && plain(identities) && hashCanonical(bootstrap) === pinned.bootstrapReceiptSha256 &&
    identities.worker?.id === target.workerId && identities.worker.name === target.workerName &&
    identities.d1?.id === target.d1Id && identities.d1.name === target.d1Name &&
    identities.r2?.name === target.r2Name && identities.r2.jurisdiction === target.r2Jurisdiction &&
    typeof identities.r2.createdAt === 'string' && Number.isFinite(Date.parse(identities.r2.createdAt)),
    'M4C_BOOTSTRAP_RECEIPT_DRIFT');
  const claimStore = realpathSync(claimDatabase);
  const githubCredential = validateNativeReadToken(githubToken);

  const verifyNativeAdmission = createM4cNativeAdmissionVerifier({
    authority: claims, runner, readCustody, clock,
    async readGitHub({ method, path, query }) {
      check(method === 'GET', 'M4C_GITHUB_GET_ONLY');
      const url = nativeRequestUrl(origin, '', repo, path, query);
      const response = await githubFetch(url, {
        method: 'GET', redirect: 'error', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + githubCredential, Accept: 'application/json',
          'X-GitHub-Api-Version': '2022-11-28' },
        signal: AbortSignal.timeout(20000),
      });
      check(response.status === 200 && /^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? ''), 'M4C_GITHUB_NATIVE_READ_FAILED');
      const bytes = await readBoundedNativeBody(response, limit);
      const json = JSON.parse(bytes.toString('utf8'));
      check(plain(json), 'M4C_GITHUB_NATIVE_RESPONSE_INVALID');
      return json;
    },
  });

  // The platform gate and exact bootstrap receipt must pass before the host
  // opens the Cloudflare reader credential. Each submit rechecks admission
  // and custody again, with its phase-specific durable intent attached.
  await verifyNativeAdmission.verifyRun({ manifest: pinned, claimStore });
  const operator = createM4cProtectedCloudflareOperator({
    target, r2CreatedAt: identities.r2.createdAt, claimDatabase, readerToken: await getReaderToken(),
    getWriterToken, verifyNativeAdmission, fetchImpl: cloudflareFetch, clock,
  });
  return {
    submit: phase => operator.submit({ manifest: pinned, phase }),
    reconcile: phase => operator.reconcile({ manifest: pinned, phase }),
    close: operator.close,
  };
}
