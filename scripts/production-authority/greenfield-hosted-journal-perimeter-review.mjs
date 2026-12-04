// PAP-1017: bounded hosted consumer for the journal perimeter archive.
// Read-only historical receipt review, never provider or execution authority.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {reviewGreenfieldJournalPerimeterArtifact} from './greenfield-journal-perimeter-artifact-review.mjs';
const repo='vmtct/pino-core',file='core-greenfield-journal-perimeter-review.yml';
const ref=repo+'/.github/workflows/'+file+'@refs/heads/main';
const producer='core-greenfield-journal-perimeter.yml';
const sha=/^[a-f0-9]{40}$/,id=/^[1-9][0-9]{0,15}$/;
const positive=x=>typeof x==='string'&&id.test(x)&&Number.isSafeInteger(Number(x));
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
export function requireHostedJournalReviewContext(env){
 need(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REPOSITORY_ID==='1332939115'&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_TRIGGERING_ACTOR==='vmtct'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_WORKFLOW_REF===ref&&env.GITHUB_RUN_ATTEMPT==='1'&&typeof env.GITHUB_SHA==='string'&&sha.test(env.GITHUB_SHA)&&env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA&&env.EXPECTED_SHA===env.GITHUB_SHA&&positive(env.GITHUB_RUN_ID)&&positive(env.PRODUCER_RUN_ID)&&positive(env.ARTIFACT_ID)&&env.GITHUB_RUN_ID!==env.PRODUCER_RUN_ID,'HOSTED_JOURNAL_REVIEW_CONTEXT_REQUIRED');
 return Object.freeze({repository:repo,workflowRef:ref,sourceSha:env.GITHUB_SHA,consumerRunId:env.GITHUB_RUN_ID,runAttempt:1,actorId:'56582243',producerRunId:Number(env.PRODUCER_RUN_ID),artifactId:Number(env.ARTIFACT_ID)});
}
export function makeHostedJournalReviewTransport(context,run){
 need(context?.repository===repo&&context.workflowRef===ref&&typeof context.sourceSha==='string'&&sha.test(context.sourceSha)&&Number.isSafeInteger(context.producerRunId)&&context.producerRunId>0&&Number.isSafeInteger(context.artifactId)&&context.artifactId>0&&typeof run==='function','HOSTED_JOURNAL_REVIEW_TRANSPORT_INVALID');
 const rid=context.producerRunId,aid=context.artifactId;
 const meta='actions/artifacts/'+aid;
 const allowed=new Set(['git/ref/heads/main','actions/workflows/'+producer,'actions/runs/'+rid,'actions/workflows/'+producer+'/runs?head_sha='+context.sourceSha+'&branch=main&per_page=100','actions/runs/'+rid+'/attempts/1/jobs?per_page=100','actions/runs/'+rid+'/artifacts?per_page=100',meta]);
 const api=path=>{
  need(allowed.has(path),'HOSTED_JOURNAL_REVIEW_PATH_FORBIDDEN');
  const b=run('gh',['api','--method','GET','repos/'+repo+'/'+path],4*1024*1024,30000);
  need(Buffer.isBuffer(b)&&b.length>0&&b.length<=4*1024*1024,'HOSTED_JOURNAL_METADATA_INVALID');
  return JSON.parse(b.toString('utf8'));
 };
 const archive=()=>{
  const a=api(meta);
  need(a?.id===aid&&a.expired===false&&Number.isSafeInteger(a.size_in_bytes)&&a.size_in_bytes>=22&&a.size_in_bytes<=128*1024&&/^sha256:[a-f0-9]{64}$/.test(a.digest??'')&&a.workflow_run?.id===rid&&a.workflow_run?.head_sha===context.sourceSha,'HOSTED_JOURNAL_ARCHIVE_METADATA_INVALID');
  const b=run('gh',['api','--method','GET','repos/'+repo+'/'+meta+'/zip'],128*1024,60000);
  need(Buffer.isBuffer(b)&&b.length===a.size_in_bytes&&'sha256:'+createHash('sha256').update(b).digest('hex')===a.digest,'HOSTED_JOURNAL_ARCHIVE_DIGEST_DRIFT');
  return b;
 };
 return Object.freeze({api,archive});
}
function main(){
 need(process.argv.length===2,'HOSTED_JOURNAL_REVIEW_ARGUMENTS_FORBIDDEN');
 const c=requireHostedJournalReviewContext(process.env);
 need(typeof process.env.GH_TOKEN==='string'&&process.env.GH_TOKEN.length>0,'HOSTED_JOURNAL_REVIEW_TOKEN_REQUIRED');
 const run=(command,args,maxBuffer,timeout)=>execFileSync(command,args,{maxBuffer,timeout,stdio:['ignore','pipe','pipe']});
 const git=args=>run('git',args,65536,30000).toString('utf8');
 const checkSource=()=>need(git(['rev-parse','HEAD']).trim()===c.sourceSha&&git(['status','--porcelain'])==='','HOSTED_JOURNAL_REVIEW_CHECKOUT_DRIFT');
 checkSource();
 const t=makeHostedJournalReviewTransport(c,run);
 need(t.api('git/ref/heads/main')?.object?.sha===c.sourceSha,'HOSTED_JOURNAL_REVIEW_MAIN_DRIFT');
 const result=reviewGreenfieldJournalPerimeterArtifact({sourceSha:c.sourceSha,runId:c.producerRunId,artifactId:c.artifactId,api:t.api,archive:t.archive()});
 need(result.status==='REVIEW_HOSTED_JOURNAL_PERIMETER_ARTIFACT_ONLY'&&result.archiveExtractionVerified===true,'HOSTED_JOURNAL_ARTIFACT_HOLD');
 checkSource();need(t.api('git/ref/heads/main')?.object?.sha===c.sourceSha,'HOSTED_JOURNAL_REVIEW_MAIN_DRIFT');
 const receipt={...result,consumer:c};
 process.stdout.write(JSON.stringify({...receipt,evidenceHash:createHash('sha256').update(JSON.stringify(receipt)).digest('hex')})+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{main();}catch(e){console.error('HOSTED_JOURNAL_REVIEW: HOLD '+(/^[A-Z][A-Z0-9_]*$/.test(e?.message??'')?e.message:'HOSTED_JOURNAL_REVIEW_FAILED'));process.exitCode=1;}}
