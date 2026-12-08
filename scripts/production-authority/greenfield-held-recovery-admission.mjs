// PAP-1017 Production Preflight. Only a new protected Founder issue can
// request promotion of the exact non-serving version from a failed cutover.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {GREENFIELD_RELEASE_WORKFLOW} from './greenfield-release-request.mjs';
import {readFailedHeldCutover} from './greenfield-held-recovery-evidence.mjs';
import {collectGreenfieldSourceEvidence} from './greenfield-source-preflight.mjs';
import {readGreenfieldHostedUploadBytes} from './greenfield-hosted-artifact-review.mjs';

export const RECOVERY_TITLE='[GPT] Core greenfield production recover held candidate';
const repo='vmtct/pino-core',repoId=1332939115,founderId=56582243;
const sha=/^[a-f0-9]{40}$/,hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digits=/^[1-9][0-9]{0,15}$/;
const fields={CONFIRM:null,CONTROL_SHA:sha,CORE_SHA:sha,RELEASE_ISSUE_NUMBER:digits,RELEASE_RUN_ID:digits,
 RELEASE_MANIFEST_SHA256:hex,ADMISSION_ARTIFACT_ID:digits,CUTOVER_ARTIFACT_ID:digits,CUTOVER_ARCHIVE_SHA256:hex,HELD_VERSION:uuid};
const positive=v=>Number.isSafeInteger(v)&&v>0;
const actor=v=>v?.id===founderId&&v.login==='vmtct';
const repository=v=>v?.id===repoId&&v.full_name===repo;
const h=v=>createHash('sha256').update(v).digest('hex');
const check=(ok,reason)=>{if(!ok)throw new Error('CUTOVER_RECOVERY_'+reason);};
const paths=new Set([
 GREENFIELD_RELEASE_WORKFLOW,
 ...[
  'greenfield-cutover-upload-execution','greenfield-cutover-wrangler-driver','greenfield-held-promotion','greenfield-held-promotion-driver',
  'greenfield-held-recovery-admission','greenfield-held-recovery-evidence','greenfield-hosted-artifact-review',
  'greenfield-protected-admission-review','greenfield-protected-cutover-host','greenfield-protected-reopen-host','greenfield-protected-workflow',
  'greenfield-release-artifact-review','greenfield-reopen-admission','greenfield-open-recovery-evidence','greenfield-source-preflight',
 ].flatMap(name=>[name+'.mjs',name+'.node-test.mjs']).map(name=>'scripts/production-authority/'+name),
]);

export function parseHeldRecoveryRequest(title,body){
 check(title===RECOVERY_TITLE&&typeof body==='string'&&body.length<=4096,'REQUEST_TITLE_OR_BODY');
 const rows=body.replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n'),result=Object.create(null);
 check(rows.length===Object.keys(fields).length,'REQUEST_FIELD_SET');
 for(const row of rows){
  const match=/^([A-Z_0-9]+): ([\x21-\x7e]+)$/.exec(row);
  check(match&&Object.hasOwn(fields,match[1])&&!Object.hasOwn(result,match[1]),'REQUEST_FIELD_INVALID');
  const [,key,value]=match,pattern=fields[key];
  check(pattern?pattern.test(value)&&(pattern!==digits||positive(Number(value))):value==='PROMOTE_EXISTING_GREENFIELD_HOLD_ONLY','REQUEST_VALUE_INVALID');
  result[key]=value;
 }
 check(result.CONTROL_SHA!==result.CORE_SHA&&result.ADMISSION_ARTIFACT_ID!==result.CUTOVER_ARTIFACT_ID,'REQUEST_ID_ALIAS');
 return {...result};
}

// Check the real main tip independently. The distinct runtime source stays
// pinned to the original release and may only differ in delivery files.
export function verifyRecoveryControl({api,git,coreSha,controlSha}){
 check(sha.test(coreSha)&&sha.test(controlSha)&&controlSha!==coreSha&&api('git/ref/heads/main')?.object?.sha===controlSha&&
  git(['rev-parse','HEAD']).toString('utf8').trim()===controlSha&&git(['status','--porcelain']).length===0&&
  git(['merge-base',coreSha,controlSha]).toString('utf8').trim()===coreSha,'CONTROL_SOURCE_DRIFT');
 const changed=git(['diff','--no-renames','--name-only','-z',coreSha,controlSha]).toString('utf8').split('\0').filter(Boolean);
 check(changed.length>0&&changed.every(file=>paths.has(file)),'CONTROL_RUNTIME_DRIFT');
}

