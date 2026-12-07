// PAP-1017 Production Preflight: independently consume the exact protected
// candidate rehearsal before the release host may use its QA evidence.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {buildCandidateRehearsalRequest,issueTitle,workflowPath,repo,repoId,founderId} from './greenfield-candidate-rehearsal-admission.mjs';
import {pinGreenfieldCandidateAcceptance} from './greenfield-release-request.mjs';
import {readGreenfieldRehearsalReviewZip} from './greenfield-release-artifact-review.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=/^[a-f0-9]{64}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const check=(ok,reason)=>{if(!ok)throw Error('CANDIDATE_RELEASE_'+reason);};
const actor=a=>a?.login==='vmtct'&&a.id===founderId;
const repository=r=>r?.full_name===repo&&r.id===repoId;
const success=r=>r?.status==='completed'&&r.conclusion==='success';
const noAuthority=Object.freeze({releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false,providerEvidenceVerified:false});
const noRelease=r=>['releaseAuthorized','reopenAuthorized','rollbackAuthorized'].every(k=>r?.[k]===false);
const file='core-greenfield-protected-candidate-rehearsal.yml';
const receiptMember='greenfield-protected-candidate-rehearsal.json';
const manifestMember='candidate-rehearsal-bundles/manifest.json';
const rehearsalRunTitle=/^Protected candidate rehearsal #([1-9]\d*) @ ([a-f0-9]{40})$/;

function unrelatedSkippedRun(run,sourceSha,api){
 if(run.status!=='completed'||run.conclusion!=='skipped'||run.run_attempt!==1)return false;
 const match=rehearsalRunTitle.exec(run.display_title??'');
 const number=Number(match?.[1]);
 if(!positive(number)||match[2]!==sourceSha)return false;
 const issue=api('issues/'+number);
 if(issue?.number!==number||!positive(issue.id)||issue.pull_request||
  typeof issue.title!=='string'||!issue.title||issue.title===issueTitle)return false;
 const jobs=api('actions/runs/'+run.id+'/attempts/1/jobs?per_page=100');
 const job=jobs?.jobs?.[0];
 return jobs?.total_count===1&&jobs.jobs?.length===1&&job?.name==='protected-candidate-rehearsal'&&
  job.run_id===run.id&&job.run_attempt===1&&job.head_sha===sourceSha&&
  job.status==='completed'&&job.conclusion==='skipped'&&Array.isArray(job.steps)&&job.steps.length===0;
}
const requiredSteps=['Run actions/checkout@v4','Run actions/setup-node@v4','Test exact candidate admission and proxy','Checkout pinned public Worker sources','Build and hash exact runner-local Worker bundles','Execute candidate-only rehearsal','Preserve protected candidate rehearsal receipt'];

