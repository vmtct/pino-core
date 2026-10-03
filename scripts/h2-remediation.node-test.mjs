import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const root=new URL('../',import.meta.url); const r=(p)=>readFileSync(new URL(p,root),'utf8');
const release=r('.github/workflows/core-production-release.yml');
const bootstrap=r('.github/workflows/production-runtime-secret-bootstrap.yml');
const reset=r('.github/workflows/pre-ga-production-reset.yml');
const localAuth=r('.github/workflows/pre-ga-production-local-auth-verification.yml');
const unresolved=r('scripts/assert-no-unresolved-recovery.sh');
const crossRepo=r('scripts/assert-no-team-production-mutation.sh');
const releaseWatch=r('.github/workflows/production-release-recovery-watchdog.yml');
const preGaWatch=r('.github/workflows/pre-ga-recovery-watchdog.yml');
const latch=r('scripts/assert-no-live-durable-latch.sh');
const latchFlow=r('.github/workflows/production-live-durable-latch.yml');
test('H2 F01/F02 custody and recovery gates are executable/exhaustive',()=>{
  assert.doesNotMatch(release,/\$\{'bootstrap_body'/); assert.match(release,/printf '%s\\n' "\$bootstrap_body"/); assert.match(release,/printf '%s\\n' "\$bootstrap_body_now"/);
  assert.match(unresolved,/gh api --paginate --slurp/); assert.doesNotMatch(unresolved,/per_page=30/);
});
test('H2 F03 cross-repo fence covers mutation and recovery',()=>{
  for(const workflow of ['piner-production-release.yml','piner-production-release-recovery-watchdog.yml']) assert.ok(crossRepo.includes(workflow),workflow);
  assert.ok(release.indexOf('assert-no-team-production-mutation.sh') < release.indexOf('versions deploy "${version_id}@100%"'));
  assert.ok(reset.indexOf('assert-no-team-production-mutation.sh') < reset.indexOf('pre-ga-reset.ts wipe production'));
  assert.ok(localAuth.indexOf('assert-no-team-production-mutation.sh') < localAuth.indexOf('http://127.0.0.1:8791/run'));
  assert.ok(releaseWatch.indexOf('assert-no-team-production-mutation.sh') < releaseWatch.indexOf("recover-worker-promotion.sh 'pino-core'"));
  const localAuthWatchFence=preGaWatch.indexOf('assert-no-team-production-mutation.sh');
  const localAuthWatchRecovery=preGaWatch.indexOf('http://127.0.0.1:8791/recover');
  assert.ok(localAuthWatchFence>0 && localAuthWatchFence<localAuthWatchRecovery);
  const resetWatchFence=preGaWatch.lastIndexOf('assert-no-team-production-mutation.sh');
  const resetWatchRecovery=preGaWatch.indexOf('/time_travel/restore');
  assert.ok(resetWatchFence>0 && resetWatchFence<resetWatchRecovery);
});
test('H2 F04 release pins governed bootstrap or exact prior-release predecessor lineage',()=>{
  assert.match(bootstrap,/Final version ID: \$\{final_version_id\}/);
  assert.match(release,/PRODUCTION_SECRET_FINAL_VERSION_ID=\$bootstrap_final_version/);
  assert.match(release,/predecessor.*PRODUCTION_SECRET_FINAL_VERSION_ID/s);
  assert.match(release,/predecessor.*\^\[0-9a-f\]\{40\}\$/s);
  assert.match(release,/merged-main provenance/);
  assert.match(release,/terminal successful main CI/);
  assert.match(release,/CORE_PRODUCTION_RELEASE: \*\*PASS\*\*/);
  assert.match(release,/canonical Core production release workflow/);
  assert.match(release,/Traffic: 100%/);
  assert.match(release,/out-of-band writer during candidate upload/);
  assert.match(release,/unique latest version after upload/);
});
test('H2 F04 negative predecessor cases remain fail-closed',()=>{
  assert.match(release,/predecessor.*not.*valid 40-hex Core SHA/s);
  assert.match(release,/predecessor.*!=.*\$CORE_SHA/s);
  assert.match(release,/No prior governed Core production release authorization/);
  assert.match(release,/not backed by a successful canonical release run/);
});
test('H2 F05 latest effective same-SHA authority supersedes stale success',()=>{
  for(const text of [release,bootstrap,reset,r('.github/workflows/open-studio-core-staging-deploy.yml'),r('.github/workflows/pre-ga-staging-reset-rehearsal.yml')]) assert.doesNotMatch(text,/sort_by\(\.created_at \/\/ \.run_started_at \/\/ \.updated_at/);
  for(const text of [r('.github/workflows/staging-founder-auth-secret-bootstrap.yml'),r('.github/workflows/staging-runtime-secret-bootstrap.yml')]) assert.match(text,/sort_by\(\.updated_at \/\/ \.run_started_at \/\/ \.created_at/);
});
test('H2 F06 LIVE_DURABLE revocation is monotonic through git history latch',()=>{
  assert.match(latch,/commits\?sha=main&path=\$\{marker_path\}/); assert.match(latch,/--paginate --slurp/); assert.match(latchFlow,/DECLARE_LIVE_DURABLE/); assert.match(latchFlow,/live-durable-latch\.json/);
  assert.match(reset,/assert-no-live-durable-latch\.sh/); assert.ok((localAuth.match(/assert-no-live-durable-latch\.sh/g)||[]).length>=2);
});

// RC bounded release-control regression coverage for predecessor provenance.
test('H2 F07 already-serving predecessor requires independently proven prior release',()=>{
  assert.match(release,/Current 100% serving Core predecessor marker is not a valid 40-hex Core SHA/);
  assert.match(release,/same_sha_serving=false/);
  assert.match(release,/Release action: verified same-SHA serving no-op/);
  assert.match(release,/No Worker upload\/promotion, D1 migration/);
  assert.match(release,/commits\/\$\{predecessor_sha\}\/pulls/);
  assert.match(release,/merged_at != null and \.base\.ref == "main" and \.merge_commit_sha == \$sha/);
  assert.match(release,/actions\/workflows\/ci\.yml\/runs\?head_sha=\$\{predecessor_sha\}/);
  assert.match(release,/status=="completed" and \.conclusion=="success"/);
  assert.match(release,/Core production release/);
  assert.match(release,/Traffic: 100%/);
  assert.match(release,/Prior governed Core production release has no unique exact-SHA PASS receipt/);
  assert.match(release,/canonical release run/);
});
test('H2 F08 unrelated predecessor markers remain fail-closed',()=>{
  assert.match(release,/if \[ "\$predecessor" != "\$PRODUCTION_SECRET_FINAL_VERSION_ID" \]/);
  assert.match(release,/predecessor_message.*Core production \$predecessor/);
  assert.match(release,/predecessor.*!=.*\$CORE_SHA/s);
  assert.match(release,/No prior governed Core production release authorization/);
  assert.match(release,/not backed by a successful canonical release run/);
  assert.match(release,/\^\[0-9a-f\]\{40\}\$/);
});
