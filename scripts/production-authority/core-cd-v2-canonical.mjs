// PAP-2697 WP-01/02. Pure deterministic encoding; not release authority.
import { createHash } from 'node:crypto';
export const check = (ok, reason) => { if (!ok) throw Error(reason); };
export const sha = v => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v);
export const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export const uuid = v => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
export const positive = v => Number.isSafeInteger(v) && v > 0;
export const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype,null].includes(Object.getPrototypeOf(v));
export function exactKeys(v, keys, reason) {
  check(plain(v) && Object.keys(v).length === keys.length && keys.every(k=>Object.hasOwn(v,k)), reason);
}
export function canonicalJson(v) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    check(Number.isSafeInteger(v) && !Object.is(v,-0), 'CANONICAL_INTEGER_REQUIRED');
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) {
    check(Object.keys(v).length === v.length && Array.from({length:v.length},(_,i)=>Object.hasOwn(v,i)).every(Boolean),'CANONICAL_SPARSE_ARRAY');
    return '[' + v.map(canonicalJson).join(',') + ']';
  }
  check(plain(v), 'CANONICAL_JSON_VALUE_REQUIRED');
  const keys = Object.keys(v).sort();
  check(keys.every(k => !['__proto__','constructor','prototype'].includes(k)), 'CANONICAL_UNSAFE_KEY');
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}
export const hashBytes = bytes => createHash('sha256').update(bytes).digest('hex');
export const hashCanonical = v => hashBytes(Buffer.from(canonicalJson(v),'utf8'));
export const same = (a,b) => canonicalJson(a) === canonicalJson(b);
export const unique = xs => Array.isArray(xs) && new Set(xs).size === xs.length;
export const noAuthority = Object.freeze({
  releaseAuthorized:false, deployable:false, providerEvidenceVerified:false,
  migrationAuthorized:false, rollbackAuthorized:false
});
