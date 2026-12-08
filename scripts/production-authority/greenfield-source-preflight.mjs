// PAP-1017: read-only source evidence, not Production authority.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const REPO='vmtct/pino-core',SHA=/^[0-9a-f]{40}$/;
const positive=x=>Number.isSafeInteger(x)&&x>0;
const hash=x=>createHash('sha256').update(x).digest('hex');
const check=(ok,reason)=>{if(!ok)throw new Error(reason);};
const ciJobs=['Fast feedback (lint, typecheck, reviewer boundary)','Core governance, migrations and typecheck',...Array.from({length:4},(_,i)=>'Core Vitest shard '+(i+1)+'/4'),'validate'];
function canonicalRun(api,sha,file,events,jobs){
 const path='.github/workflows/'+file,w=api('actions/workflows/'+file);
 check(w?.path===path&&positive(w.id)&&w.state==='active','WORKFLOW_IDENTITY_DRIFT:'+file);
 const list=api('actions/workflows/'+file+'/runs?head_sha='+sha+'&branch=main&per_page=100');
 check(Array.isArray(list?.workflow_runs)&&list.total_count===list.workflow_runs.length&&list.total_count<=100,'INCOMPLETE_RUN_LIST:'+file);
 const matches=list.workflow_runs.filter(r=>r?.head_sha===sha&&r.head_branch==='main'&&events.includes(r.event));
 check(matches.length>0&&matches.every(r=>positive(r.id))&&new Set(matches.map(r=>r.id)).size===matches.length,'EXACT_RUN_MISSING:'+file);
 const r=matches.sort((a,b)=>b.id-a.id)[0];
 check(r.workflow_id===w.id&&r.path===path&&r.head_repository?.full_name===REPO&&positive(r.run_attempt)&&r.status==='completed'&&r.conclusion==='success','LATEST_EXACT_RUN_NOT_SUCCESS:'+file);
 if(r.event==='workflow_dispatch')check(r.actor?.login==='vmtct','MANUAL_CD_ACTOR_DRIFT');
 const j=api('actions/runs/'+r.id+'/attempts/'+r.run_attempt+'/jobs?per_page=100');
 check(Array.isArray(j?.jobs)&&j.total_count===j.jobs.length&&j.jobs.length===jobs.length,'JOB_SET_DRIFT:'+file);
 check(jobs.every(name=>j.jobs.filter(x=>x.name===name&&x.run_id===r.id&&x.run_attempt===r.run_attempt&&x.head_sha===sha&&x.status==='completed'&&x.conclusion==='success').length===1),'JOB_NOT_SUCCESS:'+file);
 return {workflowId:w.id,path,runId:r.id,attempt:r.run_attempt,event:r.event,jobs};
}
export function collectGreenfieldSourceEvidence({sourceSha,api,git,producer={kind:'LOCAL_READBACK'},currentMainSha=sourceSha}){
 check(typeof sourceSha==='string'&&SHA.test(sourceSha),'INVALID_SOURCE_SHA');
 check(api('git/ref/heads/main')?.object?.sha===currentMainSha,'CURRENT_MAIN_DRIFT');
 const prs=api('commits/'+sourceSha+'/pulls?per_page=100');
 check(Array.isArray(prs)&&prs.length<100,'PR_PROVENANCE_INCOMPLETE');
 const matched=prs.filter(p=>p.merge_commit_sha===sourceSha&&p.base?.ref==='main'&&p.base?.repo?.full_name===REPO&&typeof p.merged_at==='string'&&positive(p.number));
 check(matched.length===1,'MERGED_PR_PROVENANCE_UNPROVEN');
 const ci=canonicalRun(api,sourceSha,'ci.yml',['push'],ciJobs),cd=canonicalRun(api,sourceSha,'candidate-staging-deploy.yml',['workflow_run','workflow_dispatch'],['release']);
 const files=git(['ls-tree','-r','--name-only',sourceSha,'migrations']).toString('utf8').trim().split(/\r?\n/).filter(n=>n.endsWith('.sql'));
 check(files.length>0&&files.every(n=>/^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(n))&&new Set(files).size===files.length,'MIGRATION_TREE_DRIFT');
 const ordered=files.sort().map(path=>({name:path.slice('migrations/'.length),sha256:hash(git(['show',sourceSha+':'+path]))}));
 const baselineConfigDigest=hash(git(['show',sourceSha+':wrangler.jsonc']));
 check(api('git/ref/heads/main')?.object?.sha===currentMainSha,'LATE_MAIN_DRIFT');
 const evidence={kind:'PINO_GREENFIELD_SOURCE_PREFLIGHT_V1',repository:REPO,sourceSha,mergedPr:matched[0].number,ci,cd,baselineConfigDigest,schemaDigest:hash(JSON.stringify(ordered)),migrationCount:ordered.length,migrationHead:ordered.at(-1).name,producer,status:'SOURCE_EVIDENCE_ONLY',providerEvidenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false};
 return {...evidence,evidenceHash:hash(JSON.stringify(evidence))};
}
function main(){
 const [sourceSha,root=process.cwd()]=process.argv.slice(2),repoRoot=resolve(root),e=process.env;
 check(typeof sourceSha==='string'&&SHA.test(sourceSha),'INVALID_SOURCE_SHA');
 let producer={kind:'LOCAL_READBACK'};
 if(e.GITHUB_ACTIONS==='true'){
  check(e.GITHUB_REPOSITORY===REPO&&e.GITHUB_REF==='refs/heads/main'&&e.GITHUB_SHA===sourceSha&&e.GITHUB_ACTOR==='vmtct'&&e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.GITHUB_WORKFLOW_REF===REPO+'/.github/workflows/core-greenfield-source-preflight.yml@refs/heads/main'&&/^[1-9]\d*$/.test(e.GITHUB_RUN_ID??'')&&/^[1-9]\d*$/.test(e.GITHUB_RUN_ATTEMPT??''),'HOSTED_CONTEXT_DRIFT');
  producer={kind:'HOSTED_WORKFLOW_OBSERVATION',runId:e.GITHUB_RUN_ID,attempt:e.GITHUB_RUN_ATTEMPT,workflowRef:e.GITHUB_WORKFLOW_REF};
 }
 const git=args=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']});
 const api=path=>JSON.parse(execFileSync('gh',['api','--method','GET','repos/'+REPO+'/'+path],{encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']}));
 if(producer.kind==='HOSTED_WORKFLOW_OBSERVATION')check(git(['rev-parse','HEAD']).toString('utf8').trim()===sourceSha&&!git(['status','--porcelain']).length,'HOSTED_CHECKOUT_DRIFT');
 process.stdout.write(JSON.stringify(collectGreenfieldSourceEvidence({sourceSha,api,git,producer}))+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{main();}catch(error){console.error('GREENFIELD_SOURCE_PREFLIGHT: HOLD '+(error?.message?.startsWith('Command failed')?'READ_ONLY_SOURCE_QUERY_FAILED':error?.message??'UNKNOWN'));process.exitCode=1;}
}
