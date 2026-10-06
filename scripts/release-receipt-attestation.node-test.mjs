import test from 'node:test';
import assert from 'node:assert/strict';
import {attestCoreProductionPredecessor,parseCoreProductionPassReceipt,normalizeReleaseReceiptBody} from './production-authority/release-receipt-attestation.mjs';

const sha='a'.repeat(40);
const run={id:123,workflow_id:456,repository:{full_name:'vmtct/pino-core'},event:'issues',head_sha:sha,status:'completed',conclusion:'success',actor:{login:'vmtct'}};
const serving={deploymentId:'dep-1',versionId:'ver-1',message:`Core production ${sha}`};
const legacy=`CORE_PRODUCTION_RELEASE: **PASS**\\n\\n- Core source: ${sha}\\n- Workflow run: 123\\n- Traffic: 100%`;
const v2=`CORE_PRODUCTION_RELEASE: **PASS**
- Core source: ${sha}
- Workflow run: 123
- Worker version: ver-1
- Deployment ID: dep-1
- Traffic: 100%`;

test('normalizes legacy escaped newline comments',()=>{
  assert.match(normalizeReleaseReceiptBody(legacy),/^- Core source:/m);
  assert.equal(parseCoreProductionPassReceipt(legacy).schemaVersion,1);
});

test('legacy PASS backfills immutable identity only from the exact active serving predecessor',()=>{
  const out=attestCoreProductionPredecessor({receiptBody:legacy,expectedSha:sha,currentServing:serving,releaseRun:run,expectedWorkflowId:456});
  assert.equal(out.schemaVersion,2);
  assert.equal(out.sourceReceiptSchemaVersion,1);
  assert.equal(out.authorityKind,'CORE_RELEASE_RECEIPT_V1_CURRENT_SERVING_BACKFILL');
  assert.equal(out.deploymentId,'dep-1');
  assert.equal(out.workerVersion,'ver-1');
});

test('v2 PASS preserves direct immutable identity',()=>{
  const out=attestCoreProductionPredecessor({receiptBody:v2,expectedSha:sha,currentServing:serving,releaseRun:run,expectedWorkflowId:456});
  assert.equal(out.sourceReceiptSchemaVersion,2);
  assert.equal(out.authorityKind,'CORE_RELEASE_RECEIPT_V2_DIRECT');
});

test('backfill fails closed on serving or canonical run drift',()=>{
  assert.throws(()=>attestCoreProductionPredecessor({receiptBody:legacy,expectedSha:sha,currentServing:{...serving,message:'Core production '+ 'b'.repeat(40)},releaseRun:run,expectedWorkflowId:456}),/marker/i);
  assert.throws(()=>attestCoreProductionPredecessor({receiptBody:legacy,expectedSha:sha,currentServing:serving,releaseRun:{...run,conclusion:'failure'},expectedWorkflowId:456}),/authority/i);
});

test('v2 receipt reanchors deployment identity only when immutable worker version and governed serving marker still match',()=>{
  const prior=v2.replace('Deployment ID: dep-1','Deployment ID: dep-old');
  const out=attestCoreProductionPredecessor({receiptBody:prior,expectedSha:sha,currentServing:serving,releaseRun:run,expectedWorkflowId:456});
  assert.equal(out.authorityKind,'CORE_RELEASE_RECEIPT_V2_VERSION_REANCHORED');
  assert.equal(out.receiptDeploymentId,'dep-old');
  assert.equal(out.deploymentId,'dep-1');
  assert.equal(out.deploymentReanchored,true);
});

test('v2 receipt still fails closed when immutable worker version disagrees with active serving state',()=>{
  const bad=v2.replace('Worker version: ver-1','Worker version: ver-other');
  assert.throws(()=>attestCoreProductionPredecessor({receiptBody:bad,expectedSha:sha,currentServing:serving,releaseRun:run,expectedWorkflowId:456}),/WORKER_VERSION_MISMATCH/);
});
