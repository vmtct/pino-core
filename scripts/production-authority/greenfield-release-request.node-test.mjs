import test from 'node:test';
import assert from 'node:assert/strict';
import {GREENFIELD_BOOTSTRAP_CONFIRM,GREENFIELD_BOOTSTRAP_TITLE,parseGreenfieldBootstrapRequest,reviewGreenfieldBootstrapRequestContext,CLEAN_CUTOVER_CONFIRM,GREENFIELD_RELEASE_TITLE as title,GREENFIELD_RELEASE_WORKFLOW as workflow,parseGreenfieldReleaseRequest,reviewGreenfieldReleaseRequestContext as review} from './greenfield-release-request.mjs';
const core='a'.repeat(40),team='b'.repeat(40),evaluator='c'.repeat(40);
const fields={
 CONFIRM:'RELEASE_FULL_GREENFIELD_OPTION_A',CANDIDATE_DB:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',
 OLD_DB:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',MEDIA:'pino-media',
 MEMBER_MEDIA:'pino-member-media-cutover-pap1017',STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017',
 RETAIN_ALL_R2:'YES',LEGACY_IDENTITY_TRANSFER:'NO',
 CORE_SHA:core,TEAM_SHA:team,EVALUATOR_SHA:evaluator,
 PREDECESSOR_VERSION:'11111111-1111-1111-1111-111111111111',PREDECESSOR_DEPLOYMENT:'22222222-2222-2222-2222-222222222222',
 SOURCE_RUN_ID:'100',SOURCE_ARTIFACT_ID:'101',REVIEW_RUN_ID:'102',REVIEW_ARTIFACT_ID:'103',
 TEAM_CI_RUN_ID:'201',TEAM_BUILD_RUN_ID:'202',TEAM_STAGING_CD_RUN_ID:'203',EVALUATOR_AUTHORITY_RUN_ID:'204',EVALUATOR_AUTHORITY_ISSUE_NUMBER:'205',EVALUATOR_CI_RUN_ID:'206',TEAM_PREDECESSOR_VERSION:'31111111-1111-4111-8111-111111111111',TEAM_PREDECESSOR_DEPLOYMENT:'41111111-1111-4111-8111-111111111111',TEAM_STAGING_VERSION:'51111111-1111-4111-8111-111111111111',TEAM_STAGING_DEPLOYMENT:'61111111-1111-4111-8111-111111111111',EVALUATOR_VERSION:'71111111-1111-4111-8111-111111111111',EVALUATOR_DEPLOYMENT:'81111111-1111-4111-8111-111111111111',RELEASE_MANIFEST_SHA256:'d'.repeat(64),
};
const body=(f=fields)=>Object.entries(f).map(([k,v])=>k+': '+v).join('\n');
const fixture=()=>{const repo={id:1332939115,full_name:'vmtct/pino-core'},issue={id:11,number:12,title,state:'open',user:{login:'vmtct',id:56582243},body:body()};return {repository:repo,event:{action:'opened',sender:{login:'vmtct',id:56582243},repository:{...repo},issue:structuredClone(issue)},issue,env:{GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo.full_name,GITHUB_ACTOR:'vmtct',GITHUB_EVENT_NAME:'issues',GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:repo.full_name+'/'+workflow+'@refs/heads/main',GITHUB_WORKFLOW_SHA:core,GITHUB_SHA:core,GITHUB_RUN_ID:'500',GITHUB_RUN_ATTEMPT:'1'},checkoutSha:core,currentMain:core,clean:true};};
const bootstrapFields={
 CONFIRM:GREENFIELD_BOOTSTRAP_CONFIRM,OPERATIONAL_EXCLUSIVITY_ASSURANCE:'FOUNDER',
 CANDIDATE_DB:fields.CANDIDATE_DB,OLD_DB:fields.OLD_DB,MEDIA:fields.MEDIA,
 MEMBER_MEDIA:fields.MEMBER_MEDIA,STAFF_DOCUMENTS:fields.STAFF_DOCUMENTS,
 RETAIN_ALL_R2:'YES',LEGACY_IDENTITY_TRANSFER:'NO',
 CORE_SHA:core,PREDECESSOR_VERSION:fields.PREDECESSOR_VERSION,PREDECESSOR_DEPLOYMENT:fields.PREDECESSOR_DEPLOYMENT,
 SOURCE_RUN_ID:'100',SOURCE_ARTIFACT_ID:'101',REVIEW_RUN_ID:'102',REVIEW_ARTIFACT_ID:'103',
 WINDOW_ID:'33333333-3333-4333-8333-333333333333',BOOTSTRAP_PLAN_SHA256:'e'.repeat(64),RECOVERY_EVIDENCE_SHA256:'f'.repeat(64),RECOVERY_POINT_TIMESTAMP:'2026-12-06T04:00:00.000Z',
};
const bootstrapFixture=()=>{
 const f=fixture();
 f.issue.title=GREENFIELD_BOOTSTRAP_TITLE;
 f.issue.body=body(bootstrapFields);
 f.event.issue=structuredClone(f.issue);
 return f;
};
const assertNoAuthority=r=>{for(const key of ['releaseAuthorized','deployable','providerEvidenceVerified','rollbackAuthorized','reopenAuthorized','deleteAuthorized'])assert.equal(r[key],false,key);};
test('PAP-1017 bootstrap review binds the exact Founder request without granting authority',()=>{
 const f=bootstrapFixture(),r=reviewGreenfieldBootstrapRequestContext(f);
 assert.equal(r.status,'REQUEST_CONTEXT_REVIEW_ONLY');
 assert.deepEqual(r.fields,bootstrapFields);
 assert.equal(r.bootstrapAuthorized,false);
 assertNoAuthority(r);
 assert.equal(review(f).status,'HOLD');
 assert.equal(reviewGreenfieldBootstrapRequestContext(fixture()).status,'HOLD');
});

