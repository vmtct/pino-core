import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const release=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
const gate=release.slice(release.indexOf('- name: Validate Founder release request'),release.indexOf('- name: Check out exact approved main SHA'));
const install=release.slice(release.indexOf('- name: Install exact release tooling'),release.indexOf('- name: Verify production runtime contract'));
const deploy=release.slice(release.indexOf('- name: Upload and deploy exact Core version'));

test('Core release authority can retry only before the durable mutation boundary',()=>{
  assert.doesNotMatch(release,/Production release authority is one-shot/);
  assert.match(gate,/live_auth_hash/);
  assert.match(gate,/--jq '\.\[\]' \| jq -s '\.'/);
  assert.match(gate,/GITHUB_RUN_ATTEMPT.*-gt 1/s);
  assert.match(gate,/PINO_CORE_PRODUCTION_RELEASE: \*\*RECOVERY_ARMED\*\*/);
  assert.match(gate,/Same-authority retry is pre-promotion only/);
  assert.match(gate,/already has a terminal PASS/);
});

test('exact same-SHA main CI is the validation receipt and release only installs tooling',()=>{
  assert.match(gate,/actions\/workflows\/ci\.yml\/runs\?head_sha=\$\{core_sha\}/);
  assert.match(gate,/actions\/runs\/\$\{latest_ci_id\}\/jobs\?filter=latest/);
  assert.match(gate,/\.name=="validate".*\.conclusion=="success"/s);
  assert.match(install,/npm ci/);
  assert.doesNotMatch(install,/npm run (?:types|migrate:local|verify)/);
  assert.doesNotMatch(release,/Re-run locked local validation/);
});

test('same-authority pre-promotion retry reuses at most one exact uploaded candidate',()=>{
  assert.match(deploy,/predecessor="\$old_version"/);
  assert.match(deploy,/retry_candidate_matches/);
  assert.match(deploy,/multiple exact candidate versions/);
  assert.match(deploy,/versions_json="\$pre_versions_json"/);
  assert.match(deploy,/Retry candidate is already serving/);
  assert.match(deploy,/if \[ -z "\$version_id" \]; then[\s\S]*wrangler versions upload/);
});

test('migration mutation authorities remain one-shot',()=>{
  for(const f of ['core-production-migrations-0081-0085.yml','core-production-migration-0099.yml','core-production-migration-0101.yml']){
    const text=readFileSync(new URL('../.github/workflows/'+f,import.meta.url),'utf8');
    assert.match(text,/Migration authority is one-shot/);
  }
});