export function reviewCandidateRehearsalPayload({receipt,bundles,expected}={}){
 const {plan,planSha256}=expected??{};
 const identity=receipt?.identity,staff=identity?.staffBo,ho=identity?.hoTos,media=receipt?.media;
 check(plan?.fixtureGeneration==='retained-v2'&&receipt?.status==='CANDIDATE_PROTECTED_REHEARSAL_VERIFIED'&&
  receipt.productionHold===true&&noRelease(receipt)&&receipt.writeAttempted===true&&
  receipt.coreSha===plan.coreSha&&receipt.planSha256===planSha256&&receipt.baselineSnapshotRunId===plan.snapshot.runId&&
  receipt.centerId===plan.founderReceipt.id,'RECEIPT_IDENTITY_HOLD');
 check(identity?.status==='CANDIDATE_IDENTITY_REHEARSAL_VERIFIED'&&identity.centerId===receipt.centerId&&
  identity.writeAttempted===true&&noRelease(identity),'IDENTITY_HOLD');
 for(const [part,status] of [[staff,'CANDIDATE_STAFF_BO_REHEARSAL_VERIFIED'],[ho,'CANDIDATE_CORE_HO_TOS_REHEARSAL_VERIFIED']]){
  check(part?.status===status&&part.centerId===receipt.centerId&&part.writeAttempted===true&&part.outcomeUncertain===false&&
   part.sessionClosed===true&&part.fixtureRecordsRetained===true&&noRelease(part),'FIXTURE_CLEANUP_HOLD');
 }
 check(staff.privateHoIngressVerified===true&&media?.status==='CANDIDATE_PRIVATE_MEDIA_BINDINGS_VERIFIED'&&
  media.writeAttempted===true&&media.sessionClosed===true&&media.outcomeUncertain===false&&media.fixturesRemoved===true&&noRelease(media),'PRIVATE_MEDIA_OR_HO_HOLD');
 check(equal(receipt.evaluator,{status:'CANDIDATE_EVALUATOR_DENIAL_VERIFIED',coreCode:'ACCESS_PRINCIPAL_UNKNOWN'}),'EVALUATOR_HOLD');
 check(bundles&&equal(Object.keys(bundles).sort(),['core','evaluator','team'])&&receipt.bundleDigests&&
  equal(Object.keys(receipt.bundleDigests).sort(),['core','evaluator','team']),'BUNDLE_SET_HOLD');
 for(const label of ['core','team','evaluator']){
  const bundle=bundles[label];
  check(bundle?.sha===plan[label+'Sha']&&digest.test(bundle.lockSha256??'')&&digest.test(bundle.sha256??'')&&
   bundle.sha256===receipt.bundleDigests[label]&&(label!=='team'||digest.test(bundle.generatedAssetSha256??'')),'BUNDLE_DRIFT');
 }
 return {planSha256,coreSha:plan.coreSha,teamSha:plan.teamSha,evaluatorSha:plan.evaluatorSha,centerId:receipt.centerId,
  baselineSnapshotRunId:plan.snapshot.runId,bundleDigests:{...receipt.bundleDigests},fixtureGeneration:plan.fixtureGeneration};
}

const sha=/^[a-f0-9]{40}$/;
const parityFiles=new Set([
 'scripts/production-authority/greenfield-candidate-release-evidence.mjs',
 'scripts/production-authority/greenfield-candidate-release-evidence.node-test.mjs',
]);

// A verifier-only fix can requalify the already exercised runtime. The fresh
// snapshot must still belong to the new release source and follow rehearsal.
function verifyRehearsalSourceParity(api,rehearsalSha,sourceSha){
 check(sha.test(rehearsalSha??'')&&sha.test(sourceSha??''),'SOURCE_PARITY_HOLD');
 if(rehearsalSha===sourceSha)return [];
 const range=api('compare/'+rehearsalSha+'...'+sourceSha),commits=range?.commits;
 check(range?.status==='ahead'&&range.merge_base_commit?.sha===rehearsalSha&&
  range.behind_by===0&&Array.isArray(commits)&&commits.length>0&&commits.length<=10&&
  range.total_commits===commits.length&&range.ahead_by===commits.length&&commits.at(-1)?.sha===sourceSha&&
  new Set(commits.map(c=>c.sha)).size===commits.length&&commits.every(c=>sha.test(c.sha??'')),'SOURCE_PARITY_HOLD');
 const objects=revision=>{
  const commit=api('git/commits/'+revision),treeId=commit?.tree?.sha;
  check(commit?.sha===revision&&sha.test(treeId??''),'SOURCE_TREE_HOLD');
  const result=api('git/trees/'+treeId+'?recursive=1'),entries=result?.tree;
  check(result?.sha===treeId&&result.truncated===false&&Array.isArray(entries)&&entries.length>0&&
   new Set(entries.map(entry=>entry.path)).size===entries.length&&entries.every(entry=>
    typeof entry.path==='string'&&entry.path.length>0&&
    ['tree','blob','commit'].includes(entry.type)&&typeof entry.mode==='string'&&sha.test(entry.sha??'')),'SOURCE_TREE_HOLD');
  return entries.filter(entry=>entry.type!=='tree').sort((a,b)=>a.path.localeCompare(b.path));
 };
 const before=objects(rehearsalSha),after=objects(sourceSha);
 check(before.length===after.length&&before.every((entry,index)=>{
  const other=after[index];
  return entry.path===other.path&&entry.type===other.type&&entry.mode===other.mode&&
   (entry.sha===other.sha||(entry.type==='blob'&&parityFiles.has(entry.path)));
 }),'SOURCE_PARITY_HOLD');
 return commits.map(commit=>commit.sha);
}

