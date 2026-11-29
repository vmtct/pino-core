import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyFreshD1Recovery as classify} from './fresh-d1-recovery-contract.mjs';
const u=n=>n.repeat(8)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(12);
const p={mode:'FRESH_D1',sourceSha:'a'.repeat(40),oldDb:u('1'),candidateDb:u('2'),oldVersion:u('3'),oldDeploymentId:u('4'),candidateVersion:u('5'),candidateMarker:'PINO_CORE:fixture',writeFenceEvidenceHash:'b'.repeat(64)};
const o={mode:p.mode,sourceSha:p.sourceSha,oldVersionDb:p.oldDb,candidateVersionDb:p.candidateDb,activeDb:p.candidateDb,activeTraffic:100,candidateVersion:p.candidateVersion,candidateMarker:p.candidateMarker,candidateDeploymentId:u('6'),currentDeploymentId:u('6'),currentVersion:p.candidateVersion,currentMarker:p.candidateMarker,previousDeploymentId:p.oldDeploymentId,promotionAttempted:true,writeEvidence:{hash:p.writeFenceEvidenceHash,sourceSha:p.sourceSha,candidateDb:p.candidateDb,oldDb:p.oldDb,candidateDeploymentId:u('6'),coversAllWriters:true,continuouslyQuiesced:true,fenceStillActive:true,candidateAcceptedWrites:0,oldAcceptedWrites:0,laterWriteAuthorization:false}};
const noAuth=r=>{assert.equal(r.rollbackAuthorized,false);assert.equal(r.releaseAuthorized,false)};
test('owned write-free fixture produces review only',()=>{const r=classify(p,o);assert.equal(r.status,'REVIEW_RESTORE_ONLY');noAuth(r)});
test('baseline untouched before traffic is observational only',()=>{const r=classify(p,{...o,promotionAttempted:false,currentVersion:p.oldVersion,currentDeploymentId:p.oldDeploymentId,activeDb:p.oldDb,candidateDeploymentId:null});assert.equal(r.status,'BASELINE_OBSERVED_ONLY');noAuth(r)});
for(const [label,patch] of [
 ['unowned deployment',{currentDeploymentId:u('7')}],
 ['split traffic',{activeTraffic:50}],
 ['old version binding mismatch',{oldVersionDb:p.candidateDb}],
 ['new version binding mismatch',{candidateVersionDb:p.oldDb}],
 ['active DB mismatch',{activeDb:p.oldDb}],
 ['wrong SHA',{sourceSha:'c'.repeat(40)}],
 ['missing deployment id',{currentDeploymentId:null}],
 ['unknown promotion',{promotionAttempted:undefined}],
 ['missing write evidence',{writeEvidence:null}],
 ['unexpected writes',{writeEvidence:{...o.writeEvidence,candidateAcceptedWrites:1}}],
 ['unknown write count',{writeEvidence:{...o.writeEvidence,candidateAcceptedWrites:undefined}}],
 ['old DB writes',{writeEvidence:{...o.writeEvidence,oldAcceptedWrites:1}}],
 ['incomplete writer coverage',{writeEvidence:{...o.writeEvidence,coversAllWriters:false}}],
 ['not continuously quiesced',{writeEvidence:{...o.writeEvidence,continuouslyQuiesced:false}}],
 ['fence no longer active',{writeEvidence:{...o.writeEvidence,fenceStillActive:false}}],
 ['later write approval',{writeEvidence:{...o.writeEvidence,laterWriteAuthorization:true}}],
 ['stale proof hash',{writeEvidence:{...o.writeEvidence,hash:'c'.repeat(64)}}],
 ['proof wrong deployment',{writeEvidence:{...o.writeEvidence,candidateDeploymentId:u('7')}}],
 ['proof wrong db',{writeEvidence:{...o.writeEvidence,candidateDb:p.oldDb}}],
 ['same-version different deployment',{currentVersion:p.oldVersion,currentDeploymentId:u('7'),activeDb:p.oldDb}],
 ['unowned marker before immutable deployment known',{candidateDeploymentId:null,currentMarker:'OTHER'}],
 ['already baseline after attempted promotion',{currentVersion:p.oldVersion,currentDeploymentId:p.oldDeploymentId,activeDb:p.oldDb}],
])test(label,()=>{const r=classify(p,{...o,...patch});assert.equal(r.status,'HOLD');noAuth(r)});
test('unknown deployment ID can only classify owned direct successor for review',()=>{const r=classify(p,{...o,candidateDeploymentId:null});assert.equal(r.status,'REVIEW_RESTORE_ONLY');noAuth(r)});
test('DB alias rejected',()=>{const r=classify({...p,candidateDb:p.oldDb},o);assert.equal(r.status,'HOLD');noAuth(r)});
test('invalid input refused',()=>{const r=classify(null,null);assert.equal(r.status,'HOLD');noAuth(r)});

test('known deployment with wrong current marker holds',()=>{const r=classify(p,{...o,currentMarker:'OTHER'});assert.equal(r.status,'HOLD');noAuth(r)});
test('known deployment with absent marker holds',()=>{const r=classify(p,{...o,currentMarker:undefined});assert.equal(r.status,'HOLD');noAuth(r)});