test('PAP-1017 bootstrap refuses a release manifest, missing recovery evidence or drifted approval',()=>{
 const {RECOVERY_EVIDENCE_SHA256:_recovery,...missingRecovery}=bootstrapFields;
 for (const fields of [missingRecovery,{...bootstrapFields,RELEASE_MANIFEST_SHA256:'d'.repeat(64)},
  {...bootstrapFields,CANDIDATE_DB:bootstrapFields.OLD_DB},{...bootstrapFields,OPERATIONAL_EXCLUSIVITY_ASSURANCE:'OPERATOR'}]){
  assert.throws(()=>parseGreenfieldBootstrapRequest(GREENFIELD_BOOTSTRAP_TITLE,body(fields)));
 }
 for(const drift of [f=>{f.issue.body=body({...bootstrapFields,BOOTSTRAP_PLAN_SHA256:'0'.repeat(64)});},
  f=>{f.issue.user.id=1;},f=>{f.env.GITHUB_RUN_ATTEMPT='2';},f=>{f.currentMain=team;}]){
  const f=bootstrapFixture();
  drift(f);
  const r=reviewGreenfieldBootstrapRequestContext(f);
  assert.equal(r.status,'HOLD');
  assert.equal(r.bootstrapAuthorized,false);
  assertNoAuthority(r);
 }
});

