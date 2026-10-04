import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseCoreProductionPassReceipt,normalizeReleaseReceiptBody} from './production-authority/release-receipt-attestation.mjs';

const incident1391=fs.readFileSync(new URL('../test/fixtures/release-control-plane/core-pass-1391-literal-escaped-newlines.txt',import.meta.url),'utf8').trimEnd();

test('incident #1391 historical PASS receipt with literal escaped newlines remains parseable',()=>{
  const normalized=normalizeReleaseReceiptBody(incident1391);
  assert.match(normalized,/^- Core source: 2287ca46259e885123a00ed4ec2a5e825bee7bb2$/m);
  const parsed=parseCoreProductionPassReceipt(incident1391);
  assert.deepEqual(parsed,{
    schemaVersion:2,
    coreSource:'2287ca46259e885123a00ed4ec2a5e825bee7bb2',
    workflowRun:36658706796,
    workerVersion:'35a0ba3e-e9e6-43c1-adba-66c14b9a1652',
    deploymentId:'a88a3575-ca7a-4a90-976e-48120e8d4eba',
    traffic:'100%',
  });
});
