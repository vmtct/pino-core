import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildGreenfieldReleaseManifest,reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';
import {CLEAN_CUTOVER_CONFIRM} from './greenfield-release-request.mjs';
import {buildCandidateVersionMarker} from './greenfield-cutover-version-readback.mjs';
import {executeProtectedCutoverHost,requireHostedCutoverEnv,verifyCutoverSecretNames} from './greenfield-protected-cutover-host.mjs';
import {dependencyFixture} from './greenfield-dependency-review.fixture.mjs';
import {GREENFIELD_CANDIDATE_BLANK_TABLES,GREENFIELD_POST_REHEARSAL_V2_READ_SQL} from './greenfield-provider-observer.mjs';
import {cutoverFixture as fixture} from './greenfield-protected-cutover-host.fixture.mjs';
const candidate='cccccccc-cccc-4ccc-8ccc-cccccccccccc',candidateDeployment='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
test('whole protected host sequence verifies real contracts and ends only held, never reopens',async()=>{const f=fixture(),r=await executeProtectedCutoverHost(f);assert.equal(r.status,'SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL',r.reason);assert.equal(r.heldVersion,candidate);assert.equal(r.heldDeployment,candidateDeployment);assert.equal(r.reopenAuthorized,false);assert.deepEqual(f.events,['record-preflight','prepare','upload-arm','upload','record-upload','promotion-arm','promotion','record-promotion']);});
test('untrusted host env refuses before I/O; local call cannot execute protected job',()=>{assert.throws(()=>requireHostedCutoverEnv({GITHUB_ACTIONS:'false'}),/HOST_CONTEXT_REQUIRED/);});
test('stage and private data drift stop before any upload or promotion',async()=>{for(const key of ['privateDrift','stageDrift']){const f=fixture();f.state[key]=true;const r=await executeProtectedCutoverHost(f);assert.equal(r.status,'HOLD');assert.equal(f.state.upload,0);assert.equal(f.state.promotion,0);}});
test('missing candidate runtime secret name prevents promotion after non-serving upload',async()=>{const f=fixture();f.state.secretMissing=true;const r=await executeProtectedCutoverHost(f);assert.equal(r.reason,'CUTOVER_REQUIRED_RUNTIME_SECRET_MISSING');assert.equal(f.state.upload,1);assert.equal(f.state.promotion,0);});
test('lost upload or missing checkpoint cannot advance promotion',async()=>{for(const mutate of [f=>{f.uploadDriver.submit=async()=>{throw Error('lost');};},f=>{f.record=async name=>{if(name==='upload')throw Error('checkpoint lost');};}]){const f=fixture();mutate(f);const r=await executeProtectedCutoverHost(f);assert.equal(r.status,'HOLD');assert.equal(f.state.promotion,0);}});

test('verified recovery reuses the existing held version and will not invoke upload',async()=>{
 const initial=fixture();
 const originalReceipt=await executeProtectedCutoverHost(initial);
 const originalAttempt=originalReceipt.upload.attempt;
 const f=fixture();
 const original={admission:f.source.admission,preflight:originalReceipt.preflight,cutoverArchiveSha256:'a'.repeat(64),
  uploadArm:{attempt:originalAttempt,receipt:{attemptSha256:createHash('sha256').update(JSON.stringify(originalAttempt)).digest('hex')}}};
 f.state.upload=1;
 delete f.uploadDriver;
 const request=f.request;
 f.request=async input=>input.path.endsWith('/pino-core/versions')
  ? {success:true,result:{items:[{id:candidate,annotations:{'workers/tag':originalAttempt.marker.tag,'workers/message':originalAttempt.marker.message}}]}}
  : request(input);
 f.recovery={original,versionId:candidate,authority:{issueNumber:17,runId:124,bodySha256:'a'.repeat(64)}};
 const r=await executeProtectedCutoverHost(f);
 assert.equal(r.status,'SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL',r.reason);
 assert.equal(r.upload.status,'NON_SERVING_RECOVERED_UPLOAD_VERIFIED');
 assert.equal(r.upload.receipt.originalArchiveSha256,original.cutoverArchiveSha256);
 assert.deepEqual(f.events,['record-preflight','record-upload','promotion-arm','promotion','record-promotion']);
 assert.equal(f.state.upload,1);
});