export function reviewHeldRecoveryContext({event,env,api,git}){
 check(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REPOSITORY_ID===String(repoId)&&
  env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID===String(founderId)&&env.GITHUB_REF==='refs/heads/main'&&
  env.GITHUB_WORKFLOW_REF===repo+'/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&
  ['admission','protected-recovery'].includes(env.GITHUB_JOB)&&digits.test(env.GITHUB_RUN_ID??'')&&positive(Number(env.GITHUB_RUN_ID)),
 'HOST_CONTEXT_REQUIRED');
 const expected=event?.issue,issueNumber=expected?.number,runId=Number(env.GITHUB_RUN_ID);
 check(event?.action==='opened'&&repository(event.repository)&&actor(event.sender)&&actor(expected?.user)&&
  positive(issueNumber)&&positive(expected.id)&&expected.state==='open'&&!expected.pull_request,'FOUNDER_EVENT_REQUIRED');
 const f=parseHeldRecoveryRequest(expected.title,expected.body);
 check(env.GITHUB_SHA===f.CONTROL_SHA&&env.GITHUB_WORKFLOW_SHA===f.CONTROL_SHA&&Number(f.RELEASE_ISSUE_NUMBER)!==issueNumber&&
  Number(f.RELEASE_RUN_ID)!==runId,'CONTROL_CONTEXT_DRIFT');
 verifyRecoveryControl({api,git,coreSha:f.CORE_SHA,controlSha:f.CONTROL_SHA});
 const issue=api('issues/'+issueNumber),workflow=api('actions/workflows/core-greenfield-production-release.yml'),run=api('actions/runs/'+runId);
 check(repository(api(''))&&issue?.id===expected.id&&issue.number===issueNumber&&actor(issue.user)&&issue.state==='open'&&!issue.pull_request&&
  issue.title===RECOVERY_TITLE&&issue.body===expected.body&&workflow?.path===GREENFIELD_RELEASE_WORKFLOW&&workflow.state==='active'&&
  positive(workflow.id)&&run?.id===runId&&run.workflow_id===workflow.id&&run.path===GREENFIELD_RELEASE_WORKFLOW&&run.run_attempt===1&&
  run.head_sha===f.CONTROL_SHA&&run.head_branch==='main'&&run.status==='in_progress'&&run.event==='issues'&&actor(run.actor)&&actor(run.triggering_actor)&&
  repository(run.repository)&&repository(run.head_repository)&&run.display_title==='Core greenfield production release #'+issueNumber+' @ '+f.CONTROL_SHA,
 'HOSTED_REQUEST_DRIFT');
 return {issueNumber,issueId:issue.id,runId,bodySha256:h(issue.body),fields:f};
}

export function collectHeldRecoverySource({event,env,api,git,fetchArchive,now=Date.now()}){
 const context=reviewHeldRecoveryContext({event,env,api,git}),f=context.fields;
 const original=readFailedHeldCutover({api,fetchArchive,now,runId:Number(f.RELEASE_RUN_ID),issueNumber:Number(f.RELEASE_ISSUE_NUMBER),
  admissionArtifactId:Number(f.ADMISSION_ARTIFACT_ID),cutoverArtifactId:Number(f.CUTOVER_ARTIFACT_ID),cutoverArchiveSha256:f.CUTOVER_ARCHIVE_SHA256});
 const {admission}=original,artifacts=admission.artifacts;
 check(admission.request.fields.CORE_SHA===f.CORE_SHA&&admission.manifest.manifestSha256===f.RELEASE_MANIFEST_SHA256,
  'APPROVED_ORIGINAL_DRIFT');
 const bytes=readGreenfieldHostedUploadBytes({context:admission.request,artifacts,api,git,archive:fetchArchive(artifacts.sourceEvidence.artifactId),
  now,currentMainSha:f.CONTROL_SHA});
 const attempt=original.uploadArm.attempt;
 check(h(bytes.configBytes)===attempt.configSha256&&h(bytes.bundleBytes)===attempt.bundleSha256&&
  h(bytes.sourceMapBytes)===attempt.sourceMapSha256,'ORIGINAL_UPLOAD_BYTES_DRIFT');
 const tree=git(['ls-tree','-r','--name-only',f.CORE_SHA,'--','migrations']).toString('utf8');
 const migrationTree=tree.split(/\r?\n/).filter(path=>/^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join('\n');
 check(equal(context,reviewHeldRecoveryContext({event,env,api,git})),'LATE_CONTEXT_DRIFT');
 const control=collectGreenfieldSourceEvidence({sourceSha:f.CONTROL_SHA,api,git});
 return {admission,context,...bytes,migrationTree,stagingSourceSha:f.CONTROL_SHA,stagingRunId:control.cd.runId,recovery:{original,versionId:f.HELD_VERSION}};
}
