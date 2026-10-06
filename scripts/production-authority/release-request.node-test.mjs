import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildCoreProductionReleaseRequest,CORE_PRODUCTION_RELEASE_TITLE} from './release-request.mjs';

const sha='5'.repeat(40);
const readiness='a'.repeat(64);
const bundle={schemaVersion:1,candidateSha:sha,readinessEvidenceHash:readiness,authorities:[{workflow:'core-production-migration-0101.yml',workflowId:123,runId:456}]};

test('builds the exact canonical Core production issue title and typed body',()=>{
  const out=buildCoreProductionReleaseRequest({candidateSha:sha,bootstrapIssue:1518,readinessEvidenceHash:readiness,migrationAuthorityBundle:bundle});
  assert.equal(out.title,'[GPT] Core production release');
  assert.equal(out.title,CORE_PRODUCTION_RELEASE_TITLE);
  assert.equal(out.body.split('\n')[0],`CORE_SHA: ${sha}`);
  assert.equal(out.body.split('\n')[1],'CONFIRM: RELEASE_PRODUCTION');
  assert.match(out.body,/^PRODUCTION_SECRET_BOOTSTRAP_ISSUE: 1518$/m);
  assert.match(out.body,new RegExp(`^RELEASE_READINESS_EVIDENCE_HASH: ${readiness}$`,'m'));
  const decoded=JSON.parse(Buffer.from(out.migrationAuthorityBundleB64,'base64').toString('utf8'));
  assert.deepEqual(decoded,bundle);
});

test('fails closed on candidate/readiness drift or malformed bootstrap identity',()=>{
  assert.throws(()=>buildCoreProductionReleaseRequest({candidateSha:'bad',bootstrapIssue:1,readinessEvidenceHash:readiness,migrationAuthorityBundle:bundle}),/SHA_INVALID/);
  assert.throws(()=>buildCoreProductionReleaseRequest({candidateSha:sha,bootstrapIssue:0,readinessEvidenceHash:readiness,migrationAuthorityBundle:bundle}),/BOOTSTRAP_ISSUE_INVALID/);
  assert.throws(()=>buildCoreProductionReleaseRequest({candidateSha:sha,bootstrapIssue:1,readinessEvidenceHash:'b'.repeat(64),migrationAuthorityBundle:bundle}),/BUNDLE_READINESS_MISMATCH/);
  assert.throws(()=>buildCoreProductionReleaseRequest({candidateSha:sha,bootstrapIssue:1,readinessEvidenceHash:readiness,migrationAuthorityBundle:{...bundle,candidateSha:'6'.repeat(40)}}),/BUNDLE_SHA_MISMATCH/);
});

test('CLI emits the same typed request without mutating GitHub',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pino-release-request-'));
  const bundleFile=path.join(dir,'bundle.json');
  fs.writeFileSync(bundleFile,JSON.stringify(bundle));
  const run=spawnSync(process.execPath,[fileURLToPath(new URL('./release-request.mjs',import.meta.url)),'--candidate',sha,'--bootstrap-issue','1518','--readiness-evidence-hash',readiness,'--migration-bundle-file',bundleFile],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const out=JSON.parse(run.stdout);
  assert.equal(out.title,'[GPT] Core production release');
  assert.equal(out.body,buildCoreProductionReleaseRequest({candidateSha:sha,bootstrapIssue:1518,readinessEvidenceHash:readiness,migrationAuthorityBundle:bundle}).body);
});

test('shared verifier accepts generator output and fails closed on canonical workflow-set drift',async()=>{
  const {verifyCoreProductionReleaseRequest,CORE_PRODUCTION_MIGRATION_WORKFLOWS}=await import('./release-request.mjs');
  const full={schemaVersion:1,candidateSha:sha,readinessEvidenceHash:readiness,authorities:CORE_PRODUCTION_MIGRATION_WORKFLOWS.map((workflow,i)=>({workflow,workflowId:i+1,runId:i+10}))};
  const req=buildCoreProductionReleaseRequest({candidateSha:sha,bootstrapIssue:1518,readinessEvidenceHash:readiness,migrationAuthorityBundle:full});
  assert.equal(verifyCoreProductionReleaseRequest(req).status,'PASS');
  const bad={...full,authorities:full.authorities.slice(1)};
  const badReq=buildCoreProductionReleaseRequest({candidateSha:sha,bootstrapIssue:1518,readinessEvidenceHash:readiness,migrationAuthorityBundle:bad});
  assert.throws(()=>verifyCoreProductionReleaseRequest(badReq),/WORKFLOW_SET_INVALID/);
});
