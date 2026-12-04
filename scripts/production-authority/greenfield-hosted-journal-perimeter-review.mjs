// PAP-1017: bounded hosted consumer for the journal perimeter archive.
// Read-only historical receipt review, never provider or execution authority.
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync} from 'node:fs';
import {resolve,isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {reviewGreenfieldJournalPerimeterArtifact} from './greenfield-journal-perimeter-artifact-review.mjs';
const repo='vmtct/pino-core',file='core-greenfield-journal-perimeter-review.yml';
const ref=repo+'/.github/workflows/'+file+'@refs/heads/main';
const producer='core-greenfield-journal-perimeter.yml';
const sha=/^[a-f0-9]{40}$/,id=/^[1-9][0-9]{0,15}$/;
const positive=x=>typeof x==='string'&&id.test(x)&&Number.isSafeInteger(Number(x));
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
const digest=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const maxArchive=128*1024,maxMetadata=4*1024*1024;
export function requireHostedJournalReviewContext(env){
 need(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REPOSITORY_ID==='1332939115'&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_TRIGGERING_ACTOR==='vmtct'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_WORKFLOW_REF===ref&&env.GITHUB_RUN_ATTEMPT==='1'&&typeof env.GITHUB_SHA==='string'&&sha.test(env.GITHUB_SHA)&&env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA&&env.EXPECTED_SHA===env.GITHUB_SHA&&positive(env.GITHUB_RUN_ID)&&positive(env.PRODUCER_RUN_ID)&&positive(env.ARTIFACT_ID)&&env.GITHUB_RUN_ID!==env.PRODUCER_RUN_ID,'HOSTED_JOURNAL_REVIEW_CONTEXT_REQUIRED');
 return Object.freeze({repository:repo,workflowRef:ref,sourceSha:env.GITHUB_SHA,consumerRunId:env.GITHUB_RUN_ID,runAttempt:1,actorId:'56582243',producerRunId:Number(env.PRODUCER_RUN_ID),artifactId:Number(env.ARTIFACT_ID)});
}
export function makeHostedJournalReviewTransport(context,token,fetchImpl=fetch){
 need(context?.repository===repo&&context.workflowRef===ref&&typeof context.sourceSha==='string'&&sha.test(context.sourceSha)&&Number.isSafeInteger(context.producerRunId)&&context.producerRunId>0&&Number.isSafeInteger(context.artifactId)&&context.artifactId>0&&typeof token==='string'&&token.length>0&&token.length<=8192&&!/[\x00-\x20\x7f]/.test(token)&&typeof fetchImpl==='function','HOSTED_JOURNAL_REVIEW_TRANSPORT_INVALID');
 const rid=context.producerRunId,aid=context.artifactId;
 const main='git/ref/heads/main',query='actions/workflows/'+producer+'/runs?head_sha='+context.sourceSha+'&branch=main&per_page=100',meta='actions/artifacts/'+aid;
 const paths=[main,'actions/workflows/'+producer,'actions/runs/'+rid,query,'actions/runs/'+rid+'/attempts/1/jobs?per_page=100','actions/runs/'+rid+'/artifacts?per_page=100',meta];
 const allowed=new Set(paths);
 async function get(path){
  need(allowed.has(path),'HOSTED_JOURNAL_REVIEW_PATH_FORBIDDEN');
  const response=await fetchImpl('https://api.github.com/repos/'+repo+'/'+path,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(30000)});
  need(response.ok===true&&response.body&&typeof response.body.getReader==='function','HOSTED_JOURNAL_METADATA_INVALID');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;need(value instanceof Uint8Array,'HOSTED_JOURNAL_METADATA_INVALID');size+=value.byteLength;need(size<=maxMetadata,'HOSTED_JOURNAL_METADATA_TOO_LARGE');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  need(size>0,'HOSTED_JOURNAL_METADATA_INVALID');
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
 }
 async function review(archive,reviewImpl=reviewGreenfieldJournalPerimeterArtifact){
  need(Buffer.isBuffer(archive)&&archive.length>=22&&archive.length<=maxArchive,'HOSTED_JOURNAL_ARCHIVE_SIZE_INVALID');
  const observations=new Map();
  for(const path of paths)observations.set(path,await get(path));
  const a=observations.get(meta);
  need(a?.id===aid&&a.expired===false&&Number.isSafeInteger(a.size_in_bytes)&&a.size_in_bytes===archive.length&&a.digest===digest(archive)&&a.workflow_run?.id===rid&&a.workflow_run?.head_sha===context.sourceSha,'HOSTED_JOURNAL_ARCHIVE_METADATA_INVALID');
  // The synchronous verifier consumes a bounded ordered snapshot; actual fresh
  // remote reads after archive extraction independently close the bracket.
  const sequence=[...paths,query,main];let cursor=0;
  const api=path=>{need(path===sequence[cursor++],'HOSTED_JOURNAL_REVIEW_SEQUENCE_DRIFT');return observations.get(path);};
  const result=reviewImpl({sourceSha:context.sourceSha,runId:rid,artifactId:aid,api,archive});
  need(result.status==='REVIEW_HOSTED_JOURNAL_PERIMETER_ARTIFACT_ONLY'&&result.archiveExtractionVerified===true&&cursor===sequence.length,'HOSTED_JOURNAL_ARTIFACT_HOLD');
  need(equal(observations.get(query),await get(query))&&(await get(main))?.object?.sha===context.sourceSha,'HOSTED_JOURNAL_LATE_CONTEXT_DRIFT');
  return result;
 }
 return Object.freeze({get,review});
}
async function main(){
 need(process.argv.length===2,'HOSTED_JOURNAL_REVIEW_ARGUMENTS_FORBIDDEN');
 const c=requireHostedJournalReviewContext(process.env);
 const temp=process.env.RUNNER_TEMP;
 need(typeof temp==='string'&&isAbsolute(temp),'HOSTED_JOURNAL_REVIEW_TEMP_REQUIRED');
 const file=join(temp,'greenfield-hosted-journal-perimeter-input.zip'),st=lstatSync(file);
 need(st.isFile()&&!st.isSymbolicLink()&&st.size>=22&&st.size<=maxArchive,'HOSTED_JOURNAL_ARCHIVE_SIZE_INVALID');
 const archive=readFileSync(file);need(archive.length===st.size,'HOSTED_JOURNAL_ARCHIVE_SIZE_DRIFT');
 const t=makeHostedJournalReviewTransport(c,process.env.GH_TOKEN);
 const result=await t.review(archive);
 const receipt={...result,consumer:c};
 process.stdout.write(JSON.stringify({...receipt,evidenceHash:createHash('sha256').update(JSON.stringify(receipt)).digest('hex')})+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error('HOSTED_JOURNAL_REVIEW: HOLD '+(/^[A-Z][A-Z0-9_]*$/.test(e?.message??'')?e.message:'HOSTED_JOURNAL_REVIEW_FAILED'));process.exitCode=1;});
