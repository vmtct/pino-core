import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePinoriaSelfNickname } from '../src/modules/pinoria/application/pinoria-self-nickname.ts';

test('PAP-1660 normalizes optional Self Nickname, independent of Person name', () => {
  assert.equal(normalizePinoriaSelfNickname(undefined), null);
  assert.equal(normalizePinoriaSelfNickname('  Mây Hồng  '), 'Mây Hồng');
  assert.equal(normalizePinoriaSelfNickname('  e\u0301  '), 'é');
});
test('PAP-1660 40 Unicode code points are allowed, 41 are rejected', () => {
  assert.equal(normalizePinoriaSelfNickname('🌿'.repeat(40)), '🌿'.repeat(40));
  assert.throws(() => normalizePinoriaSelfNickname('🌿'.repeat(41)), {httpStatus:400});
});
test('PAP-1660 rejects invalid Nickname input and controls', () => {
  for (const value of [null, 24, [], {}, '  ', '\t', 'a\nb', 'a\u007fb', 'a\u0085b', 'a\u2028b']) {
    assert.throws(() => normalizePinoriaSelfNickname(value), {httpStatus:400}, JSON.stringify(value));
  }
});
