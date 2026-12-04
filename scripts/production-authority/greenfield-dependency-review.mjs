// PAP-1017: independent, read-only Team/Evaluator dependency checks.
// API transports must originate in the protected caller. This contract
// does not authenticate arbitrary injected transports or confer release authority.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
const team='vmtct/pino-team-os',evaluator='vmtct/pino-access-evaluator';
const teamId=1330753990,evaluatorId=1350412414,account='952c3c8a236f8e4cbcf6ee10b86ad70c';
const digest=v=>createHash('sha256').update(v).digest('hex');
const sha=/^[a-f0-9]{40}$/,hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const id=v=>Number.isSafeInteger(v)&&v>0;
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
const noAuthority={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const specs={
 teamCi:{repo:team,repoId:teamId,file:'pr-validation.yml',workflowId:338354422,event:'push',jobs:{validate:'success',dispatch_staging_after_main_validation:'skipped'}},
 teamBuild:{repo:team,repoId:teamId,file:'cloudflare-build-guardian.yml',workflowId:332369599,event:'push',jobs:{status:'success'}},
 teamCd:{repo:team,repoId:teamId,file:'candidate-staging-deploy.yml',workflowId:376000977,event:'workflow_run',jobs:{deploy:'success'}},
 evaluatorCi:{repo:evaluator,repoId:evaluatorId,file:'ci.yml',workflowId:357433510,event:'push',jobs:{validate:'success'}},
 authority:{repo:team,repoId:teamId,file:'access-sync-worker-secret.yml',workflowId:345222108,event:'issues',jobs:{configure:'success'}},
};
async function verifyRun(api,s,runId,sourceSha,now){
 const n=Number(runId),path='.github/workflows/'+s.file;
 need(typeof runId==='string'&&/^[1-9][0-9]*$/.test(runId)&&id(n)&&sha.test(sourceSha),'RUN_PIN_INVALID');
 const w=await api(s.repo,'actions/workflows/'+s.file);
 need(w?.id===s.workflowId&&w.path===path&&w.state==='active','WORKFLOW_IDENTITY_DRIFT');
 const r=await api(s.repo,'actions/runs/'+n);
 need(r?.id===n&&r.workflow_id===w.id&&r.path===path&&r.head_sha===sourceSha&&r.head_branch==='main'&&r.event===s.event&&r.repository?.id===s.repoId&&r.repository.full_name===s.repo&&r.head_repository?.id===s.repoId&&r.head_repository.full_name===s.repo&&r.actor?.login==='vmtct'&&r.run_attempt===1&&r.status==='completed'&&r.conclusion==='success','RUN_IDENTITY_DRIFT');
 const start=Date.parse(r.created_at),end=Date.parse(r.updated_at);
 need(Number.isFinite(start)&&Number.isFinite(end)&&start<=end&&end<=now,'RUN_TIME_INVALID');
 const list=await api(s.repo,'actions/workflows/'+s.file+'/runs?head_sha='+sourceSha+'&branch=main&per_page=100');
 const runs=list?.workflow_runs;
 need(Array.isArray(runs)&&runs.length===list.total_count&&runs.length>0&&runs.length<=100&&new Set(runs.map(x=>x.id)).size===runs.length&&runs.every(x=>id(x.id)&&x.head_sha===sourceSha&&x.head_branch==='main'&&x.workflow_id===w.id),'RUN_LIST_INCOMPLETE');
 // No fall-back to an older successful run if a newer exact-source run exists.
 const selected=runs.find(x=>x.id===n);
 need(selected?.run_attempt===1&&selected.status==='completed'&&selected.conclusion==='success'&&selected.event===s.event,'RUN_LIST_PIN_DRIFT');
 const newer=runs.filter(x=>x.id>n).sort((a,b)=>a.id-b.id),diagnostics=[];
 // Team Build Guardian is a non-promoting observation workflow. Its push
 // proof remains pinned; a later same-SHA diagnostic is accepted only when
 // independently identified and successful, never simply ignored.
 for(const x of newer){
  need(s===specs.teamBuild&&x.event==='workflow_dispatch'&&x.run_attempt===1&&x.status==='completed'&&x.conclusion==='success','LATEST_RUN_DRIFT');
  const diag=await api(s.repo,'actions/runs/'+x.id);
  need(diag?.id===x.id&&diag.workflow_id===w.id&&diag.path===path&&diag.head_sha===sourceSha&&diag.head_branch==='main'&&diag.event==='workflow_dispatch'&&diag.repository?.id===s.repoId&&diag.repository.full_name===s.repo&&diag.head_repository?.id===s.repoId&&diag.head_repository.full_name===s.repo&&((diag.actor?.login==='github-actions[bot]'&&diag.actor.id===41898282)||(diag.actor?.login==='vmtct'&&diag.actor.id===56582243))&&diag.run_attempt===1&&diag.status==='completed'&&diag.conclusion==='success','BUILD_DIAGNOSTIC_IDENTITY_DRIFT');
  const ds=Date.parse(diag.created_at),de=Date.parse(diag.updated_at);
  need(Number.isFinite(ds)&&Number.isFinite(de)&&start<=ds&&ds<=de&&de<=now,'BUILD_DIAGNOSTIC_TIME_DRIFT');
  const dj=await api(s.repo,'actions/runs/'+x.id+'/attempts/1/jobs?per_page=100'),j=dj?.jobs?.[0];
  need(dj?.total_count===1&&dj.jobs?.length===1&&j?.name==='status'&&j.run_id===x.id&&j.run_attempt===1&&j.head_sha===sourceSha&&j.status==='completed'&&j.conclusion==='success','BUILD_DIAGNOSTIC_JOB_DRIFT');
  const steps=j.steps,required=['Checkout inspected source','Require exact current main source','Validate Cloudflare credentials','Verify canonical non-promoting production build boundary','Classify source delta','Collect Cloudflare build and serving truth','Upload diagnostics','Publish summary'];
  need(Array.isArray(steps)&&new Set(steps.map(z=>z.name)).size===steps.length&&required.every(name=>steps.some(z=>z.name===name&&z.status==='completed'&&z.conclusion==='success'))&&steps.every(z=>z.status==='completed'&&(z.conclusion==='success'||(z.conclusion==='skipped'&&['Fail on Cloudflare build failure','Report runtime commit awaiting governed promotion'].includes(z.name)))),'BUILD_DIAGNOSTIC_STEP_DRIFT');
  diagnostics.push(x.id);
 }
 const j=await api(s.repo,'actions/runs/'+n+'/attempts/1/jobs?per_page=100'),jobs=j?.jobs,expected=Object.keys(s.jobs);
 need(Array.isArray(jobs)&&jobs.length===j.total_count&&jobs.length===expected.length&&new Set(jobs.map(x=>x.name)).size===jobs.length&&jobs.every(x=>Object.hasOwn(s.jobs,x.name)&&x.run_id===n&&x.run_attempt===1&&x.head_sha===sourceSha&&x.status==='completed'&&x.conclusion===s.jobs[x.name]),'REQUIRED_JOBS_DRIFT');
 if(s===specs.authority)need(jobs[0].steps?.some(x=>x.name==='Create non-serving secret version and promote with recovery ownership'&&x.status==='completed'&&x.conclusion==='success')&&jobs[0].steps.every(x=>x.status==='completed'&&x.conclusion==='success'),'AUTHORITY_STEP_DRIFT');
 return {id:n,sourceSha,start,end,diagnostics};
}
async function mainAndPr(api,repo,repoId,sourceSha){
 const identity=await api(repo,'');
 need(identity?.id===repoId&&identity.full_name===repo&&identity.default_branch==='main'&&(await api(repo,'git/ref/heads/main'))?.object?.sha===sourceSha,'DEPENDENCY_MAIN_DRIFT');
 const prs=await api(repo,'commits/'+sourceSha+'/pulls?per_page=100');
 need(Array.isArray(prs)&&prs.length>0&&prs.length<100,'MERGED_PR_LIST_INVALID');
 const exact=prs.filter(p=>p.state==='closed'&&p.merge_commit_sha===sourceSha&&p.base?.ref==='main'&&p.base.repo?.id===repoId&&id(p.number)&&Number.isFinite(Date.parse(p.merged_at)));
 need(exact.length===1,'MERGED_PR_PROVENANCE_DRIFT');
 return {number:exact[0].number,mergedAt:Date.parse(exact[0].merged_at)};
}
function exactLine(body,label,value){const rows=body.split('\\n').filter(x=>x.startsWith(label+': '));return rows.length===1&&rows[0]===label+': '+value;}
async function authorityReceipt(api,pins,run,pr,now){
 const num=Number(pins.authorityIssueNumber);
 need(id(num),'AUTHORITY_ISSUE_PIN_INVALID');
 const issue=await api(team,'issues/'+num);
 need(issue?.number===num&&id(issue.id)&&issue.user?.login==='vmtct'&&issue.user.id===56582243&&issue.title==='[GPT] Access sync worker secret'&&issue.state==='open'&&!issue.pull_request&&issue.body==='EVALUATOR_SHA: '+pins.sha+'\nCONFIRM: SET_ACCESS_SYNC_SECRET'&&Date.parse(issue.created_at)<=run.start,'AUTHORITY_ISSUE_DRIFT');
 const comments=await api(team,'issues/'+num+'/comments?per_page=100');
 need(Array.isArray(comments)&&comments.length===issue.comments&&comments.length>0&&comments.length<100,'AUTHORITY_COMMENTS_INCOMPLETE');
 const receipts=comments.filter(c=>c.body?.startsWith('ACCESS_SYNC_WORKER_SECRET: **PASS**')&&exactLine(c.body,'Workflow run',String(run.id)));
 need(receipts.length===1,'AUTHORITY_PASS_RECEIPT_AMBIGUOUS');
 const c=receipts[0],body=c.body,time=Date.parse(c.created_at);
 need(id(c.id)&&c.user?.login==='github-actions[bot]'&&c.user.id===41898282&&c.user.type==='Bot'&&c.created_at===c.updated_at&&run.start<=time&&time<=run.end&&time<=now,'AUTHORITY_RECEIPT_PROVENANCE');
 const marker=body.split('\\n').filter(x=>x.startsWith('Evaluator deployment marker: '));
 const prefix='PINO_ACCESS_SECRET:'+run.sourceSha+':'+pins.sha+':'+run.id+':1:';
 need(marker.length===1&&marker[0].startsWith('Evaluator deployment marker: '+prefix)&&uuid.test(marker[0].slice(('Evaluator deployment marker: '+prefix).length)),'AUTHORITY_MARKER_DRIFT');
 const tag='evaluator-'+pins.sha.slice(0,12)+'-team-'+run.sourceSha.slice(0,12)+'-run-'+run.id;
 for(const [label,value] of Object.entries({'Workflow attempt':'1','Team source':run.sourceSha,'Evaluator source':pins.sha,'Evaluator merged PR':'#'+pr.number,'Evaluator CI run':pins.ciRunId,'Evaluator version tag':tag,'Authorization body hash':digest(issue.body),'Evaluator version':pins.version,'Evaluator deployment':pins.deployment,'Control-plane token reuse':'REFUSED','Evaluator health':'PASS'}))need(exactLine(body,label,value),'AUTHORITY_RECEIPT_FIELD_DRIFT');
 return {issueId:issue.id,commentId:c.id,bodySha256:digest(issue.body),receiptSha256:digest(body),marker:marker[0].slice('Evaluator deployment marker: '.length),tag};
}
async function serving(request,worker,version,deployment){
 const path='/accounts/'+account+'/workers/scripts/'+worker;
 need(uuid.test(version)&&uuid.test(deployment)&&version!==deployment,'PROVIDER_PIN_INVALID');
 const a=await request({method:'GET',path:path+'/deployments'}),d=a?.result?.deployments?.[0];
 need(a?.success===true&&d?.id===deployment&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0].version_id===version&&d.versions[0].percentage===100,'DEPENDENCY_SERVING_DRIFT');
 const v=await request({method:'GET',path:path+'/versions/'+version});
 need(v?.success===true&&v.result?.id===version,'DEPENDENCY_VERSION_DRIFT');
 return {version,deployment,traffic:100,deploymentMessage:d.annotations?.['workers/message']??null,versionMessage:v.result.annotations?.['workers/message']??null,tag:v.result.annotations?.['workers/tag']??null};
}
export async function collectGreenfieldDependencyReview({manifest,api,request,now=Date.now,accountId}={}){
 try{
  need(accountId===account&&typeof api==='function'&&typeof request==='function'&&typeof now==='function','DEPENDENCY_TRANSPORT_INVALID');
  need(manifest?.kind==='PINO_GREENFIELD_RELEASE_MANIFEST_V1'&&manifest.status==='IMMUTABLE_RELEASE_PLAN_REVIEW_ONLY'&&Object.keys(noAuthority).every(k=>manifest[k]===false),'MANIFEST_REVIEW_REQUIRED');
  const t=manifest.dependencies?.team,e=manifest.dependencies?.evaluator,start=now();
  need(Number.isFinite(start)&&sha.test(t?.sha)&&sha.test(e?.sha)&&t.sha===manifest.sourceManifest?.source?.team&&e.sha===manifest.sourceManifest?.source?.evaluator,'DEPENDENCY_SOURCE_DRIFT');
  const [tp,ep]=await Promise.all([mainAndPr(api,team,teamId,t.sha),mainAndPr(api,evaluator,evaluatorId,e.sha)]);
  const [ci,build,cd,eci,auth]=await Promise.all([verifyRun(api,specs.teamCi,t.ciRunId,t.sha,start),verifyRun(api,specs.teamBuild,t.buildRunId,t.sha,start),verifyRun(api,specs.teamCd,t.stagingCdRunId,t.sha,start),verifyRun(api,specs.evaluatorCi,e.ciRunId,e.sha,start),verifyRun(api,specs.authority,e.authorityRunId,t.sha,start)]);
  need(tp.mergedAt<=ci.start&&tp.mergedAt<=build.start&&ci.end<=cd.start&&ep.mergedAt<=eci.start&&eci.end<=auth.start&&tp.mergedAt<=auth.start,'DEPENDENCY_CHRONOLOGY_DRIFT');
  const receipt=await authorityReceipt(api,e,auth,ep,start);
  const observe=async()=>Promise.all([serving(request,'pino-team-os',t.predecessorVersion,t.predecessorDeployment),serving(request,'pino-team-os-staging',t.stagingVersion,t.stagingDeployment),serving(request,'pino-access-evaluator',e.version,e.deployment)]);
  const first=await observe();
  const stage='team-cd-guarded staging sha='+t.sha+' run='+cd.id;
  need(first[1].deploymentMessage===stage&&first[1].versionMessage===stage&&first[1].tag==='team-cd-'+t.sha.slice(0,12),'TEAM_STAGING_ANNOTATION_DRIFT');
  need(first[2].deploymentMessage===receipt.marker&&first[2].versionMessage==='Evaluator '+e.sha+' Team '+t.sha+' run '+auth.id&&first[2].tag===receipt.tag,'EVALUATOR_ANNOTATION_DRIFT');
  const second=await observe();
  need(equal(first,second)&&(await api(team,'git/ref/heads/main'))?.object?.sha===t.sha&&(await api(evaluator,'git/ref/heads/main'))?.object?.sha===e.sha,'LATE_DEPENDENCY_DRIFT');
  const end=now();
  need(Number.isFinite(end)&&start<=end&&end-start<=120000,'DEPENDENCY_OBSERVATION_WINDOW_EXPIRED');
  const data={kind:'PINO_GREENFIELD_DEPENDENCY_REVIEW_V1',status:'REVIEW_DEPENDENCY_OBSERVATIONS_ONLY',manifestSha256:digest(JSON.stringify(manifest)),observedAt:new Date(end).toISOString(),team:{pr:tp.number,ciRun:ci.id,buildRun:build.id,buildDiagnosticRuns:build.diagnostics,stagingCdRun:cd.id,predecessor:second[0],staging:second[1]},evaluator:{pr:ep.number,ciRun:eci.id,authorityRun:auth.id,authorityReceipt:receipt,serving:second[2]},transportProvenanceAttested:false,actualHoIngressVerified:false,...noAuthority};
  return {...data,evidenceHash:digest(JSON.stringify(data))};
 }catch(e){return {status:'HOLD',reason:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'DEPENDENCY_REVIEW_FAILED',...noAuthority};}
}
