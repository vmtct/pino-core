import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');

function between(startMarker,endMarker){
  const start=workflow.indexOf(startMarker);
  const end=workflow.indexOf(endMarker,start+startMarker.length);
  assert.notEqual(start,-1,`missing start marker: ${startMarker}`);
  assert.notEqual(end,-1,`missing end marker: ${endMarker}`);
  return workflow.slice(start,end);
}

test('incident #1519: job trigger accepts only the canonical Core release issue title',()=>{
  assert.match(workflow,/if: github\.event\.issue\.title == '\[GPT\] Core production release' && github\.event\.issue\.user\.login == 'vmtct'/);
  assert.doesNotMatch(workflow,/github\.event\.issue\.title == '\[GPT\] Production release'/);
});

test('incident #1504: migration receipt binds run identity before canonical run lookup',()=>{
  const block=between('verify_migration_receipt() {','for contract in "${migration_contracts[@]}"; do');
  const bind=block.indexOf('run_id="$(jq -r \'.runId // empty\' "$receipt_file")"');
  const validation=block.indexOf('[[ "$run_id" =~ ^[1-9][0-9]*$ ]]');
  const apiUse=block.indexOf('actions/runs/${run_id}');
  assert.ok(bind>=0,'run id binding missing');
  assert.ok(validation>bind,'run id must be validated after binding');
  assert.ok(apiUse>validation,'canonical run lookup must happen only after binding and validation');
});

test('incident #1513: predecessor receipt escapes are decoded before shell run-id extraction',()=>{
  const block=between('predecessor_pass_matches=','predecessor_release_run=');
  const normalize=block.indexOf('predecessor_pass_body="$(printf \'%b\' "$predecessor_pass_body")"');
  const parseRun=block.indexOf('predecessor_run_id="$(sed -nE');
  assert.ok(normalize>=0,'literal escaped-newline normalization missing');
  assert.ok(parseRun>normalize,'run-id extraction must happen after escaped-newline normalization');
});

test('incident #1516: freshness recheck binds workflow identity before first use',()=>{
  const block=between('reverify_migration_freshness_delta() {','for contract in "${migration_contracts[@]}"; do');
  assert.match(block,/local stem="\$\{workflow%\.yml\}" receipt_file workflow_file expected_workflow_id/);
  const bind=block.indexOf('expected_workflow_id="$(jq -r \'.workflowId\' "$receipt_file")"');
  const validation=block.indexOf('[[ "$expected_workflow_id" =~ ^[1-9][0-9]*$ ]]');
  const apiUse=block.indexOf('actions/workflows/${workflow}');
  assert.ok(bind>=0,'workflow id binding missing');
  assert.ok(validation>bind,'workflow id must be validated after binding');
  assert.ok(apiUse>validation,'workflow API recheck must happen only after binding and validation');
});

test('legacy predecessor receipt path delegates immutable attestation to the shared module',()=>{
  const block=between('release_issue_ids="$(gh api --paginate','version_id=""');
  assert.match(block,/node scripts\/production-authority\/release-receipt-attestation\.mjs/);
  assert.match(block,/--cmd attest-predecessor/);
});

test('Production gate invokes shared executable release-request verifier before parsing release fields',()=>{
  const block=between('issue_body="$(jq -r', 'main_sha="$(gh api');
  const shared=block.indexOf('node scripts/production-authority/release-request.mjs --cmd verify');
  const legacyParse=block.indexOf("grep -Ec '^CORE_SHA:");
  assert.ok(shared>=0,'shared executable verifier invocation missing');
  assert.ok(legacyParse>shared,'shared verifier must run before legacy field extraction during parity migration');
});
