// PAP-1017: independently verify the hosted journal metadata receipt.
// Review-only: injected transports and historical observations do not attest
// current provider authority, durability, runtime binding or writer closure.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readGreenfieldSingleReviewZip} from './greenfield-release-artifact-review.mjs';
const repo='vmtct/pino-core',repoId=1332939115,actorId=56582243;
const file='core-greenfield-journal-perimeter.yml',workflow='.github/workflows/'+file;
const account='952c3c8a236f8e4cbcf6ee10b86ad70c',member='greenfield-hosted-journal-perimeter.json';
const sha=/^[a-f0-9]{40}$/,hex=/^[a-f0-9]{64}$/;
const positive=x=>Number.isSafeInteger(x)&&x>0;
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const flags={releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,providerEvidenceVerified:false,hostedDurabilityVerified:false,runtimeAdmitted:false,writerClosureVerified:false};
const producerFlags={...flags,providerMutationAuthorized:false};
const noAuthority={...producerFlags,apiProvenanceAttested:false,livePolicyVerified:false};
const hold=reason=>({kind:'PINO_GREENFIELD_JOURNAL_PERIMETER_ARTIFACT_REVIEW_V1',status:'HOLD',reason,...noAuthority});
const exactKeys=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&equal(Object.keys(o).sort(),[...keys].sort());
const allFalse=(o,f)=>Object.keys(f).every(k=>o?.[k]===false);
function unseal(receipt){
 const {evidenceHash,...body}=receipt;
 need(typeof evidenceHash==='string'&&hex.test(evidenceHash)&&hash(JSON.stringify(body))===evidenceHash,'JOURNAL_RECEIPT_HASH_DRIFT');
 return body;
}
const requiredSteps=['Run actions/checkout@v4','Run actions/setup-node@v4','Verify exact source before credential use','Collect projected journal perimeter metadata','Verify exact source after observation','Run actions/upload-artifact@v4'];
export function reviewGreenfieldJournalPerimeterArtifact({sourceSha,runId,artifactId,api,archive,now=Date.now()}={}){
 try{
  need(typeof sourceSha==='string'&&sha.test(sourceSha)&&positive(runId)&&positive(artifactId)&&typeof api==='function'&&Number.isFinite(now)&&Buffer.isBuffer(archive)&&archive.length>=22&&archive.length<=128*1024,'JOURNAL_ARTIFACT_INPUT_INVALID');
  need(api('git/ref/heads/main')?.object?.sha===sourceSha,'JOURNAL_MAIN_DRIFT');
  const w=api('actions/workflows/'+file),r=api('actions/runs/'+runId);
  need(w?.path===workflow&&w.state==='active'&&positive(w.id),'JOURNAL_WORKFLOW_DRIFT');
  need(r?.id===runId&&r.workflow_id===w.id&&r.path===workflow&&r.head_sha===sourceSha&&r.head_branch==='main'&&r.event==='workflow_dispatch'&&r.repository?.id===repoId&&r.repository.full_name===repo&&r.head_repository?.id===repoId&&r.head_repository.full_name===repo&&r.actor?.login==='vmtct'&&r.actor.id===actorId&&r.run_attempt===1&&r.status==='completed'&&r.conclusion==='success','JOURNAL_RUN_DRIFT');
  const query='actions/workflows/'+file+'/runs?head_sha='+sourceSha+'&branch=main&per_page=100';
  const runs=api(query),rs=runs?.workflow_runs;
  need(Array.isArray(rs)&&runs.total_count===rs.length&&rs.length>0&&rs.length<=100&&new Set(rs.map(x=>x.id)).size===rs.length&&rs.every(x=>positive(x.id)&&x.head_sha===sourceSha&&x.head_branch==='main'&&x.workflow_id===w.id),'JOURNAL_RUN_LIST_INCOMPLETE');
  const latest=[...rs].sort((a,b)=>b.id-a.id)[0];
  need(latest.id===runId&&latest.run_attempt===1&&latest.event==='workflow_dispatch'&&latest.status==='completed'&&latest.conclusion==='success','JOURNAL_LATEST_RUN_DRIFT');
  const jobs=api('actions/runs/'+runId+'/attempts/1/jobs?per_page=100'),j=jobs?.jobs?.[0];
  need(jobs?.total_count===1&&jobs.jobs?.length===1&&j?.name==='perimeter'&&j.run_id===runId&&j.run_attempt===1&&j.head_sha===sourceSha&&j.status==='completed'&&j.conclusion==='success'&&Array.isArray(j.steps)&&new Set(j.steps.map(s=>s.name)).size===j.steps.length&&requiredSteps.every(name=>j.steps.some(s=>s.name===name))&&j.steps.every(s=>s.status==='completed'&&s.conclusion==='success'),'JOURNAL_JOB_DRIFT');
  const list=api('actions/runs/'+runId+'/artifacts?per_page=100'),a=api('actions/artifacts/'+artifactId);
  need(list?.total_count===1&&list.artifacts?.length===1&&list.artifacts[0].id===artifactId,'JOURNAL_ARTIFACT_SET_DRIFT');
  const start=Date.parse(r.created_at),end=Date.parse(r.updated_at),created=Date.parse(a?.created_at),expires=Date.parse(a?.expires_at);
  need([start,end,created,expires].every(Number.isFinite)&&start<=created&&created<=end&&end<=now&&now<expires,'JOURNAL_ARTIFACT_TIME_DRIFT');
  need(a.id===artifactId&&a.name==='greenfield-hosted-journal-perimeter-'+runId+'-1'&&a.expired===false&&a.size_in_bytes===archive.length&&a.digest==='sha256:'+hash(archive)&&a.workflow_run?.id===runId&&a.workflow_run.repository_id===repoId&&a.workflow_run.head_repository_id===repoId&&a.workflow_run.head_sha===sourceSha&&a.workflow_run.head_branch==='main','JOURNAL_ARTIFACT_IDENTITY_DRIFT');
  need(['id','name','size_in_bytes','digest','expired','created_at','expires_at'].every(k=>list.artifacts[0][k]===a[k])&&equal(list.artifacts[0].workflow_run,a.workflow_run),'JOURNAL_ARTIFACT_METADATA_DRIFT');
  const bytes=readGreenfieldSingleReviewZip(archive,member),receipt=JSON.parse(bytes.toString('utf8'));
  need(bytes.equals(Buffer.from(JSON.stringify(receipt)+'\n','utf8')),'JOURNAL_RECEIPT_ENCODING_DRIFT');
  const b=unseal(receipt);
  need(exactKeys(b,['kind','status','context','observation',...Object.keys(producerFlags)])&&b.kind==='PINO_GREENFIELD_HOSTED_JOURNAL_PERIMETER_V1'&&b.status==='REVIEW_HOSTED_JOURNAL_PERIMETER_ONLY'&&allFalse(b,producerFlags),'JOURNAL_PRODUCER_RECEIPT_DRIFT');
  need(equal(b.context,{repository:repo,workflowRef:repo+'/'+workflow+'@refs/heads/main',sourceSha,runId:String(runId),runAttempt:1,actorId:String(actorId),accountId:account,confirm:'REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY'}),'JOURNAL_RECEIPT_CONTEXT_DRIFT');
  const o=unseal(b.observation);
  need(exactKeys(o,['kind','status','reasons','accountId','expectedSourceSha','observedAt','name','bucketId','createdAt','jurisdiction','storageClass','managedPublic','customDomainCount','lifecycleSafe','lifecycleRuleCount','lockRuleCount','proposedPrefixLockObserved','policyDigest','lockPolicyApprovalVerified','bindingIdentityVerified','producerAuthenticated',...Object.keys(flags)]),'JOURNAL_OBSERVATION_SHAPE_DRIFT');
  need(o.kind==='PINO_GREENFIELD_JOURNAL_BUCKET_OBSERVATION_V1'&&o.status==='REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY'&&Array.isArray(o.reasons)&&o.reasons.length===0&&o.accountId===account&&o.expectedSourceSha===sourceSha&&o.name==='pino-q1-journal-pap1017'&&o.bucketId==='6bc282b12f3145238ce619d9bc35656d'&&o.createdAt==='2026-12-04T09:21:42.305Z'&&o.jurisdiction==='default'&&o.storageClass==='Standard'&&o.managedPublic===false&&o.customDomainCount===0&&o.lifecycleSafe===true&&[0,1].includes(o.lifecycleRuleCount)&&o.lockRuleCount===1&&o.proposedPrefixLockObserved===true&&typeof o.policyDigest==='string'&&hex.test(o.policyDigest)&&o.lockPolicyApprovalVerified===false&&o.bindingIdentityVerified===false&&o.producerAuthenticated===false&&allFalse(o,flags),'JOURNAL_OBSERVATION_DRIFT');
  const observed=Date.parse(o.observedAt);
  need(Number.isFinite(observed)&&new Date(observed).toISOString()===o.observedAt&&start<=observed&&observed<=created,'JOURNAL_OBSERVATION_TIME_DRIFT');
  // Re-read current main and latest-run list, rather than accepting stale PASS.
  need(equal(runs,api(query))&&api('git/ref/heads/main')?.object?.sha===sourceSha,'JOURNAL_LATE_CONTEXT_DRIFT');
  return {kind:'PINO_GREENFIELD_JOURNAL_PERIMETER_ARTIFACT_REVIEW_V1',status:'REVIEW_HOSTED_JOURNAL_PERIMETER_ARTIFACT_ONLY',sourceSha,runId,runAttempt:1,artifactId,archiveDigest:a.digest,receiptHash:receipt.evidenceHash,observationHash:b.observation.evidenceHash,policyDigest:o.policyDigest,observedAt:o.observedAt,archiveExtractionVerified:true,...noAuthority};
 }catch(e){return hold(typeof e?.message==='string'&&/^JOURNAL_[A-Z_]+$/.test(e.message)?e.message:'JOURNAL_ARTIFACT_REVIEW_FAILED');}
}
