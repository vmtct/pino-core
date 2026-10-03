import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const release=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
const deploy=release.slice(release.indexOf('- name: Upload and deploy exact Core version'));
const delta=deploy.slice(deploy.indexOf('reverify_migration_freshness_delta()'),deploy.indexOf('promotion_attempted=1'));

test('predecessor receipt schema evolution is upgraded through a deterministic attestation',()=>{
  assert.match(deploy,/release-receipt-attestation\.mjs/);
  assert.match(deploy,/predecessor_attestation=/);
  assert.match(deploy,/--deployment-id "\$old_deployment_id"/);
  assert.match(deploy,/--version-id "\$old_version"/);
  assert.match(deploy,/--serving-message "\$predecessor_message"/);
  assert.doesNotMatch(deploy,/Prior governed Core production PASS receipt lacks immutable deployment identity/);
});

test('pre-promotion migration gate revalidates only mutable workflow identity and freshness delta',()=>{
  assert.match(delta,/reverify_migration_freshness_delta/);
  assert.match(delta,/actions\/workflows\/\$\{workflow\}/);
  assert.match(delta,/verify-freshness/);
  assert.match(delta,/actor=vmtct/);
  assert.doesNotMatch(delta,/verify-receipt/);
  assert.doesNotMatch(delta,/actions\/runs\/\$\{run_id\}/);
  assert.doesNotMatch(delta,/receipt migration jobs/);
});

test('request gate still performs full immutable migration receipt verification once',()=>{
  const gate=release.slice(release.indexOf('- name: Validate Founder release request'),release.indexOf('- name: Check out exact approved main SHA'));
  assert.match(gate,/verify_migration_receipt\(\)/);
  assert.match(gate,/verify-receipt/);
  assert.match(gate,/actions\/runs\/\$\{run_id\}\/jobs/);
});
