import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildGreenfieldSourceManifest as build,reviewGreenfieldSourceManifest as review} from './greenfield-release-manifest-review.mjs';
import {CLEAN_CUTOVER_CONFIRM} from './greenfield-release-request.mjs';
const noAuthority={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const d='d'.repeat(64),h=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const fields={CONFIRM:'RELEASE_FULL_GREENFIELD_OPTION_A',CANDIDATE_DB:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',OLD_DB:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',MEDIA:'pino-media',MEMBER_MEDIA:'pino-member-media-cutover-pap1017',STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017',RETAIN_ALL_R2:'YES',LEGACY_IDENTITY_TRANSFER:'NO',CORE_SHA:'a'.repeat(40),TEAM_SHA:'b'.repeat(40),EVALUATOR_SHA:'c'.repeat(40),PREDECESSOR_VERSION:'11111111-1111-1111-1111-111111111111',PREDECESSOR_DEPLOYMENT:'22222222-2222-2222-2222-222222222222',SOURCE_RUN_ID:'100',SOURCE_ARTIFACT_ID:'101',REVIEW_RUN_ID:'102',REVIEW_ARTIFACT_ID:'103',RELEASE_MANIFEST_SHA256:d};
 const context={kind:'PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1',status:'REQUEST_CONTEXT_REVIEW_ONLY',fields,...noAuthority};
 const artifacts={kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'REVIEW_CONSUMER_ARTIFACT_ONLY',sourceSha:fields.CORE_SHA,apiProvenanceAttested:false,sourceEvidence:{runId:100,artifactId:101,attempt:1,archiveDigest:'sha256:'+d,sourceEvidenceHash:d,bundleEvidenceHash:d,schemaDigest:d,migrationCount:216,configDigest:d,bundleDigest:d},reviewRunId:102,reviewArtifactId:103,reviewAttempt:1,reviewArchiveDigest:'sha256:'+d,reviewReceiptHash:d,...noAuthority};
 const manifestBytes=Buffer.from(JSON.stringify(build({context,artifacts})));const sourceManifestSha256=h(manifestBytes);
 return {context,artifacts,manifestBytes,sourceManifestSha256};
}
const assertNoAuthority=r=>{for(const k of Object.keys(noAuthority))assert.equal(r[k],false,k);};
test('PAP-1017 source manifest exact bytes, target, archive and independent source digest match; remains review-only',()=>{const f=fixture(),r=review(f);assert.equal(r.status,'REVIEW_SOURCE_MANIFEST_ONLY',r.reason);assert.equal(r.manifestSha256,h(f.manifestBytes));assert.ok(r.missingProofs.includes('q1-writer-closure-and-recovery'));assertNoAuthority(r);});
for(const [name,mutate] of [['request digest',f=>{f.sourceManifestSha256='0'.repeat(64);}],['target alias',f=>{f.context.fields.CANDIDATE_DB=f.context.fields.OLD_DB;}],['team source drift',f=>{f.context.fields.TEAM_SHA='e'.repeat(40);}],['archive identity drift',f=>{f.artifacts.sourceEvidence.artifactId=999;}],['bundle digest drift',f=>{f.artifacts.sourceEvidence.bundleDigest='e'.repeat(64);}],['provider authority spoof',f=>{f.artifacts.providerEvidenceVerified=true;}],['same predecessor IDs',f=>{f.context.fields.PREDECESSOR_DEPLOYMENT=f.context.fields.PREDECESSOR_VERSION;}],['consumer attempt absent',f=>{delete f.artifacts.reviewAttempt;}],['noncanonical JSON',f=>{f.manifestBytes=Buffer.concat([f.manifestBytes,Buffer.from('\n')]);f.sourceManifestSha256=h(f.manifestBytes);}]]){
 test('PAP-1017 manifest HOLD: '+name,()=>{const f=fixture();mutate(f);const r=review(f);assert.equal(r.status,'HOLD');assertNoAuthority(r);});
}
test('PAP-1017 manifest cannot add self-asserted PASS even when rehashed',()=>{const f=fixture(),m=JSON.parse(f.manifestBytes);m.releaseAuthorized=true;f.manifestBytes=Buffer.from(JSON.stringify(m));f.sourceManifestSha256=h(f.manifestBytes);const r=review(f);assert.equal(r.status,'HOLD');assertNoAuthority(r);});

test('clean source manifest review binds distinct mode and explicit isolation proof; prior digest cannot carry over',()=>{const f=fixture();f.context.fields.CONFIRM=CLEAN_CUTOVER_CONFIRM;assert.equal(review(f).status,'HOLD');const m=build(f);assert.equal(m.cutoverMode,'GREENFIELD_CLEAN_CUTOVER');assert.ok(m.missingProofs.includes('isolated-fresh-target-legacy-nonaccess-shared-effects-and-safe-recovery'));f.manifestBytes=Buffer.from(JSON.stringify(m));f.sourceManifestSha256=h(f.manifestBytes);const r=review(f);assert.equal(r.status,'REVIEW_SOURCE_MANIFEST_ONLY',r.reason);assert.deepEqual(r.missingProofs,m.missingProofs);assertNoAuthority(r);});
