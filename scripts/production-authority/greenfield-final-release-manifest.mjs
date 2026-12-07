// PAP-1017: immutable Option A release plan. Live evidence is deliberately
// external and must bind this digest, rather than recursively hashing itself.
// This is a review contract, not a protected mutation operator.
import {createHash} from 'node:crypto';
import {buildGreenfieldSourceManifest} from './greenfield-release-manifest-review.mjs';
import {CLEAN_CUTOVER_CONFIRM,pinGreenfieldCandidateAcceptance} from './greenfield-release-request.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,positive=/^[1-9][0-9]{0,15}$/;
const noAuthority={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const validId=v=>typeof v==='string'&&positive.test(v)&&Number.isSafeInteger(Number(v));
const validUuid=v=>typeof v==='string'&&uuid.test(v);
const requiredProofs=Object.freeze([
 'trusted-current-provider-inventory-and-candidate-binding',
 'exact-team-build-staging-serving-and-evaluator-authority',
 'candidate-specific-founder-center-staff-readiness-and-negative-acl',
 'q1-continuous-writer-closure-and-promotion-recovery',
 'separate-reopen-authority-and-exact-serving-readback',
 'post-reopen-authenticated-onboarding-negative-acl-and-integrity',
 'protected-mutation-operator'
]);
const cleanProofs=Object.freeze(requiredProofs.map(p=>p==='q1-continuous-writer-closure-and-promotion-recovery'?'founder-assured-operational-exclusivity-candidate-perimeter-shared-effects-and-safe-recovery':p));
export function buildGreenfieldReleaseManifest({context,artifacts}={}){
 const source=buildGreenfieldSourceManifest({context,artifacts}),f=context.fields,clean=f.CONFIRM===CLEAN_CUTOVER_CONFIRM;
 const ids=[f.TEAM_CI_RUN_ID,f.TEAM_BUILD_RUN_ID,f.TEAM_STAGING_CD_RUN_ID,f.EVALUATOR_AUTHORITY_RUN_ID,f.EVALUATOR_AUTHORITY_ISSUE_NUMBER,f.EVALUATOR_CI_RUN_ID];
 check(ids.every(validId)&&new Set([f.SOURCE_RUN_ID,f.REVIEW_RUN_ID,...ids.slice(0,4),f.EVALUATOR_CI_RUN_ID]).size===7,'DEPENDENCY_RUN_IDENTITY_INVALID');
 const versions=[f.TEAM_PREDECESSOR_VERSION,f.TEAM_PREDECESSOR_DEPLOYMENT,f.TEAM_STAGING_VERSION,f.TEAM_STAGING_DEPLOYMENT,f.EVALUATOR_VERSION,f.EVALUATOR_DEPLOYMENT];
 check(versions.every(validUuid)&&new Set([...versions,f.PREDECESSOR_VERSION,f.PREDECESSOR_DEPLOYMENT]).size===8,'DEPENDENCY_DEPLOYMENT_IDENTITY_INVALID');
 return {kind:'PINO_GREENFIELD_RELEASE_MANIFEST_V1',mode:clean?'GREENFIELD_CLEAN_CUTOVER':'FULL_GREENFIELD',status:'IMMUTABLE_RELEASE_PLAN_REVIEW_ONLY',
   sourceManifest:source,sourceManifestSha256:hash(Buffer.from(JSON.stringify(source),'utf8')),
   dependencies:{team:{sha:f.TEAM_SHA,ciRunId:f.TEAM_CI_RUN_ID,buildRunId:f.TEAM_BUILD_RUN_ID,stagingCdRunId:f.TEAM_STAGING_CD_RUN_ID,stagingVersion:f.TEAM_STAGING_VERSION,stagingDeployment:f.TEAM_STAGING_DEPLOYMENT,predecessorVersion:f.TEAM_PREDECESSOR_VERSION,predecessorDeployment:f.TEAM_PREDECESSOR_DEPLOYMENT},evaluator:{sha:f.EVALUATOR_SHA,ciRunId:f.EVALUATOR_CI_RUN_ID,authorityRunId:f.EVALUATOR_AUTHORITY_RUN_ID,authorityIssueNumber:f.EVALUATOR_AUTHORITY_ISSUE_NUMBER,version:f.EVALUATOR_VERSION,deployment:f.EVALUATOR_DEPLOYMENT}},
   ...(clean?{candidateAcceptance:pinGreenfieldCandidateAcceptance(f)}:{}),
   cutover:{mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',retainAllR2:true,retainOldDb:true,noLegacyIdentityTransfer:true,...(clean?{writerPolicy:'OPERATIONAL_EXCLUSIVITY',operationalExclusivityRequired:true,operationalExclusivityAssurance:'FOUNDER',candidatePerimeterRequired:true,sharedEffectSafetyRequired:true,exclusiveCutoverRequired:true,retainPredecessor:true,rollbackRequiresProvenNoOperationalWrites:true,afterOperationalWrites:'HOLD_AND_RECOVER_FORWARD'}:{writerPolicy:'Q1',promoteOnlyWhileFenced:true}),reopenRequiresSeparateAuthority:true,initialCenter:{key:'can-tho',timeZone:'Asia/Ho_Chi_Minh',phase:clean?'ISOLATED_CANDIDATE_BOOTSTRAP_BEFORE_PUBLIC_REOPEN':'AFTER_AUTHORIZED_REOPEN'},postflightRequired:true},
   requiredProofs:[...(clean?cleanProofs:requiredProofs)],...noAuthority};
}
export function reviewGreenfieldReleaseManifest({context,artifacts,manifestBytes}={}){
 try{
  const expected=buildGreenfieldReleaseManifest({context,artifacts}),bytes=Buffer.from(JSON.stringify(expected),'utf8');
  if(manifestBytes!==undefined)check(Buffer.isBuffer(manifestBytes)&&manifestBytes.length<=65536&&manifestBytes.equals(bytes),'RELEASE_MANIFEST_BYTES_DRIFT');
  const manifestSha256=hash(bytes);
  check(typeof context.fields.RELEASE_MANIFEST_SHA256==='string'&&digest.test(context.fields.RELEASE_MANIFEST_SHA256)&&context.fields.RELEASE_MANIFEST_SHA256===manifestSha256,'RELEASE_MANIFEST_DIGEST_DRIFT');
  return {status:'REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY',manifestSha256,manifest:expected,...noAuthority};
 }catch(e){return {status:'HOLD',reason:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'RELEASE_MANIFEST_REVIEW_FAILED',...noAuthority};}
}
