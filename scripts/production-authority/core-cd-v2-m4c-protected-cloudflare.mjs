// PAP-2702: credential separation and fixed Cloudflare transport for M4C.
// The protected host must independently admit the native actor, target,
// credentials, and durable claim-store custody before it starts an effect.
import { realpathSync } from 'node:fs';
import { check, exactKeys, hashBytes, same, uuid } from './core-cd-v2-canonical.mjs';
import { nativeRequestUrl } from './core-cd-v2-m4a-native-preflight.mjs';
import { decodeNativeMetadata } from './core-cd-v2-native-metadata.mjs';
import { readBoundedNativeBody, validateNativeReadToken } from './core-cd-v2-native-read.mjs';
import { createM4cClaimedOperator } from './core-cd-v2-m4c-claimed-operator.mjs';
import { createM4cNativeInventoryReader } from './core-cd-v2-m4c-native-inventory.mjs';
import { openM4cSubmissionClaims } from './core-cd-v2-m4c-submission-claim.mjs';

const origin = 'https://api.cloudflare.com';
const prefix = '/client/v4';
const maxBytes = 2 * 1024 * 1024;

export function createM4cProtectedCloudflareOperator({
  target, r2CreatedAt, claimDatabase, readerToken, getWriterToken, verifyNativeAdmission,
  fetchImpl = globalThis.fetch, clock, timeoutMs = 20000,
}) {
  check(typeof verifyNativeAdmission === 'function' && typeof getWriterToken === 'function' &&
    typeof fetchImpl === 'function' && Number.isSafeInteger(timeoutMs) &&
    timeoutMs >= 100 && timeoutMs <= 30000, 'M4C_PROTECTED_TRANSPORT_CONFIGURATION');
  const reader = validateNativeReadToken(readerToken);
  const pinned = structuredClone(target);
  const account = '/accounts/' + pinned.accountId;
  const uploadPath = account + '/workers/workers/' + pinned.workerId + '/versions';

  async function transmit(request, token, body) {
    const readOnly = request.method === 'GET';
    const scopedBase = readOnly && request.path.startsWith('/zones/') ? '/zones' : account;
    const url = readOnly && request.path === '/zones'
      ? nativeRequestUrl(origin, prefix, '', request.path, request.query)
      : nativeRequestUrl(origin, prefix, scopedBase, request.path, request.query);
    const response = await fetchImpl(url, {
      method: request.method, redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json',
        ...(readOnly ? {} : { 'Content-Type': 'application/json' }) },
      ...(readOnly ? {} : { body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if ([401, 403].includes(response.status)) throw Error('M4C_PROVIDER_STOP');
    check(response.status === 200 || (!readOnly && response.status === 201), 'M4C_NATIVE_HTTP_UNQUALIFIED');
    check(/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? ''), 'M4C_NATIVE_HTTP_CONTENT_TYPE');
    return readBoundedNativeBody(response, maxBytes);
  }

  const readInventory = createM4cNativeInventoryReader({
    target: pinned, r2CreatedAt, clock,
    read: request => {
      check(request.method === 'GET', 'M4C_READER_GET_ONLY');
      return transmit(request, reader);
    },
  });
  const claims = openM4cSubmissionClaims(claimDatabase);
  try {
    const claimStore = realpathSync(claimDatabase);
    const operator = createM4cClaimedOperator({
      claims, readInventory, clock,
      verifyNativeAdmission: evidence => {
        check(same(evidence.manifest.target, pinned), 'M4C_PROTECTED_TARGET_DRIFT');
        return verifyNativeAdmission({ ...evidence, claimStore });
      },
      sendOnce: async ({ request, body }) => {
        exactKeys(request, ['method', 'path', 'query', 'bodySha256'], 'M4C_WRITER_REQUEST_SHAPE');
        exactKeys(request.query, ['deploy'], 'M4C_WRITER_QUERY_SHAPE');
        check(request.method === 'POST' && request.path === uploadPath &&
          typeof request.query.deploy === 'boolean' && typeof body === 'string' &&
          Buffer.byteLength(body) <= 8192 && hashBytes(Buffer.from(body)) === request.bodySha256, 'M4C_WRITER_EXACT_REQUEST_REQUIRED');
        const writer = validateNativeReadToken(await getWriterToken());
        check(writer !== reader, 'M4C_READER_WRITER_CUSTODY_COLLISION');
        const result = decodeNativeMetadata(await transmit(request, writer, body));
        check(result.success === true && Array.isArray(result.errors) && result.errors.length === 0 &&
          uuid(result.result?.id), 'M4C_WRITER_RESPONSE_UNCONFIRMED');
        return { versionId: result.result.id };
      },
    });
    return { ...operator, close: () => claims.close() };
  } catch (error) {
    claims.close();
    throw error;
  }
}
