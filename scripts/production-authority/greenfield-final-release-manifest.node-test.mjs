import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildGreenfieldReleaseManifest as build,reviewGreenfieldReleaseManifest as review} from './greenfield-final-release-manifest.mjs';
import {buildGreenfieldSourceManifest} from './greenfield-release-manifest-review.mjs';
const noAuthority={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const d='d'.repeat(64),h=b=>createHash('sha256').update(b).digest('hex'),u=n=>n+'1111111-1111-4111-8111-111111111111';
function fixture(){
 const fields={CONFIRM:'RELEASE_FULL_GREENFIELD_OPTION_A',CANDIDATE_DB:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',OLD_DB:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',MEDIA:'pino-media',MEMBER_MEDIA:'pino-member-media-cutover-pap1017',STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017',RETAIN_ALL_R2:'YES',LEGACY_IDENTITY_TRANSFER:'NO',CORE_SHA:'a'.repeat(40),TEAM_SHA:'b'.repeat(40),EVALUATOR_SHA:'c'.repeat(40),PREDECESSOR_VERSION:u(1),PREDECESSOR_DEPLOYMENT:u(2),SOURCE_RUN_ID:'100',SOURCE_ARTIFACT_ID:'101',REVIEW_RUN_ID:'102',REVIEW_ARTIFACT_ID:'103',TEAM_CI_RUN_ID:'201',TEAM_BUILD_RUN_ID:'202',TEAM_STAGING_CD_RUN_ID:'203',EVALUATOR_AUTHORITY_RUN_ID:'204',EVALUATOR_AUTHORITY_ISSUE_NUMBER:'205',EVALUATOR_CI_RUN_ID:'206',TEAM_PREDECESSOR_VERSION:u(3),TEAM_PREDECESSOR_DEPLOYMENT:u(4),TEAM_STAGING_VERSION:u(5),TEAM_STAGING_DEPLOYMENT:u(6),EVALUATOR_VERSION:u(7),EVALUATOR_DEPLOYMENT:u(8),RELEASE_MANIFEST_SHA256:d};
 const context={kind:'PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1',status:'REQUEST_CONTEXT_REVIEW_ONLY',fields,...noAuthority};
 const artifacts={kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'REVIEW_CONSUMER_ARTIFACT_ONLY',sourceSha:fields.CORE_SHA,apiProvenanceAttested:false,sourceEvidence:{runId:100,artifactId:101,attempt:1,archiveDigest:'sha256:'+d,sourceEvidenceHash:d,bundleEvidenceHash:d,schemaDigest:d,migrationCount:219,configDigest:d,bundleDigest:d},reviewRunId:102,reviewArtifactId:103,reviewAttempt:1,reviewArchiveDigest:'sha256:'+d,reviewReceiptHash:d,...noAuthority};
 const manifestBytes=Buffer.from(JSON.stringify(build({context,artifacts})));fields.RELEASE_MANIFEST_SHA256=h(manifestBytes);
 return {context,artifacts,manifestBytes};
}
const deny=r=>{assert.equal(r.status,'HOLD');for(const k of Object.keys(noAuthority))assert.equal(r[k],false,k);};
test('exact immutable plan recomputed from independent source artifact review; no self-authority or cyclic live-proof digest',()=>{const f=fixture(),r=review(f);assert.equal(r.status,'REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY',r.reason);assert.equal(r.manifestSha256,h(f.manifestBytes));assert.notEqual(r.manifestSha256,r.manifest.sourceManifestSha256);assert.deepEqual(r.manifest.sourceManifest,buildGreenfieldSourceManifest(f));assert.equal(r.manifest.cutover.reopenRequiresSeparateAuthority,true);assert.equal(r.manifest.requiredProofs.length,7);for(const k of Object.keys(noAuthority))assert.equal(r[k],false);assert.equal(review({...f,manifestBytes:undefined}).manifestSha256,r.manifestSha256);});
for(const [name,mutate] of [
 ['source-only digest',f=>{f.context.fields.RELEASE_MANIFEST_SHA256=h(JSON.stringify(buildGreenfieldSourceManifest(f)));}],
 ['team CI pin drift',f=>{f.context.fields.TEAM_CI_RUN_ID='999';}],
 ['evaluator deployment drift',f=>{f.context.fields.EVALUATOR_DEPLOYMENT=u(9);}],
 ['cross-resource alias',f=>{f.context.fields.TEAM_STAGING_VERSION=f.context.fields.EVALUATOR_VERSION;}],
 ['duplicate dependency run',f=>{f.context.fields.EVALUATOR_CI_RUN_ID=f.context.fields.TEAM_CI_RUN_ID;}],
 ['source and dependency run alias',f=>{f.context.fields.TEAM_BUILD_RUN_ID=f.context.fields.SOURCE_RUN_ID;}],
 ['missing dependency pin',f=>{delete f.context.fields.TEAM_STAGING_CD_RUN_ID;}],
 ['artifact digest drift',f=>{f.artifacts.sourceEvidence.bundleDigest='0'.repeat(64);}],
 ['scope drift',f=>{f.context.fields.LEGACY_IDENTITY_TRANSFER='YES';}],
 ['extra asserted PASS',f=>{const m=JSON.parse(f.manifestBytes);m.releaseAuthorized=true;f.manifestBytes=Buffer.from(JSON.stringify(m));f.context.fields.RELEASE_MANIFEST_SHA256=h(f.manifestBytes);}],
 ['noncanonical bytes',f=>{f.manifestBytes=Buffer.concat([f.manifestBytes,Buffer.from('\n')]);f.context.fields.RELEASE_MANIFEST_SHA256=h(f.manifestBytes);}],
])test('immutable manifest HOLD: '+name,()=>{const f=fixture();mutate(f);deny(review(f));});
