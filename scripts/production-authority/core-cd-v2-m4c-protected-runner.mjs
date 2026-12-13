// PAP-2702: protected-host composition for the exact disposable M4C cohort.
// There is no workflow activation, credential discovery, or implicit claim
// store initialization. The host supplies separately admitted credential
// access and independent live custody evidence.
import { KeyObject, verify } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { canonicalJson, check, digest, exactKeys, hashCanonical, noAuthority, plain } from './core-cd-v2-canonical.mjs';
import { CONTROL, nativeRequestUrl } from './core-cd-v2-m4a-native-preflight.mjs';
import { createM4cNativeAdmissionVerifier, verifyM4cCustodyEvidence } from './core-cd-v2-m4c-native-admission.mjs';
import { createM4cProtectedCloudflareOperator } from './core-cd-v2-m4c-protected-cloudflare.mjs';
import { readBoundedNativeBody, validateNativeReadToken } from './core-cd-v2-native-read.mjs';

const repo = '/repos/' + CONTROL.repo;
const origin = 'https://api.github.com';
const limit = 2 * 1024 * 1024;
const custodyKind = 'PINO_CDV2_M4C_SIGNED_CUSTODY_V1';

export function identifyM4cClaimStore(claimDatabase) {
  const claimStore = realpathSync(claimDatabase);
  const stats = lstatSync(claimDatabase, { bigint: true });
  check(stats.isFile() && stats.ino > 0n, 'M4C_HOST_CLAIM_STORE_DRIFT');
  const claimStoreIdentitySha256 = hashCanonical({
    path: claimStore, device: stats.dev.toString(), inode: stats.ino.toString(), createdAtNs: stats.birthtimeNs.toString(),
  });
  return { claimStore, claimStoreIdentitySha256 };
}

/**
 * Entry point for the protected host. The admission digest and custody public
 * key come from trusted host configuration. The independent custodian attests
 * the writer lease, cleanup grant and durable journal at each checkpoint.
 */
export async function runM4cProtectedHost({
  admission, trustedAdmissionSha256, custodyPublicKey, readSignedCustody,
  runner, claimDatabase, githubToken, getReaderToken, getWriterToken,
  githubFetch, cloudflareFetch, clock = () => new Date().toISOString(),
}) {
  const pinned = structuredClone(admission);
  exactKeys(pinned, ['manifest', 'bootstrapReceipt', 'authority', 'claimStoreIdentitySha256'], 'M4C_HOST_ADMISSION_SHAPE');
  check(digest(trustedAdmissionSha256) && hashCanonical(pinned) === trustedAdmissionSha256, 'M4C_HOST_ADMISSION_DIGEST');
  check(custodyPublicKey instanceof KeyObject && custodyPublicKey.type === 'public' &&
    custodyPublicKey.asymmetricKeyType === 'ed25519' && typeof readSignedCustody === 'function', 'M4C_HOST_CUSTODY_TRUST');
  check(typeof getReaderToken === 'function' && typeof getWriterToken === 'function', 'M4C_HOST_CREDENTIAL_BINDINGS');
  const { manifest, bootstrapReceipt, authority, claimStoreIdentitySha256 } = pinned;
  const claimStore = authority?.claimStore;
  function verifyJournal() {
    const actual = identifyM4cClaimStore(claimDatabase);
    check(actual.claimStore === claimStore &&
      actual.claimStoreIdentitySha256 === claimStoreIdentitySha256, 'M4C_HOST_CLAIM_STORE_DRIFT');
  }
  verifyJournal();

  async function readCustody(request) {
    verifyJournal();
    const start = clock();
    const receipt = structuredClone(await readSignedCustody({ ...request, claimStoreIdentitySha256 }));
    exactKeys(receipt, ['kind', 'claimStoreIdentitySha256', 'evidence', 'signature'], 'M4C_HOST_CUSTODY_ENVELOPE');
    const { signature, ...payload } = receipt;
    check(payload.kind === custodyKind && payload.claimStoreIdentitySha256 === claimStoreIdentitySha256 &&
      typeof signature === 'string' && /^[A-Za-z0-9_-]{86}$/.test(signature), 'M4C_HOST_CUSTODY_ENVELOPE');
    const bytes = Buffer.from(signature, 'base64url');
    check(bytes.toString('base64url') === signature &&
      verify(null, Buffer.from(canonicalJson(payload)), custodyPublicKey, bytes), 'M4C_HOST_CUSTODY_SIGNATURE');
    const end = clock();
    verifyM4cCustodyEvidence(payload.evidence, { authority, intentSha256: request.intentSha256, claimStore, start, end });
    verifyJournal();
    return payload.evidence;
  }

  const operator = await createM4cProtectedRunner({
    manifest, bootstrapReceipt, authority, runner, claimDatabase, githubToken, githubFetch, cloudflareFetch, clock,
    readCustody,
    async getReaderToken() {
      await readCustody({
        operationId: authority.operationId, manifestSha256: authority.manifestSha256,
        intentSha256: null, target: structuredClone(manifest.target), claimStore, phase: null, intent: null, observation: null,
      });
      const token = await getReaderToken();
      verifyJournal();
      return token;
    },
    async getWriterToken() {
      verifyJournal();
      const token = await getWriterToken();
      verifyJournal();
      return token;
    },
  });
  try {
    const readbacks = [];
    for (const phase of ['predecessor', 'distractor', 'candidate']) {
      const { versionId, predecessorVersionId, readbackSha256, admissionSha256 } = await operator.submit(phase);
      readbacks.push({ phase, versionId, predecessorVersionId, admissionSha256, readbackSha256 });
    }
    return {
      status: 'M4C_READBACK_COMPLETE_CLEANUP_PENDING', operationId: authority.operationId,
      manifestSha256: authority.manifestSha256, readbacks, ...noAuthority,
    };
  } finally {
    operator.close();
  }
}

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
