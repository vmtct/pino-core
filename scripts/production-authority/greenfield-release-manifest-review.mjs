// PAP-1017: exact source/target portion of the greenfield release manifest.
// Neither a valid digest nor matching archive evidence grants release authority.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {CLEAN_CUTOVER_CONFIRM,LEGACY_GREENFIELD_CONFIRM} from './greenfield-release-request.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const sha=/^[a-f0-9]{40}$/, digest=/^[a-f0-9]{64}$/, archive=/^sha256:[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const positive=x=>Number.isSafeInteger(x)&&x>0;
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const noAuthority={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const missingProofs=['trusted-provider-inventory-and-candidate-binding','candidate-specific-founder-bootstrap-and-staff-registration','negative-acl-and-provider-contracts','exact-team-evaluator-and-ho-ingress','q1-writer-closure-and-recovery','protected-mutation-operator'];
const cleanMissingProofs=missingProofs.map(p=>p==='q1-writer-closure-and-recovery'?'isolated-fresh-target-legacy-nonaccess-shared-effects-and-safe-recovery':p);
export function pinGreenfieldSourceArtifacts(f,a){
 const s=a?.sourceEvidence;
 check(a?.kind==='PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1'&&a.status==='REVIEW_CONSUMER_ARTIFACT_ONLY'&&a.sourceSha===f.CORE_SHA&&a.apiProvenanceAttested===false&&Object.keys(noAuthority).every(k=>a[k]===false),'ARTIFACT_CONTEXT_INVALID');
 check([s?.runId,s?.artifactId,s?.attempt,a.reviewRunId,a.reviewArtifactId,a.reviewAttempt,s?.migrationCount].every(positive)&&String(s.runId)===f.SOURCE_RUN_ID&&String(s.artifactId)===f.SOURCE_ARTIFACT_ID&&String(a.reviewRunId)===f.REVIEW_RUN_ID&&String(a.reviewArtifactId)===f.REVIEW_ARTIFACT_ID&&s.runId!==a.reviewRunId&&s.artifactId!==a.reviewArtifactId,'ARTIFACT_ID_DRIFT');
 check([s.sourceEvidenceHash,s.bundleEvidenceHash,s.schemaDigest,s.configDigest,s.bundleDigest,a.reviewReceiptHash].every(x=>typeof x==='string'&&digest.test(x))&&[s.archiveDigest,a.reviewArchiveDigest].every(x=>typeof x==='string'&&archive.test(x)),'ARTIFACT_DIGEST_INVALID');
 return {producer:{runId:s.runId,attempt:s.attempt,artifactId:s.artifactId,archiveDigest:s.archiveDigest,sourceEvidenceHash:s.sourceEvidenceHash,bundleEvidenceHash:s.bundleEvidenceHash,schemaDigest:s.schemaDigest,migrationCount:s.migrationCount,configDigest:s.configDigest,bundleDigest:s.bundleDigest},consumer:{runId:a.reviewRunId,attempt:a.reviewAttempt,artifactId:a.reviewArtifactId,archiveDigest:a.reviewArchiveDigest,receiptHash:a.reviewReceiptHash}};
}
export function buildGreenfieldSourceManifest({context,artifacts}={}){
 check(context?.kind==='PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1'&&context.status==='REQUEST_CONTEXT_REVIEW_ONLY'&&Object.keys(noAuthority).every(k=>context[k]===false),'REQUEST_CONTEXT_INVALID');
 const f=context.fields??{};
 check([f.CORE_SHA,f.TEAM_SHA,f.EVALUATOR_SHA].every(x=>typeof x==='string'&&sha.test(x))&&[f.PREDECESSOR_VERSION,f.PREDECESSOR_DEPLOYMENT].every(x=>typeof x==='string'&&uuid.test(x))&&f.PREDECESSOR_VERSION!==f.PREDECESSOR_DEPLOYMENT,'SOURCE_OR_PREDECESSOR_INVALID');
 const clean=f.CONFIRM===CLEAN_CUTOVER_CONFIRM;
 check((clean||f.CONFIRM===LEGACY_GREENFIELD_CONFIRM)&&f.CANDIDATE_DB==='b7c0f18c-afc2-4f2c-beed-949838d9bbfd'&&f.OLD_DB==='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71'&&f.MEDIA==='pino-media'&&f.MEMBER_MEDIA==='pino-member-media-cutover-pap1017'&&f.STAFF_DOCUMENTS==='pino-staff-documents-cutover-pap1017'&&f.RETAIN_ALL_R2==='YES'&&f.LEGACY_IDENTITY_TRANSFER==='NO','TARGET_SCOPE_MISMATCH');
 return {kind:'PINO_GREENFIELD_SOURCE_MANIFEST_V1',status:'SOURCE_MANIFEST_REVIEW_ONLY',...(clean?{cutoverMode:'GREENFIELD_CLEAN_CUTOVER'}:{}),source:{core:f.CORE_SHA,team:f.TEAM_SHA,evaluator:f.EVALUATOR_SHA},predecessor:{version:f.PREDECESSOR_VERSION,deployment:f.PREDECESSOR_DEPLOYMENT},target:{oldDb:f.OLD_DB,candidateDb:f.CANDIDATE_DB,media:f.MEDIA,memberMedia:f.MEMBER_MEDIA,staffDocuments:f.STAFF_DOCUMENTS,retainAllR2:true,legacyIdentityTransfer:false},artifacts:pinGreenfieldSourceArtifacts(f,artifacts),missingProofs:[...(clean?cleanMissingProofs:missingProofs)],...noAuthority};
}
export function reviewGreenfieldSourceManifest({context,artifacts,manifestBytes,sourceManifestSha256}={}){
 try{
  check(Buffer.isBuffer(manifestBytes)&&manifestBytes.length>0&&manifestBytes.length<=32768,'MANIFEST_BYTES_INVALID');
  const expected=buildGreenfieldSourceManifest({context,artifacts}),canonical=Buffer.from(JSON.stringify(expected),'utf8');
  check(manifestBytes.equals(canonical)&&equal(JSON.parse(manifestBytes.toString('utf8')),expected),'MANIFEST_CONTENT_DRIFT');
  const manifestSha256=hash(manifestBytes);
  check(typeof sourceManifestSha256==='string'&&digest.test(sourceManifestSha256)&&manifestSha256===sourceManifestSha256,'SOURCE_MANIFEST_DIGEST_DRIFT');
  return {status:'REVIEW_SOURCE_MANIFEST_ONLY',manifestSha256,missingProofs:[...expected.missingProofs],...noAuthority};
 }catch(e){return {status:'HOLD',reason:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'MANIFEST_REVIEW_FAILED',...noAuthority};}
}
