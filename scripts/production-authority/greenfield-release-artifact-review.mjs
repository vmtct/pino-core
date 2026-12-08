// PAP-1017: independently re-read the hosted consumer artifact, not a caller's PASS.
// These checks are read-only. They do not authorize provider access or mutation.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {reviewGreenfieldHostedZip} from './greenfield-hosted-artifact-review.mjs';

const repo='vmtct/pino-core',repoId=1332939115;
const workflow='.github/workflows/core-greenfield-artifact-review.yml',file='core-greenfield-artifact-review.yml';
const sha=/^[a-f0-9]{40}$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const positive=x=>Number.isSafeInteger(x)&&x>0;
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const authority={apiProvenanceAttested:false,providerEvidenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const member='greenfield-artifact-review.json';
const max=128*1024;
const failure=e=>({kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'HOLD',reason:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'ARTIFACT_REVIEW_FAILED',...authority});

function readFixedReviewZip(archive,expectedMembers){
 let dir;
 try{
  check(Buffer.isBuffer(archive)&&archive.length>=22&&archive.length<=max&&archive.readUInt32LE(0)===0x04034b50,'REVIEW_ZIP_INVALID');
  const win=process.platform==='win32',systemRoot=process.env.SystemRoot??process.env.SYSTEMROOT;
  check(win?typeof systemRoot==='string'&&/^C:\\Windows$/i.test(systemRoot)&&existsSync('C:\\Windows\\System32\\tar.exe'):process.platform==='linux'&&existsSync('/usr/bin/unzip'),'ZIP_READER_UNSUPPORTED');
  dir=mkdtempSync(join(tmpdir(),'pino-greenfield-review-'));
  const zip=join(dir,'review.zip');writeFileSync(zip,archive,{flag:'wx',mode:0o600});
  const env=win?{SystemRoot:systemRoot,WINDIR:systemRoot}:{LANG:'C',LC_ALL:'C'};
  const run=(args,maxBuffer)=>win
   ?execFileSync('C:\\Windows\\System32\\tar.exe',args,{cwd:dir,env,stdio:['ignore','pipe','pipe'],maxBuffer,timeout:15000,windowsHide:true})
   :execFileSync('/usr/bin/unzip',args,{cwd:dir,env,stdio:['ignore','pipe','pipe'],maxBuffer,timeout:15000});
  const list=run(win?['-tf',zip]:['-Z1',zip],4096).toString('utf8').split(/\r?\n/);
  if(list.at(-1)==='')list.pop();
  check(equal([...list].sort(),[...expectedMembers].sort()),'REVIEW_MEMBER_SET_INVALID');
  const members=new Map();let total=0;
  for(const name of expectedMembers){
   const bytes=run(win?['-xOf',zip,'--',name]:['-p',zip,name],max);
   total+=bytes.length;check(bytes.length>0&&total<=max,'REVIEW_MEMBER_INVALID');members.set(name,bytes);
  }
  check(readFileSync(zip).equals(archive),'REVIEW_ARCHIVE_DRIFT');
  return members;
 }finally{if(dir)rmSync(dir,{recursive:true,force:true});}
}

export function readGreenfieldSingleReviewZip(archive,receiptMember=member){
 check([member,'greenfield-protected-admission-review.json','greenfield-hosted-journal-perimeter.json','greenfield-clean-target.json'].includes(receiptMember),'REVIEW_MEMBER_INVALID');
 return readFixedReviewZip(archive,[receiptMember]).get(receiptMember);
}
export function readGreenfieldRehearsalReviewZip(archive){
 return readFixedReviewZip(archive,['greenfield-protected-candidate-rehearsal.json','candidate-rehearsal-bundles/manifest.json']);
}

export function readGreenfieldHeldCutoverZip(archive,runId){
 check(positive(runId),'CUTOVER_RECEIPT_RUN_INVALID');
 return readFixedReviewZip(archive,['greenfield-protected-cutover.json',...['preflight','upload-arm','upload','promotion'].map(stage=>'greenfield-cutover-'+runId+'-'+stage+'.json')]);
}

export function readGreenfieldFailedCutoverZip(archive,runId){
 check(positive(runId),'CUTOVER_RECEIPT_RUN_INVALID');
 return readFixedReviewZip(archive,['greenfield-protected-cutover.json',...['preflight','upload-arm','upload'].map(stage=>'greenfield-cutover-'+runId+'-'+stage+'.json')]);
}

export function readGreenfieldInterruptedReopenZip(archive,runId){
 return readFixedReviewZip(archive,['preflight','upload-arm','upload'].map(stage=>'greenfield-reopen-'+runId+'-'+stage+'.json'));
}
export function readGreenfieldRecoveredCutoverZip(archive,runId){
 check(positive(runId),'CUTOVER_RECEIPT_RUN_INVALID');
 return readFixedReviewZip(archive,['greenfield-protected-recovery.json',...['preflight','upload','promotion'].map(stage=>'greenfield-recovery-'+runId+'-'+stage+'.json')]);
}

/** Validate immutable metadata and exact independently recomputed receipt.
 * An injected API or synthetic archive is not proof of protected provenance.
 */
export function reviewGreenfieldConsumerArtifact({sourceSha,runId,artifactId,sourceReview,api,archive,now=Date.now()}={}){
 try{
  check(typeof sourceSha==='string'&&sha.test(sourceSha)&&positive(runId)&&positive(artifactId)&&typeof api==='function'&&Number.isFinite(now),'INPUT_INVALID');
  check(sourceReview?.sourceSha===sourceSha&&sourceReview.status==='REVIEW_HOSTED_ARTIFACT_ONLY'&&sourceReview.archiveExtractionVerified===true&&sourceReview.evidence&&Object.keys(authority).every(k=>sourceReview[k]===false),'SOURCE_REVIEW_INVALID');
  check(Buffer.isBuffer(archive)&&archive.length>0&&archive.length<=max,'REVIEW_ARCHIVE_SIZE');
  const w=api('actions/workflows/'+file),r=api('actions/runs/'+runId);
  check(w?.path===workflow&&w.state==='active'&&positive(w.id),'REVIEW_WORKFLOW_INVALID');
  check(r?.id===runId&&r.workflow_id===w.id&&r.path===workflow&&r.head_sha===sourceSha&&r.head_branch==='main'&&r.event==='workflow_dispatch'&&r.repository?.id===repoId&&r.repository?.full_name===repo&&r.head_repository?.id===repoId&&r.head_repository?.full_name===repo&&r.actor?.login==='vmtct'&&r.status==='completed'&&r.conclusion==='success'&&positive(r.run_attempt),'REVIEW_RUN_INVALID');
  const runs=api('actions/workflows/'+file+'/runs?head_sha='+sourceSha+'&branch=main&per_page=100');
  check(Array.isArray(runs?.workflow_runs)&&runs.total_count===runs.workflow_runs.length&&runs.total_count>0&&runs.total_count<=100&&runs.workflow_runs.every(x=>positive(x.id)&&x.head_sha===sourceSha&&x.head_branch==='main'&&x.workflow_id===w.id)&&new Set(runs.workflow_runs.map(x=>x.id)).size===runs.total_count,'REVIEW_RUN_LIST_INVALID');
  const latest=[...runs.workflow_runs].sort((a,b)=>b.id-a.id)[0];
  check(latest.id===runId&&latest.run_attempt===r.run_attempt&&latest.status==='completed'&&latest.conclusion==='success','REVIEW_LATEST_RUN_DRIFT');
  const jobs=api('actions/runs/'+runId+'/attempts/'+r.run_attempt+'/jobs?per_page=100'),j=jobs?.jobs?.[0];
  check(jobs?.total_count===1&&jobs.jobs?.length===1&&j?.name==='artifact-review'&&j.run_id===runId&&j.run_attempt===r.run_attempt&&j.head_sha===sourceSha&&j.status==='completed'&&j.conclusion==='success'&&Array.isArray(j.steps)&&j.steps.some(s=>s.name==='Review exact hosted archive')&&j.steps.some(s=>s.name==='Run actions/upload-artifact@v4')&&j.steps.every(s=>s.status==='completed'&&s.conclusion==='success'),'REVIEW_JOB_INVALID');
  const list=api('actions/runs/'+runId+'/artifacts?per_page=100'),a=api('actions/artifacts/'+artifactId);
  check(list?.total_count===1&&list.artifacts?.length===1&&list.artifacts[0].id===artifactId,'REVIEW_ARTIFACT_SET_INVALID');
  const created=Date.parse(a?.created_at),expires=Date.parse(a?.expires_at),start=Date.parse(r.created_at),end=Date.parse(r.updated_at);
  check([created,expires,start,end].every(Number.isFinite)&&start<=created&&created<=end&&end<=now&&now<expires,'REVIEW_ARTIFACT_TIME_INVALID');
  check(a.id===artifactId&&a.name==='greenfield-artifact-review-'+runId+'-'+r.run_attempt&&a.expired===false&&a.size_in_bytes===archive.length&&a.digest==='sha256:'+hash(archive)&&a.workflow_run?.id===runId&&a.workflow_run?.repository_id===repoId&&a.workflow_run?.head_repository_id===repoId&&a.workflow_run?.head_sha===sourceSha&&a.workflow_run?.head_branch==='main','REVIEW_ARTIFACT_INVALID');
  check(['id','name','size_in_bytes','digest','expired','created_at','expires_at'].every(k=>list.artifacts[0][k]===a[k])&&equal(list.artifacts[0].workflow_run,a.workflow_run),'REVIEW_ARTIFACT_METADATA_DRIFT');
  const receipt=JSON.parse(readGreenfieldSingleReviewZip(archive).toString('utf8'));
  const {evidenceHash,...payload}=receipt;
  const expected={...sourceReview,producer:{kind:'HOSTED_ARTIFACT_REVIEW_OBSERVATION',runId:String(runId),attempt:String(r.run_attempt),workflowRef:repo+'/'+workflow+'@refs/heads/main'}};
  check(evidenceHash===hash(JSON.stringify(payload))&&equal(payload,expected),'CONSUMER_RECEIPT_DRIFT');
  check(api('git/ref/heads/main')?.object?.sha===sourceSha,'LATE_MAIN_DRIFT');
  return {kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'REVIEW_CONSUMER_ARTIFACT_ONLY',sourceSha,sourceEvidence:sourceReview.evidence,reviewRunId:runId,reviewAttempt:r.run_attempt,reviewArtifactId:artifactId,reviewArchiveDigest:a.digest,reviewReceiptHash:evidenceHash,...authority};
 }catch(e){return failure(e);}
}

/** Recompute the producer review from archive bytes; independently fetch the
 * consumer archive. The future protected caller still must validate actual
 * execution context, provider evidence, manifest and every runtime gate.
 */
export function reviewGreenfieldReleaseArtifacts({context,api,git,fetchArchive,now=Date.now()}={}){
 try{
  check(context?.status==='REQUEST_CONTEXT_REVIEW_ONLY'&&context.releaseAuthorized===false&&context.deployable===false&&typeof api==='function'&&typeof git==='function'&&typeof fetchArchive==='function','REQUEST_CONTEXT_INVALID');
  const f=context.fields??{},sourceSha=f.CORE_SHA,sourceRunId=Number(f.SOURCE_RUN_ID),sourceArtifactId=Number(f.SOURCE_ARTIFACT_ID),runId=Number(f.REVIEW_RUN_ID),artifactId=Number(f.REVIEW_ARTIFACT_ID);
  check(typeof sourceSha==='string'&&sha.test(sourceSha)&&[sourceRunId,sourceArtifactId,runId,artifactId].every(positive)&&sourceRunId!==runId&&sourceArtifactId!==artifactId,'REQUEST_ARTIFACT_IDS_INVALID');
  const sourceReview=reviewGreenfieldHostedZip({sourceSha,runId:sourceRunId,artifactId:sourceArtifactId,api,git,archive:fetchArchive(sourceArtifactId),now});
  check(sourceReview.status==='REVIEW_HOSTED_ARTIFACT_ONLY'&&sourceReview.archiveExtractionVerified===true,'PRODUCER_ARCHIVE_REVIEW_HOLD');
  return reviewGreenfieldConsumerArtifact({sourceSha,runId,artifactId,sourceReview,api,archive:fetchArchive(artifactId),now});
 }catch(e){return failure(e);}
}