test('PAP-1017 exact Option A request shape and context review never confer release authority',()=>{const p=parseGreenfieldReleaseRequest(title,body());assert.equal(p.status,'REQUEST_SHAPE_ONLY');assertNoAuthority(p);assert.deepEqual(p.fields,fields);const r=review(fixture());assert.equal(r.status,'REQUEST_CONTEXT_REVIEW_ONLY');assertNoAuthority(r);assert.equal(r.bodySha256,p.bodySha256);assert.equal(r.authorizationBodySha256,p.bodySha256);});
test('PAP-1017 accepts canonical CRLF transport but not ambiguous or unknown fields',()=>{assert.equal(parseGreenfieldReleaseRequest(title,body().replace(/\n/g,'\r\n')+'\r\n').bodySha256,parseGreenfieldReleaseRequest(title,body()).bodySha256);for(const b of [body()+'\nPASS: YES',body()+'\nCORE_SHA: '+core,body().replace('MEDIA: pino-media','MEDIA:  pino-media'),body().replace('RETAIN_ALL_R2: YES','RETAIN_ALL_R2: NO'),body().replace('LEGACY_IDENTITY_TRANSFER: NO','LEGACY_IDENTITY_TRANSFER: YES'),body().replace(fields.CANDIDATE_DB,fields.OLD_DB),body().replace(fields.MEMBER_MEDIA,fields.STAFF_DOCUMENTS),body().replace('SOURCE_RUN_ID: 100','SOURCE_RUN_ID: 102')])assert.throws(()=>parseGreenfieldReleaseRequest(title,b));assert.throws(()=>parseGreenfieldReleaseRequest('[GPT] Core production release',body()));});
for(const [name,mutate] of [
 ['non-Founder',f=>{f.event.sender.login='other'}],
 ['Founder ID mismatch',f=>{f.event.sender.id=1;}],
 ['live author ID mismatch',f=>{f.issue.user.id=1;}],
 ['edited trailing newline',f=>{f.issue.body+='\n';}],
 ['edited CRLF',f=>{f.issue.body=f.issue.body.replace(/\n/g,'\r\n');}],
 ['live author drift',f=>{f.issue.user.login='other'}],
 ['edited body',f=>{f.issue.body=body({...fields,TEAM_SHA:'e'.repeat(40)})}],
 ['closed issue',f=>{f.issue.state='closed'}],
 ['issue id drift',f=>{f.issue.id++}],
 ['other repository',f=>{f.repository.id++}],
 ['retry attempt',f=>{f.env.GITHUB_RUN_ATTEMPT='2'}],
 ['old release workflow',f=>{f.env.GITHUB_WORKFLOW_REF='vmtct/pino-core/.github/workflows/core-production-release.yml@refs/heads/main'}],
 ['manual dispatch',f=>{f.env.GITHUB_EVENT_NAME='workflow_dispatch'}],
 ['different workflow source',f=>{f.env.GITHUB_WORKFLOW_SHA=team}],
 ['stale main',f=>{f.currentMain=team}],
 ['dirty source',f=>{f.clean=false}],
 ['wrong checkout',f=>{f.checkoutSha=team}],
]){
 test('PAP-1017 request context HOLD: '+name,()=>{const f=fixture();mutate(f);const r=review(f);assert.equal(r.status,'HOLD');assertNoAuthority(r);});
}

test('clean cutover is an explicit distinct confirmation, never implicit authority',()=>{const clean={...fields,CONFIRM:CLEAN_CUTOVER_CONFIRM,CANDIDATE_REHEARSAL_ISSUE_NUMBER:'25',CANDIDATE_REHEARSAL_RUN_ID:'28',CANDIDATE_REHEARSAL_ARTIFACT_ID:'29',CANDIDATE_REHEARSAL_ARCHIVE_SHA256:'d'.repeat(64),CANDIDATE_REHEARSAL_PLAN_SHA256:'d'.repeat(64),TARGET_SNAPSHOT_RUN_ID:'30',TARGET_SNAPSHOT_ARTIFACT_ID:'31',TARGET_SNAPSHOT_ARCHIVE_SHA256:'d'.repeat(64)};const p=parseGreenfieldReleaseRequest(title,body(clean));assert.deepEqual(p.fields,clean);assertNoAuthority(p);assert.notEqual(p.bodySha256,parseGreenfieldReleaseRequest(title,body()).bodySha256);const f=fixture();f.issue.body=body(clean);f.event.issue.body=f.issue.body;const r=review(f);assert.equal(r.status,'REQUEST_CONTEXT_REVIEW_ONLY');assertNoAuthority(r);assert.throws(()=>parseGreenfieldReleaseRequest(title,body({...clean,CONFIRM:'CLEAN'})));assert.throws(()=>parseGreenfieldReleaseRequest(title,body({...fields,CONFIRM:CLEAN_CUTOVER_CONFIRM})));assert.throws(()=>parseGreenfieldReleaseRequest(title,body({...clean,TARGET_SNAPSHOT_RUN_ID:clean.CANDIDATE_REHEARSAL_RUN_ID})));assert.throws(()=>parseGreenfieldReleaseRequest(title,body({...clean,CONFIRM:fields.CONFIRM})));assert.throws(()=>parseGreenfieldReleaseRequest(title,body({...clean,LEGACY_IDENTITY_TRANSFER:'YES'})));});