export function collectCandidateRehearsalReview({context,targetSnapshot,api,fetchArchive,now=Date.now()}={}){
 try{
  const f=context?.fields,sourceSha=f?.CORE_SHA;
  check(context?.status==='REQUEST_CONTEXT_REVIEW_ONLY'&&context.releaseAuthorized===false&&typeof api==='function'&&
   typeof fetchArchive==='function'&&Number.isFinite(now),'INPUT_INVALID');
  const approved=pinGreenfieldCandidateAcceptance(f);
  const runId=approved.rehearsal.runId,run=api('actions/runs/'+runId),rehearsalSha=run?.head_sha;
  const descendants=verifyRehearsalSourceParity(api,rehearsalSha,sourceSha);
  const expected=buildCandidateRehearsalRequest(rehearsalSha),{plan}=expected;
  check(expected.planSha256===approved.rehearsal.planSha256,'APPROVED_PLAN_DRIFT');
  check(plan.fixtureGeneration==='retained-v2'&&plan.teamSha===f.TEAM_SHA&&plan.evaluatorSha===f.EVALUATOR_SHA&&
   plan.target.candidateDb===f.CANDIDATE_DB&&plan.target.oldDb===f.OLD_DB&&plan.target.media===f.MEDIA&&
   plan.target.memberMedia===f.MEMBER_MEDIA&&plan.target.staffDocuments===f.STAFF_DOCUMENTS&&
   plan.predecessor.version===f.PREDECESSOR_VERSION&&plan.predecessor.deployment===f.PREDECESSOR_DEPLOYMENT,'RELEASE_PIN_DRIFT');
  check(targetSnapshot?.status==='REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY'&&targetSnapshot.sourceSha===sourceSha&&
   targetSnapshot.candidateDbId===plan.target.candidateDb&&targetSnapshot.releaseAuthorized===false&&
   targetSnapshot.providerMutationAuthorized===false&&targetSnapshot.runId===approved.targetSnapshot.runId&&
   targetSnapshot.artifactId===approved.targetSnapshot.artifactId&&targetSnapshot.archiveSha256===approved.targetSnapshot.archiveSha256,'SNAPSHOT_PIN_DRIFT');
  const latest=(revision,allowEmpty=false)=>{
   const listing=api('actions/workflows/'+file+'/runs?head_sha='+revision+'&branch=main&event=issues&per_page=100');
   const rows=listing?.workflow_runs;
   check(Array.isArray(rows)&&(allowEmpty||rows.length>0)&&rows.length<=100&&rows.length===listing.total_count&&
    rows.every(r=>positive(r.id)&&r.head_sha===revision&&r.head_branch==='main'&&r.event==='issues')&&
    new Set(rows.map(r=>r.id)).size===rows.length,'RUN_LIST_HOLD');
   const latestRelevant=[...rows].sort((a,b)=>b.id-a.id)
    .find(run=>!unrelatedSkippedRun(run,revision,api));
   check(allowEmpty||latestRelevant,'NO_REHEARSAL_RUN');
   return latestRelevant;
  };
  const newest=()=>{
   for(const revision of [...descendants].reverse()){
    const newer=latest(revision,true);
    if(newer)return newer;
   }
   return latest(rehearsalSha);
  };
  const initial=newest(),w=api('actions/workflows/'+file);
  check(initial.id===runId&&w?.path===workflowPath&&w.state==='active'&&positive(w.id)&&initial.workflow_id===w.id&&
   success(initial)&&initial.run_attempt===1&&run?.id===runId&&run.workflow_id===w.id&&run.path===workflowPath&&
   run.head_sha===rehearsalSha&&run.head_branch==='main'&&run.event==='issues'&&run.run_attempt===1&&success(run)&&
   repository(run.repository)&&repository(run.head_repository)&&actor(run.actor)&&actor(run.triggering_actor),'RUN_HOLD');
  const issuePrefix=rehearsalRunTitle.exec(run.display_title??'');
  const issueNumber=Number(issuePrefix?.[1]);
  check(positive(issueNumber)&&issueNumber===approved.rehearsal.issueNumber&&issuePrefix[2]===rehearsalSha,'ISSUE_LINK_HOLD');
  const verifyIssue=()=>{
   const issue=api('issues/'+issueNumber);
   check(issue?.number===issueNumber&&positive(issue.id)&&!issue.pull_request&&actor(issue.user)&&
    issue.title===issueTitle&&issue.body===expected.body,'ISSUE_DRIFT');
   return issue.id;
  };
  const issueId=verifyIssue();
  const jobs=api('actions/runs/'+runId+'/attempts/1/jobs?per_page=100'),job=jobs?.jobs?.[0];
  check(jobs?.total_count===1&&jobs.jobs?.length===1&&job?.name==='protected-candidate-rehearsal'&&
   job.run_id===runId&&job.run_attempt===1&&job.head_sha===rehearsalSha&&success(job)&&Array.isArray(job.steps)&&
   requiredSteps.every(name=>job.steps.filter(s=>s.name===name&&success(s)).length===1)&&
   job.steps.every(s=>success(s)||(s.name==='Post Run actions/setup-node@v4'&&s.status==='completed'&&s.conclusion==='skipped')),'JOB_HOLD');
  const start=Date.parse(run.created_at),end=Date.parse(run.updated_at),observed=Date.parse(targetSnapshot.observedAt);
  check([start,end,observed].every(Number.isFinite)&&start<=end&&end<=observed&&observed<=now&&targetSnapshot.runId!==runId,'SNAPSHOT_CHRONOLOGY_HOLD');
  const list=api('actions/runs/'+runId+'/artifacts?per_page=100'),listed=list?.artifacts?.[0],artifactId=listed?.id;
  check(list?.total_count===1&&list.artifacts?.length===1&&positive(artifactId)&&artifactId===approved.rehearsal.artifactId&&artifactId!==targetSnapshot.artifactId,'ARTIFACT_SET_HOLD');
  const a=api('actions/artifacts/'+artifactId),archive=fetchArchive(artifactId);
  check(Buffer.isBuffer(archive)&&archive.length>=22&&archive.length<=128*1024,'ARCHIVE_SIZE_HOLD');
  const expectedRefs={id:runId,repository_id:repoId,head_repository_id:repoId,head_branch:'main',head_sha:rehearsalSha};
  const archiveDigest='sha256:'+hash(archive);
  check(archiveDigest==='sha256:'+approved.rehearsal.archiveSha256,'APPROVED_ARCHIVE_DRIFT');
  for(const item of [a,listed])check(item?.id===artifactId&&item.name==='greenfield-protected-candidate-rehearsal-'+runId+'-1'&&
    item.expired===false&&item.size_in_bytes===archive.length&&item.digest===archiveDigest&&
    Object.entries(expectedRefs).every(([key,value])=>item.workflow_run?.[key]===value),'ARTIFACT_DRIFT');
  const created=Date.parse(a.created_at),expires=Date.parse(a.expires_at);
  check(Number.isFinite(created)&&Number.isFinite(expires)&&start<=created&&created<=end&&now<expires&&
   listed.created_at===a.created_at&&listed.expires_at===a.expires_at,'ARTIFACT_TIME_HOLD');
  const members=readGreenfieldRehearsalReviewZip(archive);
  const payload=reviewCandidateRehearsalPayload({receipt:JSON.parse(members.get(receiptMember).toString('utf8')),
   bundles:JSON.parse(members.get(manifestMember).toString('utf8')),expected});
  const finalRun=newest();
  check(verifyIssue()===issueId&&finalRun.id===runId&&success(finalRun)&&api('git/ref/heads/main')?.object?.sha===sourceSha,'LATE_DRIFT');
  return {kind:'PINO_GREENFIELD_CANDIDATE_RELEASE_EVIDENCE_V1',status:'REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY',
   ...payload,coreSha:sourceSha,...(rehearsalSha===sourceSha?{}:{rehearsalCoreSha:rehearsalSha}),
   issueNumber,issueId,runId,artifactId,archiveDigest,completedAt:run.updated_at,
   receiptSha256:hash(members.get(receiptMember)),buildManifestSha256:hash(members.get(manifestMember)),
   snapshotRunId:targetSnapshot.runId,snapshotArtifactId:targetSnapshot.artifactId,...noAuthority};
 }catch(e){return {kind:'PINO_GREENFIELD_CANDIDATE_RELEASE_EVIDENCE_V1',status:'HOLD',
   reason:/^CANDIDATE_RELEASE_[A-Z0-9_]+$/.test(e?.message??'')?e.message:'CANDIDATE_RELEASE_REVIEW_HOLD',...noAuthority};}
}
